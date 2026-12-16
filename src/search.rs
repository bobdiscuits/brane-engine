//! Shared, zero-copy search tokenization for the in-memory and SQLite indexes.
//! The caller lowercases once. Punctuation has no meaning inside a valid phrase.
#[derive(Debug, PartialEq)]
pub struct SearchTerms<'a> {
    pub tags: Vec<&'a str>,
    pub paths: Vec<&'a str>,
    pub words: Vec<&'a str>,
    pub rank: &'a str,
}

impl<'a> SearchTerms<'a> {
    pub fn parse(lower: &'a str) -> Self {
        let mut out = Self {
            tags: vec![],
            paths: vec![],
            words: vec![],
            rank: lower,
        };
        if !lower.contains('"') {
            for t in lower.split_whitespace() {
                out.plain(t);
            }
            return out;
        }
        let initial = lower.trim();
        let mut rest = initial;
        while !rest.is_empty() {
            let path = rest.strip_prefix("path:");
            if let Some((literal, tail)) = phrase(path.unwrap_or(rest)) {
                if path.is_some() {
                    out.paths.push(literal);
                } else {
                    if rest.len() == initial.len() && tail.is_empty() {
                        out.rank = literal;
                    }
                    out.words.push(literal);
                }
                rest = tail.trim_start();
            } else {
                // Mixed / incomplete quotes retain the existing token rule.
                let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
                out.plain(&rest[..end]);
                rest = rest[end..].trim_start();
            }
        }
        out
    }

    fn plain(&mut self, t: &'a str) {
        if let Some(tag) = t.strip_prefix('#') {
            self.tags.push(tag);
        } else if let Some(path) = t.strip_prefix("path:") {
            self.paths.push(path);
        } else {
            self.words.push(t);
        }
    }
}

fn phrase(t: &str) -> Option<(&str, &str)> {
    let (body, after) = t.strip_prefix('"')?.split_once('"')?;
    // Never match the newline separating the path and body in the folded index.
    if body.trim().is_empty()
        || body.contains(['\r', '\n'])
        || !(after.is_empty() || after.starts_with(char::is_whitespace))
    {
        return None;
    }
    Some((body, after))
}

#[cfg(test)]
mod tests {
    use super::SearchTerms;

    #[test]
    fn preserves_filter_scope_and_internal_spaces() {
        let s = SearchTerms::parse(r##"path:"case notes" "a  b" "#literal" "path:lane" #real x"##);
        assert_eq!(s.words, ["a  b", "#literal", "path:lane", "x"]);
        assert_eq!(s.paths, ["case notes"]);
        assert_eq!(s.tags, ["real"]);
        assert_eq!(SearchTerms::parse(" \"naïve 東京\" ").rank, "naïve 東京");
    }

    #[test]
    fn failed_phrases_keep_literal_quotes() {
        for text in [
            r#"""#,
            r#""""#,
            r#""a"x"#,
            r#"a"b""#,
            r#""xyz abc"#,
            "\"a\nb\"",
            "\"   \"",
        ] {
            let got = SearchTerms::parse(text);
            assert_eq!(got.words, text.split_whitespace().collect::<Vec<_>>());
            assert_eq!(got.rank, text);
        }
    }
}
