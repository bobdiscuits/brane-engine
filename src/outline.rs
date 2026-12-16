//! Assemble an editable, source-linked production outline without inventing narration.
use super::*;
use std::fmt::Write;

// Never let filenames or embedded tag text inject wiki links, HTML, or whole
// lines into a generated Markdown document. Genuine note excerpts retain syntax.
fn literal(text: &str) -> String {
    let mut result = String::new();
    for c in text.chars() {
        match c {
            '<' => result.push_str("&lt;"),
            '>' => result.push_str("&gt;"),
            '&' => result.push_str("&amp;"),
            _ if c.is_control() => result.push(' '),
            c => {
                if "\\[]`*_|".contains(c) {
                    result.push('\\')
                }
                result.push(c);
            }
        }
    }
    result
}

fn destination(path: &str) -> String {
    let mut result = String::new();
    for c in path.chars() {
        if "%#[]|:\\<>&".contains(c) || c.is_control() {
            for b in c.encode_utf8(&mut [0; 4]).bytes() {
                write!(result, "%{b:02X}").unwrap();
            }
        } else {
            result.push(c)
        }
    }
    result
}

impl Vault {
    /// CLI lookup accepts a path, unambiguous basename or unique media title.
    /// Metadata titles never create implicit edges from Markdown.
    pub fn lookup(&self, query: &str) -> Option<usize> {
        let key = query.trim().to_lowercase();
        if key.is_empty() {
            return None;
        }
        let hits = self
            .candidates(key.trim_start_matches('/'), key.contains('/'))
            .unwrap_or_else(|| {
                self.parsed
                    .iter()
                    .enumerate()
                    .filter_map(|(id, p)| {
                        p.asset_title
                            .as_ref()
                            .filter(|s| s.to_lowercase() == key)
                            .map(|_| id)
                    })
                    .collect()
            });
        match hits.as_slice() {
            [id] => Some(*id),
            _ => None,
        }
    }
    fn destination_for(&self, id: usize) -> String {
        let path = &self.files[id].path;
        let short = stem(path);
        if self
            .candidates(&short.to_lowercase(), short.contains('/'))
            .as_deref()
            == Some(&[id][..])
        {
            return destination(short);
        }
        let mut target = destination(path);
        if !target.contains('/') {
            target.insert(0, '/')
        }
        target
    }
    pub fn outline(&self, start: usize, end: usize) -> Option<String> {
        self.outline_excluding(start, end, None)
    }
    pub fn outline_excluding(
        &self,
        start: usize,
        end: usize,
        avoid: Option<usize>,
    ) -> Option<String> {
        let hops = self.trace_excluding(start, end, avoid)?;
        if hops.is_empty() {
            return None;
        }
        let title = |id: usize| {
            literal(
                self.parsed[id]
                    .asset_title
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| name(&self.files[id].path)),
            )
        };
        let note = |id: usize| self.destination_for(id);
        let mut md=format!("# {} → {}\n\n## Opening question\n\nWhat connects [[{}]] to [[{}]]?\n\n- First shot — \n- Voice-over — \n\n",title(start),title(end),note(start),note(end));
        if let Some(id) = avoid {
            writeln!(
                md,
                "Route excludes {}. No vault links changed.\n",
                literal(&self.files[id].path)
            )
            .unwrap();
        }
        for (n, h) in hops.iter().enumerate() {
            let src = literal(&self.files[h.source].path);
            let (location, quote) = if h.line == 0 {
                ("embedded metadata".to_string(), literal(&h.quote))
            } else {
                (format!("line {}", h.line), h.quote.clone())
            };
            let direction = if h.source == h.from {
                "forward link"
            } else {
                "backlink"
            };
            writeln!(md,"## Beat {} · {} → {}\n\n> {}\n\nSource — {} · {} ({direction})\n\n- [ ] Verify the source in context\n- On screen — \n- What the source says — \n- My interpretation — \n",n+1,title(h.from),title(h.to),quote,src,location).unwrap();
        }
        md.push_str("## Closing\n\n- What could disprove this reading?\n- What is still unexplained?\n- Last shot — \n");
        Some(md)
    }
}
