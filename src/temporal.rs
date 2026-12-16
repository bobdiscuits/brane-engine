// SPDX-License-Identifier: MPL-2.0
//! Dated evidence is opt-in. Never infer identity, validity or arrival from prose.
use super::{stem, Link, Vault};
use serde_json::{json, Value};
use std::collections::BTreeMap;

struct Record<'a> {
    target: usize,
    source: usize,
    link: &'a Link,
    first: u32,
    last: u32,
    known: u32,
    corrects: Option<u32>,
}

fn day(s: &str) -> Option<u32> {
    if !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok().filter(|&n| n > 0)
}

impl Vault {
    fn dated_record<'a>(&self, source: usize, link: &'a Link, kind: &str) -> Option<Record<'a>> {
        // Reject ambiguous, shortened, aliased, truncated and multi-link statements.
        let [target] = link.matches.as_slice() else {
            return None;
        };
        if *target == source
            || stem(&self.files[*target].path) != link.target
            || link.quote.chars().count() >= 500
        {
            return None;
        }
        let prefix = link.quote.strip_suffix(&format!(" [[{}]]", link.target))?;
        let mut fields = BTreeMap::new();
        let mut words = prefix.split_ascii_whitespace();
        if words.next()? != kind {
            return None;
        }
        for pair in words {
            let (k, v) = pair.split_once('=')?;
            if fields.insert(k, day(v)?).is_some() {
                return None;
            }
        }
        let known = fields.remove("known")?;
        let (first, last, corrects) = if kind == "@incident" {
            let d = fields.remove("day")?;
            if known < d {
                return None;
            }
            (d, d, None)
        } else {
            (
                fields.remove("from")?,
                fields.remove("through")?,
                fields.remove("corrects"),
            )
        };
        if first > last || !fields.is_empty() || corrects.is_some_and(|d| d >= known) {
            return None;
        }
        Some(Record {
            target: *target,
            source,
            link,
            first,
            last,
            known,
            corrects,
        })
    }

    fn citation(&self, r: &Record<'_>) -> Value {
        json!({"source":r.source,"path":self.files[r.source].path,"line":r.link.line,"quote":r.link.quote,
            "target":self.files[r.target].path,"from":r.first,"through":r.last,"known":r.known,"corrects":r.corrects})
    }

    fn dated_side(
        &self,
        id: usize,
        cutoff: u32,
        avoid: Option<usize>,
        left: &mut usize,
    ) -> (Value, Option<usize>) {
        let mut out = json!({"report":self.files[id].path,"status":"unknown"});
        let mut skipped = 0;
        let mut after = 0;
        let mut outside = 0;
        let mut replaced = 0;
        let mut malformed = false;
        let mut subject = id;
        let mut event = 0;
        for marker in ["@incident", "@fact"] {
            let mut eligible = vec![];
            for link in self.links(subject) {
                if *left == 0 {
                    out["status"] = json!("incomplete");
                    return (out, None);
                }
                *left -= 1;
                if link.quote.split_ascii_whitespace().next() != Some(marker) {
                    skipped += 1;
                    continue;
                }
                let Some(r) = self.dated_record(subject, link, marker) else {
                    malformed = true;
                    continue;
                };
                if r.known > cutoff {
                    after += 1;
                    continue;
                }
                if event != 0 && !(r.first..=r.last).contains(&event) {
                    outside += 1;
                    continue;
                }
                eligible.push(r);
            }
            out["ordinary"] = json!(skipped);
            out["later"] = json!(after);
            out["outside"] = json!(outside);
            if malformed {
                out["reason"] = json!("Invalid dates or unresolved evidence link");
                return (out, None);
            }
            // A correction explicitly names an earlier arrival on the same asset
            // and interval. Never use insertion order to break ties.
            let mut arrivals = BTreeMap::new();
            for r in &eligible {
                *arrivals.entry((r.first, r.last, r.known)).or_insert(0usize) += 1;
            }
            let mut superseded = std::collections::BTreeSet::new();
            for r in &eligible {
                if let Some(old) = r.corrects {
                    let key = (r.first, r.last, old);
                    if arrivals.get(&key) != Some(&1) {
                        out["reason"] = json!("Correction needs one matching earlier observation");
                        return (out, None);
                    }
                    superseded.insert(key);
                }
            }
            eligible.retain(|r| !superseded.contains(&(r.first, r.last, r.known)));
            replaced += superseded.len();
            out["superseded"] = json!(replaced);
            let Some(r) = eligible.first() else {
                out["reason"] = json!(if event == 0 {
                    "No dated incident visible"
                } else {
                    "No observation covers this incident"
                });
                return (out, None);
            };
            if (event == 0 && eligible.len() != 1) || eligible.iter().any(|s| s.target != r.target)
            {
                out["status"] = json!("conflict");
                out["conflicts"] = json!(eligible
                    .iter()
                    .take(8)
                    .map(|r| self.citation(r))
                    .collect::<Vec<_>>());
                out["count"] = json!(eligible.len());
                return (out, None);
            }
            let r = eligible
                .iter()
                .min_by_key(|s| (s.known, s.link.line))
                .unwrap();
            if avoid == Some(r.target) {
                out["status"] = json!("excluded");
                return (out, None);
            }
            if event == 0 {
                event = r.first;
                out["incident"] = self.citation(r);
                subject = r.target;
            } else {
                out["observation"] = self.citation(r);
                out["status"] = json!("observed");
                return (out, Some(r.target));
            }
        }
        (out, None)
    }

    /// Compare the subjects named by two reports at their respective incident days.
    /// The supplied Vault defines the available revision. The cutoff filters its assertions.
    pub fn dated_trace(
        &self,
        start: usize,
        end: usize,
        known: u32,
        avoid: Option<usize>,
        budget: usize,
    ) -> Value {
        let valid = |id| id < self.files.len();
        if known == 0
            || !valid(start)
            || !valid(end)
            || start == end
            || avoid.is_some_and(|i| !valid(i) || i == start || i == end)
        {
            return json!({"status":"invalid"});
        }
        let mut left = budget;
        let (a, x) = self.dated_side(start, known, avoid, &mut left);
        let (b, y) = self.dated_side(end, known, avoid, &mut left);
        let status = ["incomplete", "conflict", "unknown", "excluded"]
            .into_iter()
            .find(|s| a["status"] == *s || b["status"] == *s)
            .unwrap_or(if x.is_some() && x == y {
                "connected"
            } else {
                "different"
            });
        json!({"status":status,"cutoff":known,"sides":[a,b],"examined":budget-left})
    }
}
