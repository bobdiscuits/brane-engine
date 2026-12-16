//! Vault logic shared by the WebAssembly app and the native command line tool.
use pulldown_cmark::{html, Event, LinkType, Options, Parser, Tag, TagEnd};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, VecDeque};

pub mod audio;
#[cfg(target_arch = "wasm32")]
mod bridge;
pub mod catalog;
pub mod discover;
mod layout;
pub mod listen;
mod outline;
pub mod search;
mod temporal;

#[derive(Clone, Serialize, Deserialize)]
pub struct File {
    pub path: String,
    pub text: String,
}

#[derive(Default)]
struct Parsed {
    html: std::sync::OnceLock<String>,
    links: Vec<Link>,
    // Standard Markdown destinations are relative to their source. Vault wiki paths
    // are root-first. Keep this distinction without changing the serialized Link.
    relative: BTreeSet<usize>,
    asset_title: Option<String>,
    tags: BTreeSet<String>,
    aliases: Vec<String>,
    search: String,
}
#[derive(Clone, Serialize)]
pub struct Link {
    pub target: String,
    pub line: usize,
    pub quote: String,
    pub matches: Vec<usize>,
}
#[derive(Default)]
pub struct Vault {
    pub files: Vec<File>,
    parsed: Vec<Parsed>,
    incoming: Vec<Vec<(usize, usize)>>,
    names: HashMap<String, Vec<usize>>,
    paths: HashMap<String, Vec<usize>>,
}
#[derive(Serialize, Debug)]
pub struct Hop {
    pub from: usize,
    pub to: usize,
    pub source: usize,
    pub line: usize,
    pub quote: String,
}

fn stem(path: &str) -> &str {
    path.get(..path.len().saturating_sub(3))
        .filter(|_| path.to_ascii_lowercase().ends_with(".md"))
        .unwrap_or(path)
}
fn folder(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |p| p.0)
}
fn name(path: &str) -> &str {
    stem(path.rsplit('/').next().unwrap_or(path))
}

fn decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if let Some(Ok(b)) = s.get(i + 1..i + 3).map(|x| u8::from_str_radix(x, 16)) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_owned())
}

fn properties(s: &str, p: &mut Parsed) {
    // Deliberately limited to simple string/list values. Never rewrite YAML.
    let mut key = "";
    for line in s.lines() {
        let line = line.trim();
        let value = if let Some(v) = line.strip_prefix("- ") {
            v
        } else if let Some((k, v)) = line.split_once(':') {
            key = k.trim();
            v.trim()
        } else {
            continue;
        };
        for item in value.trim_matches(['[', ']']).split(',') {
            let v = item
                .trim()
                .trim_matches(['\'', '"'])
                .trim_start_matches('#');
            if v.is_empty() {
                continue;
            }
            match key {
                "aliases" | "alias" => p.aliases.push(v.to_string()),
                "tags" | "tag" => {
                    p.tags.insert(v.to_lowercase());
                }
                _ => {}
            }
        }
    }
}
/// Markdown display label, never a substitute for path or ID. Requested
/// only by board pages, so graph loads don't store another copy of each title.
pub fn first_heading(text: &str) -> Option<String> {
    let mut inside = false;
    let mut title = String::new();
    let options = Options::ENABLE_YAML_STYLE_METADATA_BLOCKS
        | Options::ENABLE_WIKILINKS
        | Options::ENABLE_STRIKETHROUGH;
    for e in Parser::new_ext(text.trim_start_matches('\u{feff}'), options) {
        match e {
            Event::Start(Tag::Heading { .. }) => inside = true,
            Event::Text(s) | Event::Code(s) if inside => title.push_str(&s),
            Event::SoftBreak | Event::HardBreak if inside => title.push(' '),
            Event::End(TagEnd::Heading(_)) => {
                if !title.trim().is_empty() {
                    return Some(title.trim().to_owned());
                }
                title.clear();
                inside = false;
            }
            _ => {}
        }
    }
    None
}

