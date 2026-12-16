//! Authoritative changes and all derived indexes commit in a single transaction.
use crate::{query, snapshot, sqlite::*, Res};
use brane::{File, Vault};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Read,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

pub const MAX_NOTE: usize = 4 * 1024 * 1024;
pub const MAX_PATH: usize = 4096;

pub fn validate(path: &str, text: Option<&str>) -> Res<()> {
    if path.len() > MAX_PATH
        || path.contains([':', '\\'])
        || path.chars().any(char::is_control)
        || path.split('/').any(|s| s.starts_with('.') || s.is_empty())
        || !path.to_ascii_lowercase().ends_with(".md")
    {
        return Err(format!("Invalid relative Markdown path {path:?}").into());
    }
    if text.is_some_and(|s| s.len() > MAX_NOTE || s.contains('\0')) {
        return Err(format!("Invalid text or Markdown file larger than 4 MiB: {path:?}").into());
    }
    Ok(())
}

fn scan(root: &Path, dir: &Path, names: &mut Vec<String>) -> Res<()> {
    for item in fs::read_dir(dir)? {
        let item = item?;
        let name = item.file_name();
        let name = name.to_str().ok_or("Non-UTF-8 path")?;
        if name.starts_with('.') {
            continue;
        }
        let path = item.path();
        let kind = item.file_type()?;
        if kind.is_symlink() {
            return Err("Source contains a symlink. Use a regular Markdown tree".into());
        }
        if kind.is_dir() {
            scan(root, &path, names)?;
        } else if name.to_ascii_lowercase().ends_with(".md") {
            if !kind.is_file() {
                return Err("Expected a regular Markdown file".into());
            }
            let key = path
                .strip_prefix(root)?
                .iter()
                .map(|part| part.to_str().ok_or("Non-UTF-8 path"))
                .collect::<Result<Vec<_>, _>>()?
                .join("/");
            validate(&key, None)?;
            names.push(key);
        }
    }
    Ok(())
}

fn read(root: &Path, name: &str) -> Res<String> {
    let path = root.join(name);
    let before = path.symlink_metadata()?;
    if !before.is_file() || path.canonicalize()? != path {
        return Err("File changed type or path while importing".into());
    }
    let mut opened = fs::File::open(path)?;
    let same = |stat: fs::Metadata| {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if (before.dev(), before.ino()) != (stat.dev(), stat.ino()) {
                return false;
            }
        }
        stat.is_file()
            && before.len() == stat.len()
            && before.modified().ok() == stat.modified().ok()
    };
    if !same(opened.metadata()?) {
        return Err("Source changed before reading".into());
    }
    let mut text = String::new();
    opened
        .by_ref()
        .take((MAX_NOTE + 1) as u64)
        .read_to_string(&mut text)?;
    validate(name, Some(&text))?;
    if !same(opened.metadata()?) || before.len() != text.len() as u64 {
        return Err("Source changed during import".into());
    }
    Ok(text)
}

struct ChangeSet<'db> {
    db: &'db Db,
    rev: i64,
    observed: i64,
    event: Statement<'db>,
    members: i64,
}
impl<'db> ChangeSet<'db> {
    fn new(db: &'db Db) -> Res<Self> {
        Ok(Self {
            db,
            rev: db.scalar("SELECT coalesce(max(rev),0)+1 FROM revisions")?,
            observed: SystemTime::now()
                .duration_since(UNIX_EPOCH)?
                .as_secs()
                .try_into()?,
            event: db.prepare("INSERT INTO events VALUES(?1,?2,?3,?4)")?,
            members: 0,
        })
    }
    fn write(&mut self, id: i64, path: &str, body: Option<&str>) -> Res<()> {
        if self.members == 0 {
            self.db
                .prepare("INSERT INTO revisions VALUES(?1,?2,0)")?
                .exec(&[I(self.rev), I(self.observed)])?;
        }
        snapshot::append(&mut self.event, id, self.rev, self.observed, path, body)?;
        self.members += 1;
        Ok(())
    }
    fn finish(&self) -> Res<()> {
        if self.members > 0 {
            self.db
                .prepare("UPDATE revisions SET members=?2 WHERE rev=?1")?
                .exec(&[I(self.rev), I(self.members)])?;
        }
        Ok(())
    }
}

