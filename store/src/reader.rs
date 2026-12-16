//! One read-only desktop request over private pipes. The native host supplies
//! the database path separately. No request can choose another file or run an
//! ordinary CLI command. Use only trusted, verified local archives.
use crate::{absent, canonical_target, ingest, map, query, recent, snapshot, sqlite::*, Res};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{io::Read, path::PathBuf};

const INPUT: u64 = 65_536;
const MAX_SAFE: i64 = (1 << 53) - 1;
const PAGE: i64 = 40;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    database: PathBuf,
    request: Request,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
enum Request {
    Stats {},
    Search {
        revision: i64,
        query: String,
        offset: i64,
    },
    Show {
        revision: i64,
        path: String,
    },
    Trace {
        revision: i64,
        from: String,
        to: String,
    },
    Map {
        revision: i64,
        path: String,
    },
}

pub fn run(input: impl Read) -> Res<Value> {
    let mut raw = vec![];
    input.take(INPUT + 1).read_to_end(&mut raw)?;
    if raw.len() as u64 > INPUT {
        return Err("Request exceeds the 64 KiB input limit".into());
    }
    let env: Envelope = serde_json::from_slice(&raw).map_err(|_| "Invalid read request")?;
    if !env.database.is_absolute() {
        return Err("Expected a local archive".into());
    }
    let path = canonical_target(&env.database)?;
    if absent(&path)? {
        return Err("Missing archive".into());
    }
    // A live WAL, rollback journal or SHM file is outside the verified
    // single-file contract. Leave recovery and sidecar creation to the CLI.
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut sibling = path.as_os_str().to_owned();
        sibling.push(suffix);
        match std::fs::symlink_metadata(sibling) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            _ => return Err("Expected a closed single-file archive".into()),
        }
    }
    let mut header = [0_u8; 20];
    std::fs::File::open(&path)?.read_exact(&mut header)?;
    if !header.starts_with(b"SQLite format 3\0") || header[18..20] != [1, 1] {
        return Err("Expected a closed rollback-mode archive".into());
    }
    let db = Db::open(&path, false)?;
    db.tx(false, || {
        if db.scalar("PRAGMA application_id")? != 0x42524e45
            || db.scalar("PRAGMA user_version")? != 2
        {
            return Err("Expected a brane-store v2 database".into());
        }
        let latest = db.scalar("SELECT max(rev) FROM revisions")?;
        if !(1..=MAX_SAFE).contains(&latest) {
            return Err("Unsupported revision number".into());
        }
        respond(&db, latest, env.request)
    })
}

// Distinguish a missing observation from a damaged query. Neither the status
// nor the returned text should reveal a later edition to an earlier view.
fn exists_at(db: &Db, path: &str, rev: i64) -> Res<bool> {
    ingest::validate(path, None)?;
    Ok(db
        .prepare(
            "SELECT e.id,e.rev,r.observed,e.body,e.crc FROM events e JOIN notes n USING(id)
             JOIN revisions r USING(rev)
             WHERE n.path=?1 AND e.rev<=?2 ORDER BY e.rev DESC LIMIT 1",
        )?
        .one(&[S(path), I(rev)], |r| {
            let body = r.optional(3)?;
            if snapshot::seal(r.int(0)?, r.int(1)?, r.int(2)?, path, body.as_deref()) != r.int(4)? {
                return Err("Damaged observation".into());
            }
            Ok(body.is_some())
        })?
        == Some(true))
}

fn respond(db: &Db, latest: i64, request: Request) -> Res<Value> {
    let at = match &request {
        Request::Stats {} => return query::stats(db),
        Request::Search { revision, .. }
        | Request::Show { revision, .. }
        | Request::Trace { revision, .. }
        | Request::Map { revision, .. } => *revision,
    };
    if !(1..=latest).contains(&at) {
        return Err("No such revision".into());
    }
    let observed = db
        .prepare("SELECT observed FROM revisions WHERE rev=?")?
        .one(&[I(at)], |r| r.int(0))?
        .ok_or("Missing revision")?;
    let mut result = match request {
        Request::Stats {} => unreachable!(),
        Request::Search { query, offset, .. } => {
            if !(0..=MAX_SAFE - PAGE).contains(&offset) || offset % PAGE != 0 {
                return Err("Invalid page offset".into());
            }
            query::search_at_indexed(db, at, &query, PAGE, offset)?
        }
        Request::Show { path, .. } => {
            if exists_at(db, &path, at)? {
                let entry = query::show(db, &path, Some(at))?;
                ingest::validate(&path, entry["body"].as_str())?;
                entry
            } else {
                json!({"missing":true})
            }
        }
        Request::Trace { from, to, .. } => {
            if !exists_at(db, &from, at)? || !exists_at(db, &to, at)? {
                json!({"missing":true})
            } else {
                recent::trace_with_limit(db, &from, &to, at, Some(256))?
            }
        }
        Request::Map { path, .. } => {
            // A neighborhood is read from current derived edges. Never show
            // that graph while inspecting an earlier edition.
            if at != latest {
                return Err("Map requires the latest revision".into());
            }
            ingest::validate(&path, None)?;
            map::neighborhood(db, &path, &["32".into()])?
        }
    };
    result["view"] = json!(at);
    result["viewObserved"] = json!(observed);
    Ok(result)
}
