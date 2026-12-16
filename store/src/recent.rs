//! Opt-in historical queries for a small delta from a verified live index.
//! Main is opened read-only. The per-query overlay exists only in temp memory.
use crate::{ingest, query, snapshot, sqlite::*, Res};
use brane::{File, Vault};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};

const MAX_CHANGES: usize = 512;
const MAX_DOCUMENTS: usize = 64;
pub(crate) const MAX_BYTES: usize = 8 * 1024 * 1024;
const MAX_LINKS: usize = 16_384;
const MAX_QUOTES: usize = 8 * 1024 * 1024;

pub fn trace(db: &Db, from: &str, to: &str, rev: i64) -> Res<Value> {
    trace_with_limit(db, from, to, rev, None)
}
pub(crate) fn trace_with_limit(
    db: &Db,
    from: &str,
    to: &str,
    rev: i64,
    budget: Option<usize>,
) -> Res<Value> {
    let current = db.scalar("SELECT max(rev) FROM revisions")?;
    if !(1..=current).contains(&rev) {
        return Err("Expected an existing revision".into());
    }
    let (mut result, method) = if rev == current {
        (query::walk(db, from, to, rev, false, budget)?, "current")
    } else if prepare(db, rev, current)? {
        (query::walk(db, from, to, rev, true, budget)?, "overlay")
    } else {
        (query::replay(db, from, to, rev, budget)?, "replay")
    };
    result["method"] = json!(method);
    Ok(result)
}

/// Identify every identity touched after the selected revision. Count each
/// revision separately so a missing observation cannot be masked by an extra
/// row in another revision. Never substitute an incomplete list for a replay.
pub(crate) fn suffix(db: &Db, rev: i64, current: i64) -> Res<Option<BTreeSet<i64>>> {
    if current - rev > MAX_CHANGES as i64 {
        return Ok(None);
    }
    let mut ids = BTreeSet::new();
    let mut members = BTreeMap::new();
    let mut observations = 0;
    db.prepare(
        "SELECT e.rev,n.id FROM events e LEFT JOIN notes n USING(id)
         WHERE e.rev>?1 ORDER BY e.rev,e.id LIMIT ?2",
    )?
    .query(&[I(rev), I(MAX_CHANGES as i64 + 1)], |r| {
        observations += 1;
        *members.entry(r.int(0)?).or_insert(0i64) += 1;
        ids.insert(
            r.int(1)
                .map_err(|_| "Missing note in recent changes. Verify the archive")?,
        );
        Ok(())
    })?;
    if observations > MAX_CHANGES || ids.len() > MAX_DOCUMENTS {
        return Ok(None);
    }
    let mut previous = rev;
    db.prepare("SELECT rev,members FROM revisions WHERE rev>?1 ORDER BY rev")?
        .query(&[I(rev)], |r| {
            let next = r.int(0)?;
            if next != previous + 1 || members.remove(&next) != Some(r.int(1)?) {
                return Err("History membership mismatch. Verify the archive".into());
            }
            previous = next;
            Ok(())
        })?;
    if previous != current || !members.is_empty() {
        return Err("History membership mismatch. Verify the archive".into());
    }
    Ok(Some(ids))
}

fn prepare(db: &Db, rev: i64, current: i64) -> Res<bool> {
    let Some(ids) = suffix(db, rev, current)? else {
        return Ok(false);
    };

    // Reusing current edges is valid only when every changed identity has
    // the same path and aliases at both endpoints. A missing path, deletion,
    // alias delta or large interval takes the independent full replay path.
    let mut old = db.prepare(
        "SELECT n.path,e.body,e.rev,r.observed,e.crc,d.aliases
         FROM notes n JOIN events e ON n.id=e.id JOIN revisions r ON e.rev=r.rev
         JOIN docs d ON n.id=d.id
         WHERE n.id=?1 AND e.rev=(SELECT max(rev) FROM events WHERE id=?1 AND rev<=?2)",
    )?;
    let mut bytes = 0;
    let mut changes = vec![];
    let (mut links, mut quotes) = (0, 0);
    for id in ids {
        let row = old
            .one(&[I(id), I(rev)], |r| {
                let path = r.text(0)?;
                let body = r.optional(1)?;
                if snapshot::seal(id, r.int(2)?, r.int(3)?, &path, body.as_deref()) != r.int(4)? {
                    return Err("Damaged historical revision".into());
                }
                let aliases = r.text(5)?;
                Ok(body.map(|text| (File { path, text }, aliases)))
            })?
            .flatten();
        let Some((file, aliases)) = row else {
            return Ok(false);
        };
        bytes += file.text.len();
        if bytes > MAX_BYTES {
            return Ok(false);
        }
        let prior = Vault::new(vec![file]);
        if serde_json::to_string(prior.aliases(0))? != aliases {
            return Ok(false);
        }
        // Every occurrence carries its own citation. A short source with
        // many links per line can yield much larger temporary quote data.
        links += prior.links(0).len();
        quotes += prior.links(0).iter().map(|l| l.quote.len()).sum::<usize>();
        if links > MAX_LINKS || quotes > MAX_QUOTES {
            return Ok(false);
        }
        changes.push((id, prior));
    }

    // The changed-source table also contains documents that had no links
    // at the requested revision. Their present links must not leak backward.
    db.batch(
        "CREATE TEMP TABLE changed(src INTEGER PRIMARY KEY);
         CREATE TEMP TABLE older(src INTEGER,ord INTEGER,dst INTEGER,line INTEGER,quote TEXT,
             PRIMARY KEY(src,ord)) WITHOUT ROWID;
         CREATE INDEX temp.older_in ON older(dst,src,ord);
         CREATE TEMP VIEW brane_hops AS
           SELECT src,ord,dst,line,quote FROM main.edges
             WHERE src NOT IN (SELECT src FROM temp.changed)
           UNION ALL
           SELECT src,ord,dst,line,quote FROM temp.older;",
    )?;
    let mut changed = db.prepare("INSERT INTO temp.changed VALUES(?)")?;
    let mut older = db.prepare("INSERT INTO temp.older VALUES(?,?,?,?,?)")?;
    let mut resolve = db.prepare(ingest::FIND_KEY)?;
    for (id, note) in changes {
        changed.exec(&[I(id)])?;
        let mut destinations = HashMap::new();
        for (j, link) in note.links(0).iter().enumerate() {
            let key = (link.target.as_str(), note.relative_link(0, j));
            let (dst, count) = match destinations.get(&key) {
                Some(&found) => found,
                None => {
                    let found = ingest::resolve_stored(
                        &mut resolve,
                        id,
                        &note.files[0].path,
                        key.0,
                        key.1,
                    )?;
                    destinations.insert(key, found);
                    found
                }
            };
            if count == 1 {
                older.exec(&[
                    I(id),
                    I(j as i64),
                    I(dst),
                    I(link.line as i64),
                    S(&link.quote),
                ])?;
            }
        }
    }
    Ok(true)
}