// One explicit set of existing files, one atomic revision. An invalid
// sibling aborts the whole transaction. Unlisted paths are never scanned.
pub fn update(db: &Db, paths: &[String], many: bool) -> Res<Value> {
    if !(1..=64).contains(&paths.len()) || (!many && paths.len() != 1) {
        return Err("Choose between 1 and 64 existing notes".into());
    }
    let mut unique = BTreeSet::new();
    for path in paths {
        validate(path, None)?;
        if !unique.insert(path) {
            return Err("A refresh path was supplied twice".into());
        }
    }
    let bound = db
        .prepare("SELECT root FROM binding")?
        .one(&[], |r| r.text(0))?
        .ok_or("Bind a complete source tree with import --rebind first")?;
    let root = Path::new(&bound);
    if !root.is_absolute() || root.canonicalize()? != root {
        return Err("Invalid or moved bound source directory".into());
    }
    let mut changes = ChangeSet::new(db)?;
    let mut lookup =
        db.prepare("SELECT id,body IS ?2 FROM head JOIN docs USING(id) WHERE path=?1")?;
    let mut ids = Vec::with_capacity(paths.len());
    let mut touched = BTreeSet::new();
    let mut bytes = 0;
    for path in paths {
        let text = read(root, path)?;
        bytes += text.len();
        if bytes > 16 * 1024 * 1024 {
            return Err("Refresh exceeds 16 MiB. Use import or smaller groups".into());
        }
        let (id, same) = lookup
            .one(&[S(path), S(&text)], |r| Ok((r.int(0)?, r.int(1)? == 1)))?
            .ok_or("Refresh requires an existing note. Use import for new paths")?;
        ids.push(id);
        if !same {
            changes.write(id, path, Some(&text))?;
            touched.insert(id);
        }
    }
    drop(lookup);
    changes.finish()?;
    let (mode, rev) = if touched.is_empty() {
        ("unchanged", changes.rev - 1)
    } else {
        (refresh(db, changes.rev, &touched)?, changes.rev)
    };
    if many {
        return Ok(
            json!({"ids":ids,"updated":touched.len(),"unchanged":paths.len()-touched.len(),
            "index":mode,"revision":rev}),
        );
    }
    Ok(json!({"id":ids[0],"index":mode,"revision":rev}))
}

pub fn sync(db: &Db, folder: &Path, new: bool, rebind: bool) -> Res<Value> {
    let root = folder.to_str().ok_or("Non-UTF-8 root")?;
    let bound = db
        .prepare("SELECT root FROM binding")?
        .one(&[], |r| r.text(0))?;
    if bound.as_deref() != Some(root) {
        if !new && !rebind {
            return Err("Source directory differs or database is restored. Check the complete source tree first, then pass --rebind".into());
        }
        db.prepare("INSERT OR REPLACE INTO binding VALUES(1,?1)")?
            .exec(&[S(root)])?;
    }
    let mut names = Vec::new();
    scan(folder, folder, &mut names)?;
    if names.is_empty() {
        return Err("No Markdown files. Refusing an empty import".into());
    }
    names.sort_unstable();

    let mut prior = BTreeMap::new();
    if !new {
        db.prepare(
            "SELECT n.path,n.id,d.id IS NOT NULL,
                     (SELECT body IS NOT NULL FROM events WHERE id=n.id ORDER BY rev DESC LIMIT 1)
                    FROM notes n LEFT JOIN docs d USING(id)",
        )?
        .query(&[], |r| {
            if r.int(2)? != r.int(3)? {
                return Err("Stale document inventory. Rebuild first".into());
            }
            prior.insert(r.text(0)?, (r.int(1)?, r.int(3)? != 0));
            Ok(())
        })?;
    }
    let mut next = db.scalar("SELECT coalesce(max(id),0) FROM notes")?;
    let mut changes = ChangeSet::new(db)?;
    let rev = changes.rev;
    let mut same =
        db.prepare("SELECT body IS ?2 FROM events WHERE id=?1 ORDER BY rev DESC LIMIT 1")?;
    let mut note = db.prepare("INSERT INTO notes VALUES(?1,?2)")?;

    let mut touched = BTreeSet::new();
    let (mut added, mut revived, mut removed) = (0usize, 0usize, 0usize);
    for path in &names {
        let text = read(folder, path)?;
        let id = match prior.remove(path) {
            Some((id, true)) => {
                if same.one(&[I(id), S(&text)], |r| r.int(0))? == Some(1) {
                    continue;
                }
                id
            }
            Some((id, false)) => {
                revived += 1;
                id
            }
            None => {
                added += 1;
                next = next.checked_add(1).ok_or("Out of IDs")?;
                note.exec(&[I(next), S(path)])?;
                next
            }
        };
        changes.write(id, path, Some(&text))?;
        touched.insert(id);
    }
    for (path, (id, active)) in &prior {
        if *active {
            changes.write(*id, path, None)?;
            removed += 1;
        }
    }
    let mut second = Vec::new();
    scan(folder, folder, &mut second)?;
    second.sort_unstable();
    if names != second {
        return Err("Source paths changed during import".into());
    }

    changes.finish()?;
    let mode = if removed + added + revived != 0 {
        rebuild(db)?;
        "full"
    } else if touched.is_empty() {
        "unchanged"
    } else {
        refresh(db, rev, &touched)?
    };
    Ok(json!({
        "revision":if mode=="unchanged" {rev-1} else {rev}, "index":mode, "notes":names.len(),
        "added":added,"revived":revived,"removed":removed,
        "updated":touched.len()-added-revived, "unchanged":names.len()-touched.len()
    }))
}

