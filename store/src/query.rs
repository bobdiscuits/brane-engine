//! File-path order matches the native CLI. SQL uses stored IDs, never array positions.
use crate::{ingest, recent, snapshot, sqlite::*, Res};
use brane::{search::SearchTerms as Filters, File, Vault};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, VecDeque};

pub fn stats(db: &Db) -> Res<Value> {
    Ok(json!({
        "schema":2,
        "revision":db.scalar("SELECT coalesce(max(rev),0) FROM revisions")?,
        "events":db.scalar("SELECT count(*) FROM events")?,
        "notes":db.scalar("SELECT count(*) FROM docs")?,
        "paths":db.scalar("SELECT count(*) FROM notes")?,
        "edges":db.scalar("SELECT count(*) FROM edges WHERE dst IS NOT NULL")?,
        "missing":db.scalar("SELECT count(*) FROM edges WHERE candidates=0")?,
        "ambiguous":db.scalar("SELECT count(*) FROM edges WHERE candidates>1")?,
        "tags":db.scalar("SELECT count(*) FROM tags")?
    }))
}

// FTS5 detail=none accepts individual trigrams. Use these only to prune
// candidates, then test the full literal substring using instr(). Short terms
// simply skip pruning. No user input is evaluated as an FTS expression.
fn prune(term: &str, grams: &mut BTreeSet<String>) {
    let chars: Vec<char> = term.chars().collect();
    if chars.len() >= 3 {
        for chunk in [&chars[..3], &chars[chars.len() - 3..]] {
            let s = chunk.iter().collect::<String>().replace('"', "\"\"");
            grams.insert(format!("\"{s}\""));
        }
    }
}

fn checked_query(query: &str, limit: i64, offset: i64) -> Res<String> {
    // Stdin JSON can carry NUL even though command-line arguments cannot.
    if query.contains('\0') {
        return Err("Search text cannot contain NUL".into());
    }
    if !(1..=1000).contains(&limit) || offset < 0 || query.len() > 4096 {
        return Err("Expected limit 1..1000, nonnegative offset and query up to 4096 bytes".into());
    }
    let lower = query.to_lowercase();
    if lower.split_whitespace().nth(64).is_some() {
        return Err("Maximum 64 terms".into());
    }
    Ok(lower)
}

#[test]
fn rejects_nul_in_desktop_search_text() {
    assert!(checked_query("term\0other", 40, 0).is_err());
}

// Use the same folded text as the live index. Only a tag query needs a
// Markdown parse, and even then only for surviving candidates, one at a time.
fn matches(filters: &Filters<'_>, file: File, folded_path: &str) -> bool {
    if !filters.paths.iter().all(|p| folded_path.contains(p)) {
        return false;
    }
    if !filters.words.is_empty() {
        let terms = ingest::folded(&file);
        if !filters.words.iter().all(|w| terms.contains(w)) {
            return false;
        }
    }
    if filters.tags.is_empty() {
        return true;
    }
    let vault = Vault::new(vec![file]);
    filters
        .tags
        .iter()
        .all(|tag| vault.tags(0).iter().any(|t| t.starts_with(tag)))
}

// Field order is the SQL rank: exact query in the folded path first, then
// bytewise path order. Paths are unique and never reused by a different ID.
#[derive(serde::Serialize, PartialEq, Eq, PartialOrd, Ord)]
struct Hit {
    #[serde(skip)]
    secondary: bool,
    path: String,
    id: i64,
}

