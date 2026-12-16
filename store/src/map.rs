//! Bounded graph exchange for readers that cannot load a whole SQLite archive.
//! Edges already resolved against the ENTIRE vault are the authority. Never
//! re-parse only the selected files to decide whether a link is ambiguous.
use crate::{ingest, query, sqlite::*, Res};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

const MAX_NODES: usize = 96;
const MAX_EDGES: usize = 384;
const MAX_SAFE_ID: i64 = (1 << 53) - 1;

fn safe(n: i64) -> Res<i64> {
    if !(1..=MAX_SAFE_ID).contains(&n) {
        return Err("Expected a positive JavaScript-safe integer in graph export".into());
    }
    Ok(n)
}

struct Arc {
    to: i64,
    line: i64,
    discovery: bool,
}

struct View {
    limit: usize,
    seen: BTreeSet<i64>,
    nodes: Vec<(i64, u8)>,
    edges: BTreeMap<(i64, i64), Arc>,
    truncated: bool,
}

impl View {
    fn encounter(&mut self, node: i64, depth: u8, r: &Row<'_, '_>) -> Res<()> {
        let source = safe(r.int(0)?)?;
        let target = safe(r.int(2)?)?;
        let next = if source == node { target } else { source };
        let key = (source, r.int(1)?);
        if self.edges.contains_key(&key) {
            return Ok(());
        }
        let discovery = !self.seen.contains(&next);
        if discovery {
            if depth == 2 || self.nodes.len() >= self.limit {
                self.truncated = true;
                return Ok(());
            }
            self.nodes.push((next, depth + 1));
            self.seen.insert(next);
        } else if self.edges.len() >= MAX_EDGES {
            self.truncated = true;
            return Ok(());
        }
        // Never drop the incoming edge of a newly discovered vertex. We
        // keep at most MAX_EDGES plus one discovery edge per extra node.
        self.edges.insert(
            key,
            Arc {
                to: target,
                line: safe(r.int(3)?)?,
                discovery,
            },
        );
        Ok(())
    }

    fn collect(db: &Db, root: i64, limit: usize) -> Res<Self> {
        let mut result = Self {
            limit,
            seen: BTreeSet::from([root]),
            nodes: vec![(root, 0)],
            edges: BTreeMap::new(),
            truncated: false,
        };
        // Return at most 385 rows per direction per node. If any result set
        // reaches 385, there are already more occurrences than can fit.
        let mut outgoing = db.prepare(
            "SELECT src,ord,dst,line FROM edges WHERE src=?1
            AND dst IS NOT NULL ORDER BY ord LIMIT ?2",
        )?;
        let mut incoming = db.prepare(
            "SELECT src,ord,dst,line FROM edges WHERE dst=?1
            ORDER BY src,ord LIMIT ?2",
        )?;
        let mut pos = 0;
        while let Some(&(node, depth)) = result.nodes.get(pos) {
            for stmt in [&mut outgoing, &mut incoming] {
                stmt.query(&[I(node), I((MAX_EDGES + 1) as i64)], |row| {
                    result.encounter(node, depth, row)
                })?;
            }
            pos += 1;
        }
        let reserved = result.edges.values().filter(|arc| arc.discovery).count();
        let mut optional = MAX_EDGES - reserved;
        if result.edges.len() > MAX_EDGES {
            result.truncated = true;
            result.edges.retain(|_, arc| {
                if arc.discovery {
                    return true;
                }
                if optional > 0 {
                    optional -= 1;
                    return true;
                }
                false
            });
        }
        Ok(result)
    }
}

pub fn neighborhood(db: &Db, path: &str, options: &[String]) -> Res<Value> {
    let quotes = options.last().is_some_and(|s| s == "--quotes");
    let limit = match &options[..options.len() - usize::from(quotes)] {
        [] => MAX_NODES,
        [n] => n.parse::<usize>()?,
        _ => return Err("Expected [LIMIT] [--quotes]".into()),
    };
    if !(1..=MAX_NODES).contains(&limit) {
        return Err("Use a node limit between 1 and 96".into());
    }
    let revision = safe(db.scalar("SELECT max(rev) FROM revisions")?)?;
    let root = safe(query::resolve(db, path)?)?;
    let view = View::collect(db, root, limit)?;
    let mut lookup = db.prepare("SELECT path FROM notes JOIN docs USING(id) WHERE id=?")?;
    let mut nodes = Vec::with_capacity(view.nodes.len());
    for (id, _) in view.nodes {
        let path = lookup
            .one(&[I(id)], |r| r.text(0))?
            .ok_or("Missing active graph endpoint")?;
        ingest::validate(&path, None)?;
        nodes.push(json!({"id":id,"path":path}));
    }
    let mut edges = Vec::with_capacity(view.edges.len());
    let mut citation = db.prepare("SELECT quote FROM edges WHERE src=?1 AND ord=?2")?;
    for ((source, ordinal), link) in view.edges {
        let mut edge = json!({"from":source,"to":link.to,"line":link.line});
        if quotes {
            let full = citation
                .one(&[I(source), I(ordinal)], |r| r.text(0))?
                .ok_or("Missing graph citation")?;
            // The Rust parser retains at most 500 scalars. At that boundary
            // we cannot know the true length, so mark the last scalar omitted.
            let mut chars = full.chars();
            let mut quote = chars.by_ref().take(499).collect::<String>();
            if chars.next().is_some() {
                quote.push('…');
            }
            edge["quote"] = json!(quote);
        }
        edges.push(edge);
    }
    Ok(
        json!({"format":"brane.map.v1","revision":revision,"root":root,
              "nodes":nodes,"edges":edges,"truncated":view.truncated}),
    )
}