fn parse(file: &File) -> Parsed {
    let body = file.text.trim_start_matches('\u{feff}');
    let mut p = Parsed::default();
    markdown(body, &mut p, false);
    p.search = format!("{}\n{}", file.path, body).to_lowercase();
    p
}

// One event walk defines both the index and the sanitized preview. Loading a
// collection needs only the first. Replaying on demand avoids keeping a second
// rendered copy of every document. The ordinal excludes external destinations.
fn markdown(body: &str, p: &mut Parsed, render: bool) -> String {
    let mut ordinal = 0;
    let lines: Vec<_> = if render {
        Vec::new()
    } else {
        std::iter::once(0)
            .chain(body.match_indices('\n').map(|(i, _)| i + 1))
            .collect()
    };
    let mut code = false;
    let mut meta = false;
    let flags = Options::ENABLE_WIKILINKS
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TABLES
        | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS;
    let stream = Parser::new_ext(body, flags)
        .into_offset_iter()
        .filter_map(|(event, r)| {
            Some(match event {
                Event::Start(Tag::MetadataBlock(_)) => {
                    meta = true;
                    return None;
                }
                Event::End(TagEnd::MetadataBlock(_)) => {
                    meta = false;
                    return None;
                }
                Event::Text(t) if meta => {
                    if !render {
                        properties(&t, p);
                    }
                    return None;
                }
                Event::Start(
                    Tag::Link {
                        link_type,
                        dest_url,
                        ..
                    }
                    | Tag::Image {
                        link_type,
                        dest_url,
                        ..
                    },
                ) => {
                    let t = dest_url.trim();
                    if t.contains(':') || t.starts_with("//") || t.is_empty() {
                        Event::Html("<span class=\"external\">".into())
                    } else if render {
                        let index = ordinal;
                        ordinal += 1;
                        Event::Html(
                            format!("<span role=\"link\" tabindex=\"0\" data-link=\"{index}\">")
                                .into(),
                        )
                    } else {
                        let line = lines.partition_point(|&n| n <= r.start);
                        let quote = body[lines[line - 1]..]
                            .lines()
                            .next()
                            .unwrap_or("")
                            .trim()
                            .chars()
                            .take(500)
                            .collect();
                        let index = p.links.len();
                        if !matches!(link_type, LinkType::WikiLink { .. }) {
                            p.relative.insert(index);
                        }
                        p.links.push(Link {
                            target: t.to_string(),
                            line,
                            quote,
                            matches: vec![],
                        });
                        return None;
                    }
                }
                Event::End(TagEnd::Link | TagEnd::Image) => Event::Html("</span>".into()),
                // Only our fixed markup may enter the preview as raw HTML.
                Event::Html(t) | Event::InlineHtml(t) => Event::Text(t),
                e @ Event::Start(Tag::CodeBlock(_)) => {
                    code = true;
                    e
                }
                e @ Event::End(TagEnd::CodeBlock) => {
                    code = false;
                    e
                }
                Event::Text(t) if !code && !render => {
                    for word in t.split_whitespace() {
                        if let Some(tag) = word.strip_prefix('#') {
                            let tag = tag.trim_end_matches(|c: char| {
                                !c.is_alphanumeric() && c != '_' && c != '-'
                            });
                            if tag.chars().any(char::is_alphabetic)
                                && tag
                                    .chars()
                                    .all(|c| c.is_alphanumeric() || "-_/".contains(c))
                            {
                                p.tags.insert(tag.to_lowercase());
                            }
                        }
                    }
                    Event::Text(t)
                }
                other => other,
            })
        });
    let mut rendered = String::new();
    if render {
        html::push_html(&mut rendered, stream);
    } else {
        stream.for_each(drop);
    }
    rendered
}