// The same path can contribute its exact filename and a repeated alias.
// Collapse those entries once, preserving exact-name priority.
fn keys(path: &str, aliases: &[String]) -> BTreeMap<(bool, String), bool> {
    let mut keys = BTreeMap::new();
    for (qualified, key, literal) in brane::link_keys(path, aliases) {
        *keys.entry((qualified, key)).or_insert(false) |= literal;
    }
    keys
}

pub(crate) const FIND_KEY: &str =
    "SELECT min(id),count(*) FROM link_keys WHERE qualified=?1 AND key=?2
     GROUP BY literal ORDER BY literal DESC LIMIT 1";

// Resolve only the probes for one changed link. An ambiguous result blocks
// fallback, just as in Vault::resolve_link. No body or neighbor list is loaded.
pub(crate) fn resolve_stored(
    stmt: &mut Statement<'_>,
    source: i64,
    path: &str,
    target: &str,
    relative: bool,
) -> Res<(i64, i64)> {
    let matched = brane::lookup_link(path, target, relative, |lookup| {
        let (qualified, key) = match lookup {
            brane::Lookup::Source => return Some(Ok((source, 1))),
            brane::Lookup::Path(key) => (1, key),
            brane::Lookup::Name(key) => (0, key),
        };
        stmt.one(&[I(qualified), S(key)], |r| Ok((r.int(0)?, r.int(1)?)))
            .transpose()
    });
    Ok(matched.transpose()?.unwrap_or((0, 0)))
}

