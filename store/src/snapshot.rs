//! Streaming portable history. CRC-32 detects accidental damage, never proves authorship.
use crate::{ingest, sqlite::*, Res, Temp};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs::File,
    io::{BufRead, BufReader, BufWriter, Read, Write},
    path::Path,
};

const HEADER: &[u8] = b"{\"format\":\"brane.markdown.v1\"}\n";
const LINE_MAX: usize = 6 * (ingest::MAX_NOTE + ingest::MAX_PATH) + 1024;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Event {
    revision: i64,
    observed: i64,
    id: i64,
    path: String,
    // The key must be present. A JSON null explicitly denotes removal.
    #[serde(deserialize_with = "Deserialize::deserialize")]
    body: Option<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct End {
    events: i64,
    crc32: String,
}

const TABLE: [u32; 256] = {
    let mut table = [0u32; 256];
    let mut i = 0;
    while i < 256 {
        let mut value = i as u32;
        let mut bit = 0;
        while bit < 8 {
            value = (value >> 1) ^ if value & 1 == 1 { 0xedb88320 } else { 0 };
            bit += 1;
        }
        table[i] = value;
        i += 1;
    }
    table
};
fn crc(mut previous: u32, data: &[u8]) -> u32 {
    previous = !previous;
    for b in data {
        previous = TABLE[((previous as u8) ^ b) as usize] ^ (previous >> 8);
    }
    !previous
}

// Guard the archive's older revisions as well as the live materialization.
// The path and every text body exclude NUL, so the separator is unambiguous.
pub fn seal(id: i64, rev: i64, observed: i64, path: &str, body: Option<&str>) -> i64 {
    let mut sum = crc(0, &id.to_le_bytes());
    sum = crc(sum, &rev.to_le_bytes());
    sum = crc(sum, &observed.to_le_bytes());
    sum = crc(sum, path.as_bytes());
    sum = crc(sum, &[0, body.is_some() as u8]);
    i64::from(crc(sum, body.unwrap_or_default().as_bytes()))
}

pub fn append(
    stmt: &mut Statement<'_>,
    id: i64,
    rev: i64,
    observed: i64,
    path: &str,
    body: Option<&str>,
) -> Res<()> {
    let checksum = seal(id, rev, observed, path, body);
    stmt.exec(&[I(id), I(rev), body.map_or(Null, S), I(checksum)])
}

fn checked(db: &Db, mut visit: impl FnMut(&Event) -> Res<()>) -> Res<()> {
    let (mut highest, mut rev) = (0, 0);
    let (mut seen, mut expected, mut total) = (0, 0, 0);
    let mut prior = db.prepare(
        "SELECT body IS ?3 FROM events WHERE id=?1 AND rev<?2 ORDER BY rev DESC LIMIT 1",
    )?;
    db.prepare(
        "SELECT rev,observed,id,path,body,crc,members FROM events JOIN notes USING(id)
         JOIN revisions USING(rev) ORDER BY rev,id",
    )?
    .query(&[], |r| {
        let e = Event {
            revision: r.int(0)?,
            observed: r.int(1)?,
            id: r.int(2)?,
            path: r.text(3)?,
            body: r.optional(4)?,
        };
        ingest::validate(&e.path, e.body.as_deref())?;
        if e.id > highest {
            if e.id != highest + 1 || e.body.is_none() {
                return Err("Broken first observation".into());
            }
            highest = e.id;
        } else if prior.one(
            &[I(e.id), I(e.revision), e.body.as_deref().map_or(Null, S)],
            |r| r.int(0),
        )? != Some(0)
        {
            return Err("Missing or repeated observation".into());
        }
        if e.revision != rev {
            if expected != seen {
                return Err("Revision membership mismatch".into());
            }
            expected = r.int(6)?;
            seen = 0;
        }
        seen += 1;
        total += 1;
        if e.revision > rev + 1
            || e.observed < 0
            || r.int(5)? != seal(e.id, e.revision, e.observed, &e.path, e.body.as_deref())
        {
            return Err("Damaged history or revision gap".into());
        }
        rev = e.revision;
        visit(&e)
    })?;
    if highest == 0
        || expected != seen
        || db.scalar("SELECT count(*) FROM events")? != total
        || db.scalar("SELECT count(*) FROM notes")? != highest
        || db.scalar("SELECT count(*) FROM revisions")? != rev
    {
        return Err("Missing observations".into());
    }
    Ok(())
}

pub fn verify_history(db: &Db) -> Res<()> {
    checked(db, |_| Ok(()))
}

pub fn export(db: &Db, target: &Path) -> Res<Value> {
    if target.extension().and_then(|e| e.to_str()) != Some("jsonl") {
        return Err("Use a new .jsonl output path".into());
    }
    let bound = db
        .prepare("SELECT root FROM binding")?
        .one(&[], |r| r.text(0))?;
    if bound.is_some_and(|p| target.starts_with(p)) {
        return Err("Write the export outside the source folder".into());
    }
    let stage = Temp::new(target)?;
    let mut out = BufWriter::new(&stage.file);
    out.write_all(HEADER)?;
    let mut checksum = crc(0, HEADER);
    let mut events = 0i64;
    let mut line = Vec::new();
    checked(db, |event| {
        line.clear();
        serde_json::to_writer(&mut line, event)?;
        line.push(b'\n');
        checksum = crc(checksum, &line);
        out.write_all(&line)?;
        events += 1;
        Ok(())
    })?;
    let end = End {
        events,
        crc32: format!("{checksum:08x}"),
    };
    serde_json::to_writer(&mut out, &end)?;
    out.write_all(b"\n")?;
    out.flush()?;
    drop(out);
    stage.publish(target)?;
    Ok(json!(end))
}

pub fn restore(db: &Db, input: &Path) -> Res<Value> {
    if !input.symlink_metadata()?.is_file() {
        return Err("Expected a regular snapshot file".into());
    }
    let mut reader = BufReader::new(File::open(input)?);
    let mut magic = [0u8; HEADER.len()];
    reader.read_exact(&mut magic)?;
    if magic != HEADER {
        return Err("Expected brane.markdown.v1".into());
    }
    let mut checksum = crc(0, HEADER);
    let mut events = 0i64;
    let mut line = Vec::new();
    let (mut rev, mut observed, mut prev, mut highest) = (0i64, 0i64, 0i64, 0i64);
    let mut members = 0;
    let mut seal_rev = db.prepare("UPDATE revisions SET members=?2 WHERE rev=?1")?;
    let mut new_rev = db.prepare("INSERT INTO revisions VALUES(?1,?2,0)")?;
    let mut new_note = db.prepare("INSERT INTO notes VALUES(?1,?2)")?;
    let mut stmt = db.prepare("INSERT INTO events VALUES(?1,?2,?3,?4)")?;
    let mut prior = db.prepare(
        "SELECT n.path,e.body IS ?2 FROM notes n JOIN events e USING(id)
        WHERE id=?1 ORDER BY rev DESC LIMIT 1",
    )?;
    loop {
        line.clear();
        let len = reader
            .by_ref()
            .take((LINE_MAX + 1) as u64)
            .read_until(b'\n', &mut line)?;
        if len > LINE_MAX || line.last() != Some(&b'\n') {
            return Err("Incomplete snapshot or oversized line".into());
        }
        // Serde's struct decoder also accepts positional arrays. The format
        // explicitly requires named fields, including the final receipt.
        if line.iter().find(|b| !b.is_ascii_whitespace()) != Some(&b'{') {
            return Err("Expected a JSON object".into());
        }
        if let Ok(end) = serde_json::from_slice::<End>(&line) {
            if events == 0
                || end.events != events
                || end.crc32 != format!("{checksum:08x}")
                || !reader.fill_buf()?.is_empty()
            {
                return Err("Snapshot count, checksum or end marker mismatch".into());
            }
            break;
        }
        let event: Event = serde_json::from_slice(&line)?;
        ingest::validate(&event.path, event.body.as_deref())?;
        if event.revision == rev + 1 && event.observed >= 0 {
            if rev > 0 {
                seal_rev.exec(&[I(rev), I(members)])?;
            }
            members = 0;
            rev = event.revision;
            observed = event.observed;
            prev = 0;
            new_rev.exec(&[I(rev), I(observed)])?;
        }
        if rev == 0 || rev != event.revision || observed != event.observed || event.id <= prev {
            return Err(
                "Revisions and IDs must be ordered with consistent observation times".into(),
            );
        }
        let body = || event.body.as_deref().map_or(Null, S);
        if event.id == highest + 1 && event.body.is_some() {
            highest = event.id;
            new_note.exec(&[I(event.id), S(&event.path)])?;
        } else {
            let check = prior.one(&[I(event.id), body()], |r| Ok((r.text(0)?, r.int(1)?)))?;
            if !matches!(check,Some((previous,0)) if previous==event.path) {
                return Err("Unexpected path, ID or redundant change".into());
            }
        }
        append(
            &mut stmt,
            event.id,
            rev,
            observed,
            &event.path,
            event.body.as_deref(),
        )?;
        checksum = crc(checksum, &line);
        events += 1;
        members += 1;
        prev = event.id;
    }
    seal_rev.exec(&[I(rev), I(members)])?;
    ingest::rebuild(db)?;
    ingest::verify(db)
}

#[cfg(test)]
#[test]
fn crc32_standard_vector() {
    assert_eq!(crc(crc(0, b"1234"), b"56789"), 0xcbf43926);
}
