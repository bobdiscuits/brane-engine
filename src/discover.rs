//! Suggestions are a read-only view. No inferred relationship goes into the
//! vault's link index, so Trace and backlinks remain grounded in actual sources.
use super::{name, Vault};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};

fn neighbors(v: &Vault, id: usize) -> impl Iterator<Item = usize> + '_ {
    let forward = v
        .links(id)
        .iter()
        .filter_map(|link| match &link.matches[..] {
            [dest] => Some(*dest),
            _ => None,
        });
    forward.chain(v.incoming[id].iter().map(|&(src, _)| src))
}

fn normalize(s: &str, out: &mut String) {
    for c in s.chars() {
        if c.is_alphanumeric() {
            out.extend(c.to_lowercase())
        } else if !out.ends_with(' ') {
            out.push(' ');
        }
    }
    if !out.ends_with(' ') {
        out.push(' ');
    }
}

// Work only on the application's own escaped Markdown preview. This already
// omits frontmatter. Skip code and link labels, including unresolved links.
// Surround tokens with spaces so e.g. "Mars" does not match "marsh".
fn prose(preview: &str, budget: usize) -> String {
    let mut len = preview.len().min(budget);
    while !preview.is_char_boundary(len) {
        len -= 1
    }
    let mut out = String::from(" ");
    let mut skip = 0usize;
    for part in preview[..len].split('<') {
        let (markup, body) = part.split_once('>').unwrap_or(("", part));
        let tag = markup.split_whitespace().next().unwrap_or("");
        match tag {
            "span" | "code" | "h1" => skip += 1,
            "/span" | "/code" | "/h1" => skip = skip.saturating_sub(1),
            _ => {}
        }
        if skip == 0 {
            for (i, word) in body.split('&').enumerate() {
                let text = if i == 0 {
                    word
                } else {
                    word.split_once(';').map_or("", |(_, s)| s)
                };
                normalize(text, &mut out)
            }
        }
    }
    out
}

fn informative(word: &str) -> bool {
    word.len() <= 72
        && word.chars().count() >= 4
        && word.chars().all(char::is_alphabetic)
        && !matches!(
            word,
            "about"
                | "after"
                | "also"
                | "before"
                | "been"
                | "both"
                | "could"
                | "down"
                | "each"
                | "even"
                | "first"
                | "from"
                | "have"
                | "into"
                | "just"
                | "like"
                | "more"
                | "note"
                | "notes"
                | "only"
                | "other"
                | "over"
                | "same"
                | "should"
                | "some"
                | "someone"
                | "than"
                | "that"
                | "their"
                | "them"
                | "then"
                | "there"
                | "these"
                | "they"
                | "this"
                | "through"
                | "time"
                | "under"
                | "until"
                | "very"
                | "were"
                | "what"
                | "when"
                | "where"
                | "which"
                | "while"
                | "will"
                | "with"
                | "would"
                | "your"
        )
}
fn phrase(title: &str) -> Option<String> {
    let mut key = String::from(" ");
    normalize(title, &mut key);
    let t = key.trim();
    (!t.is_empty()
        && t.len() <= 160
        && (t.contains(' ')
            || informative(t)
            || (t.len() == 3 && title.starts_with(char::is_uppercase))
            || t.chars().any(|c| !c.is_ascii() && c.is_alphabetic())))
    .then_some(key)
}
fn short(text: &str) -> String {
    let mut chars = text.chars().map(|c| if c.is_control() { ' ' } else { c });
    let mut out = chars.by_ref().take(42).collect::<String>();
    if chars.next().is_some() {
        out.push('…')
    }
    out
}

#[derive(Default)]
struct Evidence {
    id: usize,
    score: f64,
    reasons: Vec<String>,
    terms: Vec<usize>,
}