fn indexed_window(
    db: &Db,
    lower: &str,
    filters: &Filters<'_>,
    omit: &BTreeSet<i64>,
    count: i64,
    start: i64,
) -> Res<Vec<Hit>> {
    let mut sql = "SELECT n.id,n.path,".to_owned();
    let mut params = Vec::new();
    if lower.is_empty() {
        sql.push('0');
    } else {
        sql.push_str("instr(d.folded_path,?)=0");
        params.push(S(lower));
    }
    sql.push_str(" AS secondary FROM docs d JOIN notes n USING(id) WHERE 1");
    if !omit.is_empty() {
        sql.push_str(" AND d.id NOT IN (");
        for (i, &id) in omit.iter().enumerate() {
            if i != 0 {
                sql.push(',');
            }
            sql.push('?');
            params.push(I(id));
        }
        sql.push(')');
    }
    let mut grams = BTreeSet::new();
    for &tag in &filters.tags {
        sql.push_str(" AND EXISTS(SELECT 1 FROM tags t WHERE t.id=d.id AND instr(t.tag,?)=1)");
        params.push(S(tag));
    }
    for &path in &filters.paths {
        sql.push_str(" AND instr(d.folded_path,?)>0");
        params.push(S(path));
        prune(path, &mut grams);
    }
    for &word in &filters.words {
        sql.push_str(" AND instr(d.terms,?)>0");
        params.push(S(word));
        prune(word, &mut grams);
    }
    let phrase = grams.into_iter().collect::<Vec<_>>().join(" AND ");
    if !phrase.is_empty() {
        sql.push_str(" AND d.id IN (SELECT rowid FROM tri WHERE tri MATCH ?)");
        params.push(S(&phrase));
    }
    // Browsing an empty query can use the ordered path index directly.
    if lower.is_empty() {
        sql.push_str(" ORDER BY n.path LIMIT ? OFFSET ?");
    } else {
        sql.push_str(" ORDER BY secondary,n.path LIMIT ? OFFSET ?");
    }
    params.extend([I(count), I(start)]);
    let mut hits = vec![];
    db.prepare(&sql)?.query(&params, |r| {
        hits.push(Hit {
            id: r.int(0)?,
            path: r.text(1)?,
            secondary: r.int(2)? != 0,
        });
        Ok(())
    })?;
    Ok(hits)
}

fn page(hits: &[Hit], limit: i64, offset: i64) -> Value {
    let take = hits.len().min(limit as usize);
    json!({"hits":&hits[..take],"offset":offset,"more":hits.len()>take})
}

pub fn search(db: &Db, query: &str, limit: i64, offset: i64) -> Res<Value> {
    let lower = checked_query(query, limit, offset)?;
    let filters = Filters::parse(&lower);
    let lower = filters.rank;
    let hits = indexed_window(db, lower, &filters, &BTreeSet::new(), limit + 1, offset)?;
    Ok(page(&hits, limit, offset))
}

fn checked_body(record: &Row<'_, '_>, id: i64, path: &str) -> Res<Option<String>> {
    let body = record.optional(1)?;
    ingest::validate(path, body.as_deref())?;
    if snapshot::seal(id, record.int(0)?, record.int(3)?, path, body.as_deref()) != record.int(2)? {
        return Err("Damaged historical revision".into());
    }
    Ok(body)
}

fn check_members(db: &Db, start: i64, end: i64) -> Res<()> {
    let checked = db
        .prepare(
            "SELECT count(*) FROM revisions r WHERE r.rev BETWEEN ?1 AND ?2
             AND r.observed>=0 AND r.members>0
             AND r.members=(SELECT count(*) FROM events e JOIN notes n USING(id) WHERE e.rev=r.rev)",
        )?
        .one(&[I(start), I(end)], |r| r.int(0))?;
    if checked != Some(end - start + 1) {
        return Err("Missing revision or observation. Verify the archive".into());
    }
    Ok(())
}

