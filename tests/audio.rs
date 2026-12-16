use brane::audio::metadata;
use serde_json::json;

// Synthetic metadata and empty MPEG frames, so tests need no music or external tools.
fn synchsafe(n: usize) -> [u8; 4] {
    [21, 14, 7, 0].map(|shift| ((n >> shift) & 127) as u8)
}
fn mp3(version: u8, title: &str) -> Vec<u8> {
    let mut tags = vec![];
    for (key, value) in [
        ("TIT2", title),
        ("TPE1", "Mara"),
        ("TPE2", "Quay"),
        ("TALB", "Sea glass"),
        ("TRCK", "4/17"),
        ("TCON", "Ambient"),
        (if version == 3 { "TYER" } else { "TDRC" }, "2026"),
    ] {
        let mut payload = vec![];
        if version == 3 {
            payload.extend([1, 0xff, 0xfe]);
            payload.extend(value.encode_utf16().flat_map(u16::to_le_bytes))
        } else {
            payload.push(3);
            payload.extend(value.as_bytes())
        }
        tags.extend(key.as_bytes());
        tags.extend(if version == 3 {
            (payload.len() as u32).to_be_bytes()
        } else {
            synchsafe(payload.len())
        });
        tags.extend([0, 0]);
        tags.extend(payload)
    }
    let mut bytes = b"ID3".to_vec();
    bytes.extend([version, 0, 0]);
    bytes.extend(synchsafe(tags.len()));
    bytes.extend(tags);
    for _ in 0..4 {
        bytes.extend([0xff, 0xfb, 0x90, 0]);
        bytes.extend([0; 413]);
    }
    bytes
}
#[test]
fn id3_versions_decode_text_and_normalize_track() {
    for version in [3, 4] {
        let song = metadata(&mp3(version, "Écume"));
        assert_eq!(
            song,
            json!({
                "title": "Écume", "artist": "Mara", "album_artist": "Quay",
                "album": "Sea glass", "track": "4", "genre": "Ambient", "year": "2026"
            })
        );
    }
}
#[test]
fn absent_and_malformed_tags_have_a_stable_shape() {
    let empty = json!({
        "title": "", "artist": "", "album_artist": "", "album": "",
        "track": "", "genre": "", "year": ""
    });
    for bytes in [
        &b""[..],
        b"not a music file",
        b"ID3\x04\0\0\x7f\x7f\x7f\x7f",
        b"RIFF\xff\xff\xff\xffWAVE",
        b"fLaC\0\0\0\0\0\0\0\0",
        b"OggS\x00\x01\x01\x01\x01\x01",
    ] {
        assert_eq!(metadata(bytes), empty);
    }
}
#[test]
fn limit_embedded_fields_without_splitting_unicode() {
    let bytes = mp3(4, &format!("one\ntwo {}", "☀".repeat(300)));
    let song = metadata(&bytes);
    let title = song["title"].as_str().unwrap();
    assert_eq!(title.chars().count(), 256);
    assert!(title.starts_with("one two ☀"));
}

#[test]
fn riff_info_with_fractional_track() {
    let mut body = b"WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x80\x3e\0\0\x02\0\x10\0".to_vec();
    body.extend(b"LIST\x1e\0\0\0INFOINAM\x04\0\0\0Sky\0IPRT\x05\0\0\x002/12\0\0");
    body.extend(b"data\x02\0\0\0\0\0");
    let mut riff = b"RIFF".to_vec();
    riff.extend((body.len() as u32).to_le_bytes());
    riff.extend(body);
    let fields = metadata(&riff);
    assert_eq!(fields["title"], "Sky");
    assert_eq!(fields["track"], "2");
}