/// Rank up to five other notes. Title mentions, explicit tags and mutual
/// neighbors outrank text similarity. Term frequencies count distinct notes.
/// Only a bounded prefix is sampled, with a shared budget for large vaults.
pub fn related(v: &Vault, id: usize) -> Value {
    if v.parsed.get(id).is_none_or(|p| p.asset_title.is_some()) {
        return json!([]);
    }
    let count = v.parsed.iter().filter(|p| p.asset_title.is_none()).count();
    let budget = (4 * 1024 * 1024 / count).clamp(256, 16384);
    let source = prose(v.preview(id), 16384);
    let title = name(&v.files[id].path);
    let key = phrase(title);
    let direct: BTreeSet<_> = neighbors(v, id).collect();
    let mut terms = Vec::new();
    let mut index = HashMap::new();
    for word in source
        .split_whitespace()
        .filter(|s| informative(s) && !v.parsed[id].tags.contains(*s))
    {
        if !index.contains_key(word) {
            index.insert(word, terms.len());
            terms.push(word);
            if terms.len() == 160 {
                break;
            }
        }
    }
    let mut frequency = vec![1usize; terms.len()];
    let mut last = vec![None; terms.len()];
    let mut candidates = Vec::new();
    for (other, p) in v.parsed.iter().enumerate() {
        if other == id || p.asset_title.is_some() {
            continue;
        }
        // A collection-wide suggestion scan must not populate the permanent
        // preview cache for every unread document.
        let text = match p.html.get() {
            Some(html) => prose(html, budget),
            None => prose(&v.render(other), budget),
        };
        let mut hit = Evidence {
            id: other,
            ..Evidence::default()
        };
        for word in text.split_whitespace() {
            if let Some(&k) = index.get(word) {
                if last[k] != Some(other) {
                    last[k] = Some(other);
                    frequency[k] += 1;
                    hit.terms.push(k);
                }
            }
        }
        if direct.contains(&other) {
            continue;
        }
        let label = name(&v.files[other].path);
        if phrase(label).is_some_and(|s| source.contains(&s)) {
            hit.score += 12.;
            hit.reasons
                .push(format!("This note mentions “{}”", short(label)));
        } else if key.as_ref().is_some_and(|s| text.contains(s)) {
            hit.score += 12.;
            hit.reasons.push(format!("Mentions “{}”", short(title)));
        }
        if let Some(tag) = p.tags.intersection(&v.parsed[id].tags).next() {
            hit.score += 8.;
            hit.reasons.push(format!("Shared tag #{}", short(tag)));
        }
        let shared: BTreeSet<_> = neighbors(v, other).filter(|n| direct.contains(n)).collect();
        if let Some(&first) = shared.first() {
            hit.score += 4. + shared.len().min(4) as f64;
            let label = v.parsed[first]
                .asset_title
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| name(&v.files[first].path));
            let extra = if shared.len() > 1 {
                format!(" +{}", shared.len() - 1)
            } else {
                String::new()
            };
            hit.reasons
                .push(format!("Both connect to {}{extra}", short(label)));
        }
        if hit.score > 0. || !hit.terms.is_empty() {
            candidates.push(hit)
        }
    }
    for hit in &mut candidates {
        // Binary term frequency prevents repetitions in one long note from
        // dominating the list. Break equal IDF scores by vocabulary order.
        hit.terms.retain(|&i| frequency[i] <= (count / 3).max(2));
        hit.terms.sort_unstable_by_key(|&i| (frequency[i], i));
        if let Some(&i) = hit.terms.first() {
            let weight: f64 = hit
                .terms
                .iter()
                .take(3)
                .map(|&t| ((count + 1) as f64 / frequency[t] as f64).ln())
                .sum();
            hit.score += weight.min(4.);
            hit.reasons.push(format!("Both use “{}”", short(terms[i])));
        }
    }
    candidates.retain(|h| h.score > 0.);
    candidates.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| v.files[a.id].path.cmp(&v.files[b.id].path))
    });
    Value::Array(
        candidates
            .into_iter()
            .take(5)
            .map(|mut hit| {
                hit.reasons.truncate(2);
                json!({"id":hit.id, "reason":hit.reasons.join(" · ")})
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{catalog::Asset, File};
    fn file(path: &str, text: &str) -> File {
        File {
            path: path.into(),
            text: text.into(),
        }
    }
    #[test]
    fn mentions_and_tags_do_not_become_edges() {
        let mut v = Vault::new(vec![
            file("Entry.md", "I first saw ELI VOSS on the ferry."),
            file("Eli Voss.md", "Notes #crew"),
            file("List.md", "Other people #crew"),
        ]);
        let results = related(&v, 0);
        assert_eq!(results[0]["id"], 1);
        assert!(results[0]["reason"].as_str().unwrap().contains("Eli Voss"));
        assert!(related(&v, 1).to_string().contains("#crew"));
        assert!(v.trace(0, 1).is_none());
        v.put(0, file("Entry.md", "I saw [[Eli Voss]]")).unwrap();
        assert_eq!(related(&v, 0), json!([]));
        assert_eq!(related(&v, 1)[0]["id"], 2);
        assert_eq!(v.trace(0, 1).unwrap().len(), 1)
    }
    #[test]
    fn metadata_code_and_substrings_are_not_title_mentions() {
        let (v,_)=Vault::collection(vec![
            file("Mars.md",""),
            file("Log.md","---\nowner: Mars\n---\nThe marsh covers `Mars`. [Mars](https://example.org)\n\n~~~\nMars\n~~~"),
        ],vec![Asset{path:"Mars.mp3".into(),kind:"track".into(),meta:json!({"title":"Mars [[Log]]"})}]);
        for id in [0, 1, 2, 999] {
            assert_eq!(related(&v, id), json!([]))
        }
    }
    #[test]
    fn rare_terms_beat_repeated_background_words() {
        let v = Vault::new(vec![
            file("One.md", "signal bathymetry"),
            file("Two.md", "signal signal signal"),
            file("Three.md", "signal bathymetry"),
            file("Four.md", "signal"),
        ]);
        assert_eq!(
            related(&v, 0),
            json!([{"id":2,"reason":"Both use “bathymetry”"}])
        );
    }
    #[test]
    fn caps_results_and_breaks_ties_by_path() {
        let v = Vault::new(
            (0..12)
                .rev()
                .map(|i| file(&format!("Episode {i:02}.md"), "#broadcast"))
                .collect(),
        );
        let result = related(&v, 0);
        assert_eq!(result.as_array().unwrap().len(), 5);
        assert_eq!(result[0]["id"], 11);
        assert_eq!(result, related(&v, 0));
    }
    #[test]
    fn sample_recommends_north_pier_through_shared_neighbors() {
        let v = Vault::new(vec![
            file(
                "The ninth signal.md",
                include_str!("../demo/Research/The ninth signal.md"),
            ),
            file(
                "North pier.md",
                include_str!("../demo/Places/North pier.md"),
            ),
            file("Kestrel.md", include_str!("../demo/Places/Kestrel.md")),
            file("Mara Vale.md", include_str!("../demo/People/Mara Vale.md")),
        ]);
        let suggestions = related(&v, 0);
        assert_eq!(suggestions[0]["id"], 1);
        assert!(suggestions[0]["reason"]
            .as_str()
            .unwrap()
            .contains("Kestrel"));
        assert_eq!(v.trace(0, 1).unwrap().len(), 2)
    }
}