/// Rust file positions follow path order. Stable IDs travel alongside them.
struct Projection {
    ids: Vec<i64>,
    vault: Vault,
}
impl Projection {
    fn select(db: &Db, sql: &str, params: &[Param<'_>]) -> Res<Self> {
        let mut files = vec![];
        let mut ids = vec![];
        db.prepare(sql)?.query(params, |r| {
            ids.push(r.int(0)?);
            files.push(File {
                path: r.text(1)?,
                text: r.text(2)?,
            });
            Ok(())
        })?;
        Ok(Self {
            ids,
            vault: Vault::new(files),
        })
    }
    fn full(db: &Db) -> Res<Self> {
        Self::select(db, "SELECT id,path,body FROM head ORDER BY path", &[])
    }
    fn persist(&self, db: &Db, touched: Option<&BTreeSet<i64>>, keep_links: bool) -> Res<()> {
        let mut insert = db.prepare("INSERT INTO docs VALUES(?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET terms=excluded.terms, aliases=excluded.aliases")?;
        let mut register = db.prepare("INSERT INTO link_keys VALUES(?1,?2,?3,?4)")?;
        let mut resolve = db.prepare(FIND_KEY)?;
        let mut tag = db.prepare("INSERT INTO tags VALUES(?1,?2)")?;
        let mut edge = db.prepare("INSERT INTO edges VALUES(?1,?2,?3,?4,?5,?6,?7,?8)")?;
        let mut delete_terms = db.prepare(
            "INSERT INTO tri(tri,rowid,terms) SELECT 'delete',id,terms FROM docs WHERE id=?",
        )?;
        let mut delete_tags = db.prepare("DELETE FROM tags WHERE id=?")?;
        let mut delete_edges = db.prepare("DELETE FROM edges WHERE src=?")?;
        let mut cite = db.prepare("UPDATE edges SET line=?3,quote=?4 WHERE src=?1 AND ord=?2")?;
        let mut index = db.prepare("INSERT INTO tri(rowid,terms) VALUES(?1,?2)")?;
        for (i, &id) in self.ids.iter().enumerate() {
            if let Some(changes) = touched {
                if !changes.contains(&id) {
                    continue;
                }
                // Retire postings before replacing the external content row.
                delete_terms.exec(&[I(id)])?;
                delete_tags.exec(&[I(id)])?;
                if !keep_links {
                    delete_edges.exec(&[I(id)])?;
                }
            }
            let f = &self.vault.files[i];
            let terms = folded(f);
            insert.exec(&[
                I(id),
                S(&f.path.to_lowercase()),
                S(&terms),
                S(&serde_json::to_string(self.vault.aliases(i))?),
            ])?;
            if touched.is_some() {
                index.exec(&[I(id), S(&terms)])?;
            } else {
                for ((qualified, key), literal) in keys(&f.path, self.vault.aliases(i)) {
                    register.exec(&[
                        I(i64::from(qualified)),
                        S(&key),
                        I(id),
                        I(i64::from(literal)),
                    ])?;
                }
            }
            for t in self.vault.tags(i) {
                tag.exec(&[S(t), I(id)])?;
            }
            for (j, l) in self.vault.links(i).iter().enumerate() {
                if keep_links {
                    cite.exec(&[I(id), I(j as i64), I(l.line as i64), S(&l.quote)])?;
                    continue;
                }
                let relative = self.vault.relative_link(i, j);
                let (dst, count) = if touched.is_some() {
                    resolve_stored(&mut resolve, id, &f.path, &l.target, relative)?
                } else {
                    (
                        l.matches.first().map_or(0, |&k| self.ids[k]),
                        l.matches.len() as i64,
                    )
                };
                edge.exec(&[
                    I(id),
                    I(j as i64),
                    S(&l.target),
                    I(i64::from(relative)),
                    if count == 1 { I(dst) } else { Null },
                    I(count),
                    I(l.line as i64),
                    S(&l.quote),
                ])?;
            }
        }
        if touched.is_none() {
            db.batch("INSERT INTO tri(tri) VALUES('rebuild')")?;
        }
        Ok(())
    }
}

pub(crate) fn folded(f: &File) -> String {
    format!("{}\n{}", f.path, f.text.trim_start_matches('\u{feff}')).to_lowercase()
}

pub fn rebuild(db: &Db) -> Res<()> {
    db.batch(include_str!("index.sql"))?;
    Projection::full(db)?.persist(db, None, false)
}

fn refresh(db: &Db, rev: i64, touched: &BTreeSet<i64>) -> Res<&'static str> {
    // For edits without outgoing links, other paths are irrelevant. Alias
    // changes affect arbitrary other notes and require global resolution.
    let changes=Projection::select(db,"SELECT e.id,n.path,e.body FROM events e JOIN notes n USING(id) WHERE e.rev=? ORDER BY n.path",&[I(rev)])?;
    let mut aliases = db.prepare("SELECT aliases FROM docs WHERE id=?")?;
    let mut same_links = true;
    let mut previous =
        db.prepare("SELECT ord,target,relative FROM edges WHERE src=? ORDER BY ord")?;
    for (i, &id) in changes.ids.iter().enumerate() {
        if aliases.one(&[I(id)], |r| r.text(0))?
            != Some(serde_json::to_string(changes.vault.aliases(i))?)
        {
            rebuild(db)?;
            return Ok("full");
        }
        let current = changes.vault.links(i);
        if same_links {
            let mut j = 0;
            previous.query(&[I(id)], |r| {
                if j >= current.len()
                    || r.int(0)? != j as i64
                    || r.text(1)? != current[j].target
                    || (r.int(2)? != 0) != changes.vault.relative_link(i, j)
                {
                    same_links = false;
                }
                j += 1;
                Ok(())
            })?;
            same_links &= j == current.len();
        }
    }
    // Aliases and paths are unchanged. Reuse the committed name index
    // even if the edited documents now point to entirely different files.
    changes.persist(db, Some(touched), same_links)?;
    Ok("incremental")
}

