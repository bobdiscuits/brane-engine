use brane::{catalog::Asset, File, Vault};
use serde_json::{json, Value};

fn note(path: &str, text: &str) -> File {
    File {
        path: path.into(),
        text: text.into(),
    }
}
fn track(path: &str, meta: Value) -> Asset {
    Asset {
        kind: "track".into(),
        path: path.into(),
        meta,
    }
}

#[test]
fn exact_paths_survive_shadowing_and_media_remain_read_only() {
    let (mut v, _) = Vault::collection(
        vec![
            note(
                "Start.md",
                "[[song.mp3#t=6.5|cue]] [[song.mp3.md]] [[@Artists/Eli.artist.md]]",
            ),
            note("song.mp3.md", ""),
            note("@Artists/Eli.artist.md", ""),
        ],
        vec![track("song.mp3", json!({"artist":"Eli"}))],
    );
    assert_eq!(v.links(0)[0].matches, [3]);
    assert_eq!(v.links(0)[1].matches, [1]);
    assert_eq!(v.links(0)[2].matches, [2]);
    assert_eq!(v.links(3)[0].matches, [4]);
    assert_eq!(v.lookup("song.mp3"), Some(3));
    assert_eq!(v.lookup("song.mp3.md"), Some(1));
    assert!(v.put(3, note("song.mp3", "fake")).is_err());
    assert!(v.put(4, note("@Artists/Eli.artist", "fake")).is_err());
    assert_eq!(v.links(3)[0].matches, [4]);
}

#[test]
fn names_that_look_like_generated_album_paths_stay_separate() {
    let (v, media) = Vault::collection(
        vec![],
        vec![
            track("a.ogg", json!({"artist":"C","album":"A — B"})),
            track("b.ogg", json!({"artist":"B — C","album":"A"})),
            track("C/unknown.ogg", json!({"album":"A — B"})),
        ],
    );
    assert_eq!(media.iter().filter(|a| a.kind == "album").count(), 3);
    assert!(v.trace(0, 1).is_none());
    assert!(v.trace(0, 2).is_none());
}

#[test]
fn markdown_relative_and_wiki_root_paths_have_distinct_precedence() {
    let (v, _) = Vault::collection(
        vec![note(
            "Lore/N.md",
            "[local](Music/S.wav) [[Music/S.wav]] [[/Music/S.wav]] [[/Missing.wav]]",
        )],
        vec![
            track("Lore/Music/S.wav", Value::Null),
            track("Music/S.wav", Value::Null),
            track("Lore/Missing.wav", Value::Null),
        ],
    );
    let links = v.links(0);
    assert_eq!(links[0].matches, [1]);
    assert_eq!(links[1].matches, [2]);
    assert_eq!(links[2].matches, [2]);
    assert!(links[3].matches.is_empty());
}

#[test]
fn title_lookup_is_explicit_and_does_not_forge_note_edges() {
    let (v, _) = Vault::collection(
        vec![note("Start.md", "[[Moon]]")],
        vec![
            track(
                "01.flac",
                json!({"title":"Moon","artist":"Éli","album_artist":"éli"}),
            ),
            track("02.flac", json!({"title":"Echo"})),
            track("03.flac", json!({"title":"Echo"})),
        ],
    );
    assert_eq!(v.lookup("Moon"), Some(1));
    assert_eq!(v.lookup("Éli"), Some(4));
    assert_eq!(v.lookup("Echo"), None);
    assert_eq!(v.links(1).len(), 1);
    assert!(v.trace(0, 1).is_none());
    assert!(v.search("#track artist").is_empty());
}

#[test]
fn outline_round_trip_preserves_escaped_timestamp_paths_and_inert_metadata() {
    let path = "Music/A%23#[a]|B.mp3";
    let encoded = "Music/A%2523%23%5Ba%5D%7CB.mp3";
    let song = track(
        path,
        json!({"title":"[[Fake]]", "artist":"[[Fake]] <img src=x>\n[[Injected]]"}),
    );
    let start = note("Cue.md", &format!("![[{encoded}#t=6.5|entry]]"));
    let (v, _) = Vault::collection(vec![start.clone()], vec![song.clone()]);
    assert_eq!(v.links(0)[0].matches, [1]);
    let draft = v.outline(1, 2).unwrap();
    assert!(draft.contains(encoded));
    assert!(!draft.contains("[[Fake]]"));
    assert!(!draft.contains("<img"));
    let (loaded, _) = Vault::collection(
        vec![start, note("Draft.md", &draft), note("Fake.md", "")],
        vec![song],
    );
    assert_eq!(loaded.links(1).len(), 2);
    assert_eq!(loaded.links(1)[0].matches, [3]);
    assert_eq!(loaded.links(1)[1].matches, [4]);
    assert!(loaded.trace(1, 2).is_none());
}
