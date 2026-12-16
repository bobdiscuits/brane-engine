//! Extract a small set of embedded music credits from a single in-memory file.
//! No decoding, network access, file writes or analysis of the sound itself.
use lofty::{
    config::ParseOptions,
    file::TaggedFileExt,
    probe::Probe,
    tag::{Accessor, ItemKey},
};
use serde_json::{json, Value};
use std::io::Cursor;

pub const MAX_AUDIO_BYTES: usize = 64 * 1024 * 1024;
const MAX_FIELD_CHARS: usize = 256;

fn field(value: Option<&str>) -> String {
    value
        .unwrap_or_default()
        .chars()
        .take(MAX_FIELD_CHARS)
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .trim()
        .to_owned()
}

/// Read a complete file, returning empty strings when a tag is unavailable.
/// Each field prefers the format's primary tag and falls back to other tags.
/// The caller must treat all strings as untrusted text when displaying them.
pub fn metadata(bytes: &[u8]) -> Value {
    let mut out = json!({
        "title": "", "artist": "", "album": "", "album_artist": "",
        "track": "", "year": "", "genre": ""
    });
    if bytes.len() < 10 || bytes.len() > MAX_AUDIO_BYTES {
        return out;
    }
    let options = ParseOptions::new()
        .read_cover_art(false)
        .read_properties(false);
    let Ok(probe) = Probe::new(Cursor::new(bytes))
        .options(options)
        .guess_file_type()
    else {
        return out;
    };
    let Ok(file) = probe.read() else {
        return out;
    };
    let primary = file.primary_tag();
    for tag in primary.into_iter().chain(
        file.tags()
            .iter()
            .filter(|t| primary.is_none_or(|p| t.tag_type() != p.tag_type())),
    ) {
        for (key, id) in [
            ("title", ItemKey::TrackTitle),
            ("artist", ItemKey::TrackArtist),
            ("album", ItemKey::AlbumTitle),
            ("album_artist", ItemKey::AlbumArtist),
            ("genre", ItemKey::Genre),
        ] {
            if out[key] == "" {
                out[key] = Value::String(field(tag.get_string(id)));
            }
        }
        if out["year"] == "" {
            if let Some(date) = tag.date() {
                out["year"] = Value::String(date.year.to_string());
            }
        }
        if out["track"] == "" {
            // RIFF INFO often writes IPRT as "2/12" instead of two fields.
            let number = tag.track().or_else(|| {
                let (n, _) = tag.get_string(ItemKey::TrackNumber)?.split_once('/')?;
                n.trim().parse().ok()
            });
            if let Some(n) = number {
                out["track"] = Value::String(n.to_string());
            }
        }
    }
    out
}