pub fn verify(db: &Db) -> Res<Value> {
    let ok = db
        .prepare("PRAGMA integrity_check")?
        .one(&[], |r| r.text(0))?;
    if ok.as_deref() != Some("ok") {
        return Err("Database integrity failure".into());
    }
    db.prepare("PRAGMA foreign_key_check")?
        .query(&[], |_| Err("Foreign key mismatch".into()))?;
    db.batch("INSERT INTO tri(tri,rank) VALUES('integrity-check',1)")?;
    snapshot::verify_history(db)?;
    let projection = Projection::full(db)?;
    let v = &projection.vault;
    let mut doc = db.prepare("SELECT folded_path,terms,aliases FROM docs WHERE id=?")?;
    let mut name_count = 0;
    let mut names =
        db.prepare("SELECT literal FROM link_keys WHERE qualified=?1 AND key=?2 AND id=?3")?;
    let mut tags = db.prepare("SELECT tag FROM tags WHERE id=? ORDER BY tag")?;
    let mut edges=db.prepare("SELECT ord,target,coalesce(dst,-1),candidates,line,quote,relative FROM edges WHERE src=? ORDER BY ord")?;
    if db.scalar("SELECT count(*) FROM docs")? as usize != v.files.len() {
        return Err("Live inventory mismatch".into());
    }
    for (i, &id) in projection.ids.iter().enumerate() {
        let f = &v.files[i];
        for ((qualified, key), literal) in keys(&f.path, v.aliases(i)) {
            let value = names.one(&[I(i64::from(qualified)), S(&key), I(id)], |r| r.int(0))?;
            if value != Some(i64::from(literal)) {
                return Err(format!("Document {id} name mismatch").into());
            }
            name_count += 1;
        }
        let values = doc.one(&[I(id)], |r| Ok((r.text(0)?, r.text(1)?, r.text(2)?)))?;
        if values
            != Some((
                f.path.to_lowercase(),
                folded(f),
                serde_json::to_string(v.aliases(i))?,
            ))
        {
            return Err(format!("Document {id} index mismatch").into());
        }
        let mut expected = v.tags(i).iter();
        tags.query(&[I(id)], |r| {
            if expected.next() != Some(&r.text(0)?) {
                return Err(format!("Document {id} tag mismatch").into());
            }
            Ok(())
        })?;
        if expected.next().is_some() {
            return Err("Missing tag".into());
        }
        let mut expected = v.links(i).iter().enumerate();
        edges.query(&[I(id)], |r| {
            let (j, l) = expected.next().ok_or("Unexpected edge")?;
            let dst = match l.matches.as_slice() {
                [k] => projection.ids[*k],
                _ => -1,
            };
            if r.int(0)? != j as i64
                || r.text(1)? != l.target
                || r.int(2)? != dst
                || r.int(3)? != l.matches.len() as i64
                || r.int(4)? != l.line as i64
                || r.text(5)? != l.quote
                || r.int(6)? != i64::from(v.relative_link(i, j))
            {
                return Err(format!("Document {id} edge mismatch").into());
            }
            Ok(())
        })?;
        if expected.next().is_some() {
            return Err("Missing edge".into());
        }
    }
    if name_count != db.scalar("SELECT count(*) FROM link_keys")? {
        return Err("Unexpected name entries".into());
    }
    let mut result = query::stats(db)?;
    result["verified"] = json!(true);
    Ok(result)
}