/// A search depends on an individual note's path and body, not on how links
/// resolve. Even a deletion, revival or alias change can be reversed locally.
/// Unchanged documents come from the trusted current index. The default
/// historical scan remains independent of all derived tables.
pub fn search_at_indexed(db: &Db, rev: i64, query: &str, limit: i64, offset: i64) -> Res<Value> {
    let current = db.scalar("SELECT max(rev) FROM revisions")?;
    if !(1..current).contains(&rev) {
        return search_at(db, rev, query, limit, offset);
    }
    let lower = checked_query(query, limit, offset)?;
    let Some(ids) = recent::suffix(db, rev, current)? else {
        return search_at(db, rev, query, limit, offset);
    };
    // A lost cache can still be inspected via the authoritative history.
    // A present but stale index instead requires an explicit verify/rebuild.
    if db.scalar(
        "SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN ('docs','tags','tri')",
    )? != 3
    {
        return search_at(db, rev, query, limit, offset);
    }
    check_members(db, rev, rev)?;
    let filters = Filters::parse(&lower);
    let lower = filters.rank;
    let mut selected = db.prepare(
        "SELECT e.rev,e.body,e.crc,r.observed,n.path
         FROM events e LEFT JOIN revisions r USING(rev) LEFT JOIN notes n USING(id)
         WHERE e.id=?1 AND e.rev<=?2 ORDER BY e.rev DESC LIMIT 1",
    )?;
    let mut bytes = 0;
    let mut hits = Vec::new();
    for &id in &ids {
        let prior = selected.one(&[I(id), I(rev)], |r| {
            let path = r.text(4)?;
            let body = checked_body(r, id, &path)?;
            Ok(body.map(|text| File { path, text }))
        })?;
        let Some(Some(file)) = prior else {
            // First added later or absent at this revision. Omit both from
            // the live query, including a now-revived note's current body.
            continue;
        };
        bytes += file.text.len();
        if bytes > recent::MAX_BYTES {
            return search_at(db, rev, query, limit, offset);
        }
        let path = file.path.clone();
        let folded = path.to_lowercase();
        if matches(&filters, file, &folded) {
            hits.push(Hit {
                secondary: !folded.contains(lower),
                path,
                id,
            });
        }
    }

    // At most K old hits can precede any unchanged hit. The first offset-K
    // unchanged hits therefore belong to the discarded prefix regardless of
    // the old hits' ranks. Fetch only the remaining window plus one lookahead.
    let k = hits.len() as i64;
    let start = (offset - k).max(0);
    hits.extend(indexed_window(
        db,
        lower,
        &filters,
        &ids,
        limit + 1 + k,
        start,
    )?);
    hits.sort_unstable();
    // skip <= k, and all k historic hits are present even beyond the last page.
    let skip = (offset - start) as usize;
    let mut result = page(&hits[skip..], limit, offset);
    result["revision"] = json!(rev);
    result["method"] = json!("historical-overlay");
    Ok(result)
}

pub fn search_at(db: &Db, rev: i64, query: &str, limit: i64, offset: i64) -> Res<Value> {
    let current = db.scalar("SELECT max(rev) FROM revisions")?;
    if !(1..=current).contains(&rev) {
        return Err("Expected an existing revision".into());
    }
    if rev == current {
        let mut result = search(db, query, limit, offset)?;
        result["revision"] = json!(rev);
        result["method"] = json!("current-index");
        return Ok(result);
    }
    let lower = checked_query(query, limit, offset)?;
    let filters = Filters::parse(&lower);
    let lower = filters.rank;
    // A missing event would silently reveal an older body. Check completeness
    // through the requested revision, without reading any later version.
    check_members(db, 1, rev)?;

    // Rank exact query substrings in the folded path first, preserving path
    // order within each group. Two walks of the covering path index avoid a
    // global sort or an offset-sized buffer. Read each selected body only once.
    let mut paths = db.prepare("SELECT id,path FROM notes ORDER BY path")?;
    let mut selected = db.prepare(
        "SELECT e.rev,e.body,e.crc,r.observed FROM events e JOIN revisions r USING(rev)
         WHERE e.id=?1 AND e.rev<=?2 ORDER BY e.rev DESC LIMIT 1",
    )?;
    let mut hits = Vec::new();
    let mut skip = offset;
    let mut more = false;
    for primary in [true, false] {
        if !primary && lower.is_empty() {
            break;
        }
        paths.query(&[], |r| {
            let id = r.int(0)?;
            let path = r.text(1)?;
            let folded_path = path.to_lowercase();
            if folded_path.contains(lower) != primary {
                return Ok(());
            }
            let body = selected.one(&[I(id), I(rev)], |record| checked_body(record, id, &path))?;
            // No event yet, or a tombstone. Both mean absent on this date.
            let Some(Some(text)) = body else {
                return Ok(());
            };
            if more
                || !matches(
                    &filters,
                    File {
                        path: path.clone(),
                        text,
                    },
                    &folded_path,
                )
            {
                return Ok(());
            }
            if skip > 0 {
                skip -= 1;
            } else if hits.len() < limit as usize {
                hits.push(json!({"id":id,"path":path}));
            } else {
                more = true;
            }
            Ok(())
        })?;
    }
    Ok(json!({"revision":rev,"method":"historical-scan","hits":hits,"offset":offset,"more":more}))
}