fn normalize(path: &str) -> Option<String> {
    let mut parts = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            _ => parts.push(part),
        }
    }
    Some(parts.join("/"))
}
/// A link probes at most two keys. The engine owns ordering, URL decoding,
/// Unicode case and traversal rules, regardless of which index stores the keys.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Lookup<'a> {
    Source,
    Path(&'a str),
    Name(&'a str),
}

/// Return the first hit, including an ambiguous one. The callback can also
/// return Some(Err(...)) to propagate an index error instead of falling back.
pub fn lookup_link<T>(
    path: &str,
    target: &str,
    relative: bool,
    mut lookup: impl FnMut(Lookup<'_>) -> Option<T>,
) -> Option<T> {
    // Split before decoding so a literal %23 in a filename remains part of it.
    let key = decode(target.split('#').next().unwrap_or("").trim()).to_lowercase();
    if key.is_empty() {
        return lookup(Lookup::Source);
    }
    let base = folder(path).to_lowercase();
    let local = || normalize(&format!("{base}/{key}"));
    let root = || normalize(&key);
    let mut at = |key: Option<String>| key.and_then(|k| lookup(Lookup::Path(&k)));
    if key.starts_with('/') {
        return at(root());
    }
    if key.starts_with("./") || key.starts_with("../") {
        return at(local());
    }
    if key.contains('/') {
        return if relative {
            at(local()).or_else(|| at(root()))
        } else {
            at(root()).or_else(|| at(local()))
        };
    }
    at(local()).or_else(|| lookup(Lookup::Name(&key)))
}

/// Normalized path and name keys for each document. Exact filenames outrank
/// stems and aliases within the same namespace, never across namespaces.
pub fn link_keys<'a>(
    path: &'a str,
    aliases: &'a [String],
) -> impl Iterator<Item = (bool, String, bool)> + 'a {
    let filename = path.rsplit('/').next().unwrap_or(path);
    [
        (true, path, true),
        (true, stem(path), false),
        (false, filename, true),
        (false, stem(filename), false),
    ]
    .into_iter()
    .chain(aliases.iter().map(|s| (false, s.as_str(), false)))
    .map(|(qualified, key, exact)| (qualified, key.to_lowercase(), exact))
}

