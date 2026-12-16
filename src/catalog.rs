//! Media metadata stays separate from Markdown. A tag is never executable markup.
//! Tracks keep their real filenames. Artists and albums are derived, read-only nodes.
use super::*;
use serde_json::Value;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Asset {
    pub path: String,
    pub kind: String,
    #[serde(default)]
    pub meta: Value,
}
impl Asset {
    fn field(&self, k: &str) -> &str {
        self.meta
            .get(k)
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
    }
    fn derived(kind: &str, title: &str, artist: &str, by_folder: bool) -> Self {
        let safe = |s: &str| {
            s.chars()
                .map(|c| {
                    if c.is_control() || "/#:[]|%~—<>&\\".contains(c) {
                        format!("~{:x}~", c as u32)
                    } else {
                        c.to_string()
                    }
                })
                .collect::<String>()
        };
        let path = if kind == "album" {
            // The fallback folder and a named artist can share the same text.
            // Escaping literal tildes and em dashes makes both separators unique.
            let scope = if by_folder { "~dir~" } else { "" };
            format!("@Albums/{} — {scope}{}.album", safe(title), safe(artist))
        } else {
            format!("@Artists/{}.artist", safe(title))
        };
        Self {
            path,
            kind: kind.into(),
            meta: serde_json::json!({"title":title,"artist":artist}),
        }
    }
}
impl Vault {
    pub fn collection(mut files: Vec<File>, mut assets: Vec<Asset>) -> (Self, Vec<Asset>) {
        let mut known = HashMap::<String, String>::new();
        let mut parsed: Vec<_> = files.iter().map(parse).collect();
        let mut extra = vec![];
        for a in &assets {
            let mut p = Parsed::default();
            if a.kind == "track" {
                let artist = a.field("artist");
                let credit = if a.field("album_artist").is_empty() {
                    artist
                } else {
                    a.field("album_artist")
                };
                let album = a.field("album");
                if !album.is_empty() {
                    // Keep untitled artist credits local to the containing directory.
                    let by = if credit.is_empty() {
                        folder(&a.path)
                    } else {
                        credit
                    };
                    let mut record = Asset::derived("album", album, by, credit.is_empty());
                    if credit.is_empty() {
                        record.meta["artist"] = Value::Null
                    }
                    let target = known.entry(record.path.to_lowercase()).or_insert_with(|| {
                        let path = record.path.clone();
                        extra.push(record);
                        path
                    });
                    p.links.push(Link {
                        target: target.clone(),
                        quote: format!("Album · {album}"),
                        line: 0,
                        matches: vec![],
                    });
                }
                for (label, person) in [("Artist", artist), ("Album artist", credit)] {
                    if person.is_empty()
                        || (label == "Album artist"
                            && person.to_lowercase() == artist.to_lowercase())
                    {
                        continue;
                    }
                    let person_node = Asset::derived("artist", person, "", false);
                    let target =
                        known
                            .entry(person_node.path.to_lowercase())
                            .or_insert_with(|| {
                                let path = person_node.path.clone();
                                extra.push(person_node);
                                path
                            });
                    p.links.push(Link {
                        target: target.clone(),
                        quote: format!("{label} · {person}"),
                        line: 0,
                        matches: vec![],
                    });
                }
            }
            parsed.push(p);
        }
        assets.extend(extra);
        parsed.resize_with(files.len() + assets.len(), Parsed::default);
        for a in &assets {
            let p = &mut parsed[files.len()];
            p.tags.insert(a.kind.clone());
            p.asset_title = Some(a.field("title").to_owned());
            // Index values, not JSON field names like "artist" on every track.
            let fields = a
                .meta
                .as_object()
                .into_iter()
                .flat_map(|obj| obj.values())
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(" ");
            p.search = format!("{}\n{} {}", a.path, a.kind, fields).to_lowercase();
            files.push(File {
                path: a.path.clone(),
                text: String::new(),
            });
        }
        let mut v = Self {
            files,
            parsed,
            ..Self::default()
        };
        v.index();
        (v, assets)
    }
}