pub fn resolve(db: &Db, path: &str) -> Res<i64> {
    db.prepare("SELECT n.id FROM notes n JOIN docs d USING(id) WHERE n.path=?")?
        .one(&[S(path)], |r| r.int(0))?
        .ok_or_else(|| format!("No current file at {path:?}").into())
}

/// Reconstruct the selected revision independently of the current index.
/// This is the fidelity path for historical inspection, not a materialized
/// secondary index per revision. Never reuse today's aliases to resolve it.
pub fn past_trace(db: &Db, from: &str, to: &str, rev: i64) -> Res<Value> {
    replay(db, from, to, rev, None)
}

fn revision_vault(
    db: &Db,
    from: &str,
    to: &str,
    rev: i64,
    bounded: bool,
) -> Res<Option<(Vault, usize, usize)>> {
    if !(1..=db.scalar("SELECT max(rev) FROM revisions")?).contains(&rev) {
        return Err("Expected an existing revision".into());
    }
    let mut files = Vec::new();
    let mut bytes = 0usize;
    let mut too_large = false;
    db.prepare(
        "SELECT n.path,e.body,n.id,e.rev,r.observed,e.crc FROM notes n
         JOIN events e ON n.id=e.id JOIN revisions r ON r.rev=e.rev
         WHERE e.rev=(SELECT max(rev) FROM events WHERE id=n.id AND rev<=?1)
         ORDER BY n.path",
    )?
    .query(&[I(rev)], |r| {
        if too_large {
            return Ok(());
        }
        let path = r.text(0)?;
        let body = r.optional(1)?;
        if snapshot::seal(r.int(2)?, r.int(3)?, r.int(4)?, &path, body.as_deref()) != r.int(5)? {
            return Err("Damaged historical revision".into());
        }
        if let Some(text) = body {
            // Limit desktop full replay inputs separately from returned hops.
            // The standalone CLI remains available for larger collections.
            bytes = bytes.saturating_add(text.len());
            if bounded && (files.len() >= 100_000 || bytes > 128 * 1024 * 1024) {
                too_large = true;
                return Ok(());
            }
            files.push(File { path, text });
        }
        Ok(())
    })?;
    if too_large {
        return Ok(None);
    }
    let resolve = |path: &str| {
        files
            .binary_search_by(|f| f.path.as_str().cmp(path))
            .map_err(|_| format!("No file at {path:?} in revision {rev}"))
    };
    let (start, end) = (resolve(from)?, resolve(to)?);
    let v = Vault::new(files);
    Ok(Some((v, start, end)))
}

pub fn dated(db: &Db, from: &str, to: &str, rev: i64, known: u32) -> Res<Value> {
    if known == 0 || from == to {
        return Err("Expected two different reports and a positive knowledge day".into());
    }
    let Some((v, start, end)) = revision_vault(db, from, to, rev, true)? else {
        return Ok(
            json!({"revision":rev,"cutoff":known,"status":"incomplete","reason":"replay limit"}),
        );
    };
    let mut result = v.dated_trace(start, end, known, None, 4096);
    result["revision"] = json!(rev);
    Ok(result)
}