impl Vault {
    pub fn new(files: Vec<File>) -> Self {
        let parsed = files.iter().map(parse).collect();
        let mut vault = Self {
            files,
            parsed,
            ..Self::default()
        };
        vault.index();
        vault
    }
    fn index(&mut self) {
        self.paths.clear();
        self.names.clear();
        for i in 0..self.files.len() {
            self.register(i);
        }
        self.link_all();
    }
    fn register(&mut self, i: usize) {
        for (qualified, key, _) in link_keys(&self.files[i].path, &self.parsed[i].aliases) {
            let index = if qualified {
                &mut self.paths
            } else {
                &mut self.names
            };
            let ids = index.entry(key).or_default();
            if ids.last() != Some(&i) {
                ids.push(i);
            }
        }
    }
    fn link_all(&mut self) {
        self.incoming.resize_with(self.files.len(), Vec::new);
        for list in &mut self.incoming {
            list.clear();
        }
        for i in 0..self.files.len() {
            for j in 0..self.parsed[i].links.len() {
                let p = &self.parsed[i];
                let ids = self.resolve_link(i, &p.links[j].target, p.relative.contains(&j));
                if let [id] = ids.as_slice() {
                    if *id != i {
                        self.incoming[*id].push((i, j))
                    }
                }
                self.parsed[i].links[j].matches = ids;
            }
        }
    }
    // The full index is ordered by (source, link number). Preserve that
    // order exactly: it decides which equally short Trace path is chosen.
    fn patch_backlinks(&mut self, id: usize, next: &Parsed) {
        fn destination(link: &Link) -> Option<usize> {
            match link.matches.as_slice() {
                [dest] => Some(*dest),
                _ => None,
            }
        }
        let prev = &self.parsed[id];
        if prev
            .links
            .iter()
            .map(destination)
            .eq(next.links.iter().map(destination))
        {
            return;
        }
        // Group all changes per destination so a long note repeating one
        // link never shifts a high-degree neighbor list once per occurrence.
        let mut changed = HashMap::<usize, Vec<(usize, usize)>>::new();
        for dest in prev.links.iter().filter_map(destination) {
            if dest != id {
                changed.entry(dest).or_default();
            }
        }
        for (j, link) in next.links.iter().enumerate() {
            if let Some(dest) = destination(link).filter(|&d| d != id) {
                changed.entry(dest).or_default().push((id, j));
            }
        }
        for (dest, edges) in changed {
            let list = &mut self.incoming[dest];
            let lo = list.partition_point(|&(src, _)| src < id);
            let hi = list.partition_point(|&(src, _)| src <= id);
            list.splice(lo..hi, edges);
        }
    }
    // Adding a name can resolve missing links or make a previously unique
    // one ambiguous, even in other notes. Local, absolute and qualified paths
    // never fall back to names. A small delta plus one scan avoids building a
    // second permanent index of unresolved targets.
    fn change_aliases(&mut self, id: usize, next: &Parsed) -> bool {
        let filename = self.files[id].path.rsplit('/').next().unwrap_or("");
        let keys = |aliases: &[String]| {
            [filename, stem(filename)]
                .into_iter()
                .chain(aliases.iter().map(String::as_str))
                .map(str::to_lowercase)
                .collect::<BTreeSet<_>>()
        };
        let before = keys(&self.parsed[id].aliases);
        let after = keys(&next.aliases);
        let changed: BTreeSet<_> = before
            .symmetric_difference(&after)
            .map(String::as_str)
            .collect();
        if changed.is_empty() {
            return false;
        }
        for key in before.difference(&after) {
            if let Some(ids) = self.names.get_mut(key) {
                ids.retain(|&candidate| candidate != id);
                if ids.is_empty() {
                    self.names.remove(key);
                }
            }
        }
        for key in after.difference(&before) {
            let ids = self.names.entry(key.clone()).or_default();
            let slot = ids.partition_point(|&src| src < id);
            ids.insert(slot, id);
        }

        let mut rebuild_incoming = false;
        for src in 0..self.parsed.len() {
            if src == id {
                continue;
            }
            for j in 0..self.parsed[src].links.len() {
                let p = &self.parsed[src];
                let edge = &p.links[j];
                let raw = edge.target.split('#').next().unwrap_or("").trim();
                if raw.is_empty() || raw.contains('/') {
                    continue;
                }
                let key = if raw.contains('%') {
                    decode(raw).to_lowercase()
                } else {
                    raw.to_lowercase()
                };
                if !changed.contains(key.as_str()) {
                    continue;
                }
                let matches = self.resolve_link(src, &edge.target, p.relative.contains(&j));
                if matches != edge.matches {
                    self.parsed[src].links[j].matches = matches;
                    rebuild_incoming = true;
                }
            }
        }
        rebuild_incoming
    }
    // A single popular alias can change the whole graph. Reuse allocations
    // and walk in source order rather than splice a large list per changed edge.
    fn rebuild_incoming(&mut self) {
        for list in &mut self.incoming {
            list.clear();
        }
        for (src, note) in self.parsed.iter().enumerate() {
            for (j, link) in note.links.iter().enumerate() {
                if let [id] = link.matches.as_slice() {
                    if *id != src {
                        self.incoming[*id].push((src, j));
                    }
                }
            }
        }
    }
    pub fn put(&mut self, id: usize, file: File) -> Result<(), String> {
        if id > self.files.len() {
            return Err("Unknown document".into());
        }
        if id == self.files.len() {
            let key = file.path.to_lowercase();
            if self.paths.get(&key).is_some_and(|ids| {
                ids.iter()
                    .any(|&i| self.files[i].path.to_lowercase() == key)
            }) {
                return Err("This note already exists".into());
            }
            self.parsed.push(parse(&file));
            self.files.push(file);
            // All previous IDs remain in order. A newly visible path can
            // shadow a root, local or alias match, so revisit all links.
            self.register(id);
            self.link_all();
        } else {
            if self.parsed[id].asset_title.is_some() {
                return Err("Media and derived nodes are read-only".into());
            }
            if self.files[id].path != file.path {
                return Err("Note path changed".into());
            }
            if self.files[id].text == file.text {
                return Ok(());
            }
            let mut next = parse(&file);
            let rebuild = next.aliases != self.parsed[id].aliases && self.change_aliases(id, &next);
            // Re-resolve the edited source even if its targets look identical.
            // A wiki link and a Markdown destination can use different bases.
            for (j, link) in next.links.iter_mut().enumerate() {
                link.matches = self.resolve_link(id, &link.target, next.relative.contains(&j));
            }
            if !rebuild {
                self.patch_backlinks(id, &next);
            }
            self.parsed[id] = next;
            self.files[id] = file;
            if rebuild {
                self.rebuild_incoming();
            }
        }
        Ok(())
    }
    // A real file or derived node takes precedence over a matching note stem
    // or alias. Explicit .md links can always address the note in that case.
    fn candidates(&self, key: &str, qualified: bool) -> Option<Vec<usize>> {
        let index = if qualified { &self.paths } else { &self.names };
        let ids = index.get(key)?;
        if ids.len() < 2 {
            return Some(ids.clone());
        }
        let exact: Vec<_> = ids
            .iter()
            .copied()
            .filter(|&id| {
                let path = &self.files[id].path;
                let label = if qualified {
                    path
                } else {
                    path.rsplit('/').next().unwrap_or(path)
                };
                label.to_lowercase() == key
            })
            .collect();
        Some(if exact.is_empty() { ids.clone() } else { exact })
    }
    pub fn resolve(&self, src: usize, target: &str) -> Vec<usize> {
        self.resolve_link(src, target, false)
    }
    fn resolve_link(&self, src: usize, target: &str, relative: bool) -> Vec<usize> {
        let Some(file) = self.files.get(src) else {
            return vec![];
        };
        lookup_link(&file.path, target, relative, |key| match key {
            Lookup::Source => Some(vec![src]),
            Lookup::Path(s) => self.candidates(s, true),
            Lookup::Name(s) => self.candidates(s, false),
        })
        .unwrap_or_default()
    }
    pub fn search(&self, query: &str) -> Vec<usize> {
        let lower = query.to_lowercase();
        // Tags and paths are short. Filter on them before examining body text.
        let search::SearchTerms {
            tags,
            paths,
            words: terms,
            rank,
        } = search::SearchTerms::parse(&lower);
        // Stable two-way partition. Sorting used to allocate a lowercased
        // path on each comparison, even when every hit had the same rank.
        let mut hits = Vec::new();
        let mut others = Vec::new();
        for (i, p) in self.parsed.iter().enumerate() {
            if !tags.iter().all(|t| p.tags.iter().any(|x| x.starts_with(t))) {
                continue;
            }
            if !paths.is_empty() {
                let path = p.search.lines().next().unwrap_or("");
                if !paths.iter().all(|t| path.contains(t)) {
                    continue;
                }
            }
            if !terms.iter().all(|t| p.search.contains(t)) {
                continue;
            }
            // Search text starts with the lowercase path. Unicode case
            // conversion can change length, so only slice on ASCII paths.
            let path = &self.files[i].path;
            let in_path = if rank.is_empty() {
                true
            } else if path.is_ascii() {
                p.search.get(..path.len()).is_some_and(|s| s.contains(rank))
            } else {
                path.to_lowercase().contains(rank)
            };
            if in_path {
                hits.push(i);
            } else {
                others.push(i);
            }
        }
        hits.extend(others);
        hits
    }
    pub fn trace(&self, start: usize, end: usize) -> Option<Vec<Hop>> {
        self.trace_excluding(start, end, None)
    }
    /// Exclude one intermediate item from this traversal only. Its links,
    /// backlinks and source records remain unchanged in the vault.
    pub fn trace_excluding(
        &self,
        start: usize,
        end: usize,
        avoid: Option<usize>,
    ) -> Option<Vec<Hop>> {
        if start >= self.files.len() || end >= self.files.len() {
            return None;
        }
        let mut seen = vec![false; self.files.len()];
        if let Some(id) = avoid {
            if id == start || id == end {
                return None;
            }
            *seen.get_mut(id)? = true;
        }
        // Prove isolation without walking the source component. A missing
        // backlink or an unresolved wikilink alone is not a traversable edge.
        if start != end
            && self.incoming[end].is_empty()
            && !self.parsed[end].links.iter().any(|l| l.matches.len() == 1)
        {
            return None;
        }
        seen[start] = true;
        let mut prev = vec![None; seen.len()];
        let mut q = VecDeque::from([start]);
        while let Some(i) = q.pop_front() {
            if i == end {
                break;
            }
            let outgoing = self.parsed[i]
                .links
                .iter()
                .enumerate()
                .filter_map(|(j, l)| match l.matches.as_slice() {
                    [k] => Some((*k, i, j)),
                    _ => None,
                });
            for (k, s, j) in outgoing {
                if !seen[k] {
                    prev[k] = Some((i, s, j));
                    seen[k] = true;
                    q.push_back(k);
                }
            }
            if seen[end] {
                break;
            }
            // The first terminal edge from the current BFS node wins. For a
            // large hub, probe the destination's first few outgoing links
            // before queueing thousands of siblings. A miss still walks all.
            if self.incoming[i].len() >= 64 {
                if let Some(j) = self.parsed[end]
                    .links
                    .iter()
                    .take(64)
                    .position(|l| l.matches.as_slice() == [i])
                {
                    prev[end] = Some((i, end, j));
                    break;
                }
            }
            for &(k, j) in &self.incoming[i] {
                if !seen[k] {
                    prev[k] = Some((i, k, j));
                    seen[k] = true;
                    q.push_back(k);
                }
            }
            if seen[end] {
                break;
            }
        }
        let mut hops = vec![];
        let mut to = end;
        while to != start {
            let (from, source, j) = prev[to]?;
            let link = &self.parsed[source].links[j];
            hops.push(Hop {
                from,
                to,
                source,
                line: link.line,
                quote: link.quote.clone(),
            });
            to = from;
        }
        hops.reverse();
        Some(hops)
    }
    pub fn links(&self, id: usize) -> &[Link] {
        &self.parsed[id].links
    }
    /// True for an ordinary Markdown destination, false for a wiki link
    /// or generated credit. Relative lookup can change an otherwise identical link.
    pub fn relative_link(&self, id: usize, ordinal: usize) -> bool {
        self.parsed[id].relative.contains(&ordinal)
    }
    /// Aliases from this item's parsed front matter. Like links(), requires a valid item ID.
    pub fn aliases(&self, id: usize) -> &[String] {
        &self.parsed[id].aliases
    }
    /// Parsed tags, in the same order as inspect(), without rendering or copying its payload.
    pub fn tags(&self, id: usize) -> &BTreeSet<String> {
        &self.parsed[id].tags
    }
    fn render(&self, id: usize) -> String {
        let body = self.files[id].text.trim_start_matches('\u{feff}');
        markdown(body, &mut Parsed::default(), true)
    }
    pub fn preview(&self, id: usize) -> &str {
        self.parsed[id].html.get_or_init(|| self.render(id))
    }
    pub fn inspect(&self, id: usize) -> serde_json::Value {
        let p = &self.parsed[id];
        let backlinks: Vec<_> = self.incoming[id]
            .iter()
            .map(|&(i, j)| {
                let l = &self.parsed[i].links[j];
                serde_json::json!({"id":i,"line":l.line,"quote":l.quote})
            })
            .collect();
        serde_json::json!({"html":self.preview(id),"links":p.links,"tags":p.tags,"back":backlinks,"words":self.files[id].text.split_whitespace().count()})
    }
}
