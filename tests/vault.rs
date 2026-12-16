use brane::{File, Vault};
fn file(path: &str, text: &str) -> File {
    File {
        path: path.to_owned(),
        text: text.to_owned(),
    }
}
fn make(pairs: &[(&str, &str)]) -> Vault {
    Vault::new(pairs.iter().map(|(p, t)| file(p, t)).collect())
}

#[test]
fn wikilink_heading_alias_and_backlink() {
    let v = make(&[
        ("draft.md", "See [[Logs/Moon#Rocks|sample]]."),
        ("Logs/Moon.md", ""),
    ]);
    assert!(v.preview(0).contains(">sample</span>"));
    assert_eq!(v.links(0)[0].matches, [1]);
    assert_eq!(v.inspect(1)["back"][0]["id"], 0);
}
#[test]
fn hidden_syntax_ignored() {
    let v = make(&[("a.md", "`[[A]]`\n\n~~~\n[[B]] #hidden\n~~~\n\n[[C]] #real")]);
    assert_eq!(v.links(0).len(), 1);
    assert!(v.search("#hidden").is_empty());
    assert_eq!(v.search("#real"), [0])
}
#[test]
fn hostile_content_is_inert() {
    let v=make(&[("x.md","<script>alert(1)</script>\n\n[go](javascript:evil) ![track](https://example.com) <img src=x> [[a\" onclick=\"b]]")]);
    for needle in ["<script", "href=", "<img", "javascript:", "<a ", "src=\""] {
        assert!(!v.preview(0).contains(needle), "{}", v.preview(0))
    }
}
#[test]
fn duplicate_names_are_ambiguous_unless_local() {
    let v = make(&[
        ("a.md", "[[S]]"),
        ("A/S.md", ""),
        ("B/S.md", ""),
        ("B/b.md", "[[S]]"),
    ]);
    assert_eq!(v.links(0)[0].matches, [1, 2]);
    assert_eq!(v.links(3)[0].matches, [2]);
    assert!(v.trace(0, 2).is_none())
}
#[test]
fn relative_markdown_encoded_and_crlf() {
    let v = make(&[
        ("A/x.md", "# H\r\n\r\n[ref](../B/Ice%20field.md#Header)"),
        ("B/Ice field.md", ""),
    ]);
    let l = &v.links(0)[0];
    assert_eq!(l.matches, [1]);
    assert_eq!(l.line, 3)
}
#[test]
fn frontmatter_lists_and_utf8() {
    let v = make(&[
        (
            "α.md",
            "---\naliases:\n  - Ω\ntags: [sky, ocean]\n---\n# Hello",
        ),
        ("b.md", "[[Ω]]"),
    ]);
    assert!(!v.preview(0).contains("aliases"));
    assert_eq!(v.search("#sky hello"), [0]);
    assert_eq!(v.links(1)[0].matches, [0])
}
#[test]
fn shortest_path_can_cross_reverse_edges() {
    let v = make(&[
        ("A.md", "[[B]] [[C]]"),
        ("B.md", "[[E]]"),
        ("C.md", ""),
        ("D.md", "Test\nlink [[C]]"),
        ("E.md", "[[D]]"),
    ]);
    let path = v.trace(0, 3).unwrap();
    assert_eq!(path.len(), 2);
    assert_eq!(path[1].source, 3);
    assert_eq!(path[1].line, 2);
    assert_eq!(path[1].quote, "link [[C]]");
    assert!(v.trace(2, 2).unwrap().is_empty())
}
#[test]
fn update_reindexes_old_and_new_edges() {
    let mut v = make(&[("a.md", "[[b]]")]);
    v.put(1, file("b.md", "")).unwrap();
    assert!(v.trace(0, 1).is_some());
    v.put(0, file("a.md", "")).unwrap();
    assert!(v.trace(0, 1).is_none());
    assert!(v.put(2, file("B.md", "")).is_err())
}
#[test]
fn graph_bounds() {
    let v = Vault::new(
        (0..200)
            .map(|i| file(&format!("{i}.md"), "[[0]]"))
            .collect(),
    );
    assert_eq!(v.graph(0, true)["ids"].as_array().unwrap().len(), 9);
    assert_eq!(v.graph(0, false)["ids"].as_array().unwrap().len(), 96)
}

#[test]
fn outline_keeps_the_actual_source_of_reverse_links() {
    let v = make(&[
        ("A.md", ""),
        ("B.md", "intro\n[[A]] and [[C]]"),
        ("C.md", ""),
    ]);
    let draft = v.outline(0, 2).unwrap();
    assert!(draft.contains("B.md · line 2 (backlink)"));
    assert!(draft.contains("B.md · line 2 (forward link)"));
    assert!(draft.contains("## Beat 2 · B → C"));
    assert!(v.outline(0, 0).is_none())
}
#[test]
fn command_lookup_never_prefers_an_arbitrary_folder() {
    let v = make(&[("x/a.md", ""), ("y/a.md", "")]);
    assert_eq!(v.lookup("a"), None);
    assert_eq!(v.lookup("Y/a.md"), Some(1))
}
#[test]
fn tracks_connect_notes_by_real_credits() {
    use brane::catalog::Asset;
    let song = |path: &str, artist: &str| Asset {
        path: path.into(),
        kind: "track".into(),
        meta: serde_json::json!({"album":"Ocean","artist":artist}),
    };
    let (mut v, media) = Vault::collection(
        vec![
            file("Start.md", "![[Music/one.mp3#t=2]]"),
            file("End.md", "[listen](two.mp3)"),
        ],
        vec![
            song("Music/one.mp3", "Elle"),
            song("two.mp3", "Elle"),
            song("three.mp3", "Other"),
        ],
    );
    assert_eq!(media.len(), 7);
    let route = v.trace(0, 1).unwrap();
    assert_eq!(route.len(), 4);
    assert_eq!(route[1].line, 0);
    assert_eq!(route[1].quote, "Album · Ocean");
    assert!(v.trace(0, 4).is_none());
    assert_eq!(v.search("#track Elle").len(), 2);
    v.put(0, file("Start.md", "Hello")).unwrap();
    assert!(v.trace(0, 1).is_none());
    assert_eq!(v.trace(2, 3).unwrap().len(), 2);
}
#[test]
fn metadata_cannot_inject_links_and_attachments_support_encoded_names() {
    use brane::catalog::Asset;
    let (v, _) = Vault::collection(
        vec![file("Note.md", "[[a%23b.pdf]]"), file("Injected.md", "")],
        vec![
            Asset {
                path: "a#b.pdf".into(),
                kind: "attachment".into(),
                meta: serde_json::Value::Null,
            },
            Asset {
                path: "audio.wav".into(),
                kind: "track".into(),
                meta: serde_json::json!({"artist":"[[Injected]] #fake / <x>"}),
            },
        ],
    );
    assert!(v.trace(0, 2).is_some());
    assert!(v.trace(1, 3).is_none());
    assert_eq!(v.links(3)[0].matches.len(), 1);
}