pub(crate) fn replay(db: &Db, from: &str, to: &str, rev: i64, budget: Option<usize>) -> Res<Value> {
    let Some((v, start, end)) = revision_vault(db, from, to, rev, budget.is_some())? else {
        return Ok(json!({"largeReplay":true}));
    };
    let route = v.trace(start, end);
    if let (Some(max), Some(items)) = (budget, route.as_ref()) {
        if items.len() > max {
            return Ok(json!({"tooLong":true}));
        }
    }
    let hops = route.map(|route| {
        route.into_iter().map(|h|json!({
        "from":v.files[h.from].path,"to":v.files[h.to].path,"source":v.files[h.source].path,
        "line":h.line,"quote":h.quote
    })).collect::<Vec<_>>()
    });
    Ok(json!({"revision":rev,"from":from,"to":to,"hops":hops}))
}

pub fn trace(db: &Db, from: &str, to: &str) -> Res<Value> {
    let rev = db.scalar("SELECT max(rev) FROM revisions")?;
    walk(db, from, to, rev, false, None)
}

pub(crate) fn walk(
    db: &Db,
    from: &str,
    to: &str,
    rev: i64,
    historical: bool,
    budget: Option<usize>,
) -> Res<Value> {
    // Only these two static table names may enter the statement. Values
    // supplied by users remain bound parameters.
    let edges = if historical {
        "temp.brane_hops"
    } else {
        "main.edges"
    };
    let start = resolve(db, from)?;
    let end = resolve(db, to)?;
    let mut paths = HashMap::from([(start, (start, start, 0))]);
    let mut queue = VecDeque::from([start]);
    let mut outgoing = db.prepare(&format!(
        "SELECT dst,src,ord FROM {edges} WHERE src=? AND dst IS NOT NULL ORDER BY ord"
    ))?;
    let mut incoming = db.prepare(&format!(
        "SELECT e.src,e.src,e.ord FROM {edges} e JOIN notes n ON n.id=e.src
            WHERE e.dst=? ORDER BY n.path,e.ord"
    ))?;
    // Read a bounded prefix in link order from the *same revision*. At a
    // hub a known reverse edge to the endpoint avoids sorting its fan-in.
    // A miss always falls back to the full ordered traversal.
    let mut last_hop = HashMap::new();
    if start != end {
        db.prepare(&format!(
            "SELECT dst,ord FROM {edges} WHERE src=? AND dst IS NOT NULL ORDER BY ord LIMIT 64"
        ))?
        .query(&[I(end)], |r| {
            last_hop.entry(r.int(0)?).or_insert(r.int(1)?);
            Ok(())
        })?;
        if last_hop.is_empty()
            && db
                .prepare(&format!("SELECT 1 FROM {edges} WHERE dst=? LIMIT 1"))?
                .one(&[I(end)], |r| r.int(0))?
                .is_none()
        {
            return Ok(json!({"revision":rev,"from":from,"to":to,"hops":null}));
        }
    }
    while let Some(node) = queue.pop_front() {
        if paths.contains_key(&end) {
            break;
        }
        // Match Vault::trace tie-breaking: outgoing links first, then
        // backlinks in source path order, retaining original link order.
        for (reverse, stmt) in [(false, &mut outgoing), (true, &mut incoming)] {
            if reverse {
                if paths.contains_key(&end) {
                    break;
                }
                if let Some(&ord) = last_hop.get(&node) {
                    paths.insert(end, (node, end, ord));
                    break;
                }
            }
            stmt.query(&[I(node)], |r| {
                let next = r.int(0)?;
                if let std::collections::hash_map::Entry::Vacant(entry) = paths.entry(next) {
                    entry.insert((node, r.int(1)?, r.int(2)?));
                    queue.push_back(next);
                }
                Ok(())
            })?;
        }
    }
    if !paths.contains_key(&end) {
        return Ok(json!({"revision":rev,"from":from,"to":to,"hops":null}));
    }
    // Check the predecessor chain before allocating citation strings.
    if let Some(max) = budget {
        let mut node = end;
        for _ in 0..max {
            if node == start {
                break;
            }
            node = paths.get(&node).ok_or("Broken path")?.0;
        }
        if node != start {
            return Ok(json!({"tooLong":true}));
        }
    }
    let mut cite = db.prepare(&format!(
        "SELECT a.path,b.path,s.path,e.line,e.quote FROM {edges} e
         JOIN notes a ON a.id=?1 JOIN notes b ON b.id=?2 JOIN notes s ON s.id=e.src
         WHERE e.src=?3 AND e.ord=?4"
    ))?;
    let mut hops = vec![];
    let mut cursor = end;
    while cursor != start {
        let &(prev, source, ord) = paths.get(&cursor).ok_or("Broken path")?;
        let hop = cite
            .one(&[I(prev), I(cursor), I(source), I(ord)], |r| {
                Ok(json!({
                    "from":r.text(0)?,"to":r.text(1)?,"source":r.text(2)?,
                    "line":r.int(3)?,"quote":r.text(4)?
                }))
            })?
            .ok_or("Missing citation")?;
        hops.push(hop);
        cursor = prev;
    }
    hops.reverse();
    Ok(json!({"revision":rev,"from":from,"to":to,"hops":hops}))
}

pub fn links(db: &Db, path: &str) -> Res<Value> {
    let id = resolve(db, path)?;
    let mut outgoing = vec![];
    let mut incoming = vec![];
    db.prepare(
        "SELECT e.target,n.path,e.line,e.quote,e.candidates FROM edges e
        LEFT JOIN notes n ON n.id=e.dst WHERE e.src=? ORDER BY e.ord",
    )?
    .query(&[I(id)], |r| {
        outgoing.push(
            json!({"target":r.text(0)?,"path":r.optional(1)?,"line":r.int(2)?,
                "quote":r.text(3)?,"candidates":r.int(4)?}),
        );
        Ok(())
    })?;
    db.prepare(
        "SELECT n.path,e.line,e.quote FROM edges e JOIN notes n ON n.id=e.src
        WHERE e.dst=?1 AND e.src<>?1 ORDER BY n.path,e.ord",
    )?
    .query(&[I(id)], |r| {
        incoming.push(json!({"source":r.text(0)?,"line":r.int(1)?,"quote":r.text(2)?}));
        Ok(())
    })?;
    Ok(json!({"id":id,"path":path,"links":outgoing,"backlinks":incoming}))
}

pub fn history(db: &Db, path: &str) -> Res<Value> {
    let mut changes = vec![];
    db.prepare(
        "SELECT id,rev,observed,body IS NULL FROM notes JOIN events USING(id)
        JOIN revisions USING(rev) WHERE path=? ORDER BY rev",
    )?
    .query(&[S(path)], |r| {
        changes.push(
            json!({"id":r.int(0)?,"revision":r.int(1)?,"observed":r.int(2)?,
                "removed":r.int(3)?!=0}),
        );
        Ok(())
    })?;
    if changes.is_empty() {
        return Err("Unknown path".into());
    }
    Ok(json!({"path":path,"changes":changes}))
}

pub fn show(db: &Db, path: &str, revision: Option<i64>) -> Res<Value> {
    let latest = db.scalar("SELECT max(rev) FROM revisions")?;
    let rev = revision.unwrap_or(latest);
    if !(1..=latest).contains(&rev) {
        return Err("Expected an existing revision".into());
    }
    db.prepare(
        "SELECT id,rev,observed,body,crc FROM notes JOIN events USING(id)
        JOIN revisions USING(rev) WHERE path=?1 AND rev<=?2 ORDER BY rev DESC LIMIT 1",
    )?
    .one(&[S(path), I(rev)], |r| {
        let body = r.optional(3)?;
        if snapshot::seal(r.int(0)?, r.int(1)?, r.int(2)?, path, body.as_deref()) != r.int(4)? {
            return Err("Damaged historical revision".into());
        }
        Ok(json!({"path":path,"id":r.int(0)?,
            "revision":r.int(1)?,"observed":r.int(2)?,"body":body}))
    })?
    .ok_or_else(|| "No observation of this path by that revision".into())
}
