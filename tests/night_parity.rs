//! A series of edits must match a fresh build from the intended files, including
//! source lines, duplicate backlinks and tie-breaking. No timer assertions.
use brane::{catalog::Asset, discover, File, Vault};
use serde_json::json;

fn note(path: &str, text: &str) -> File {
    File {
        path: path.into(),
        text: text.into(),
    }
}

fn check_state(v: &Vault, fresh: &Vault, focus: usize, step: usize) {
    assert_eq!(v.files.len(), fresh.files.len(), "step {step}");
    for (id, expected) in fresh.files.iter().enumerate() {
        assert_eq!(v.files[id].path, expected.path, "step {step} id {id}");
        assert_eq!(v.files[id].text, expected.text, "step {step} id {id}");
        // inspect exposes HTML, outgoing targets, resolved IDs, tags, ordered
        // incoming links with quotes and line numbers, plus the word count.
        assert_eq!(v.inspect(id), fresh.inspect(id), "step {step} id {id}");
    }
    for q in [
        "",
        "path:box #phase",
        "#phase/open",
        "needle",
        "Ω",
        "echo",
        "#track",
    ] {
        assert_eq!(v.search(q), fresh.search(q), "step {step} search {q}");
    }
    for key in ["Echo", "Box/Echo", "Ω", "red", "blue", "cue.wav", "track"] {
        assert_eq!(v.lookup(key), fresh.lookup(key), "step {step} lookup {key}");
        assert_eq!(
            v.resolve(focus, key),
            fresh.resolve(focus, key),
            "step {step} resolve {key}"
        );
    }
    // Test hops in both directions. A reversed edge must still cite its source.
    let other = (step * 13 + 7) % v.files.len();
    for (from, to) in [(focus, other), (other, focus)] {
        assert_eq!(
            json!(v.trace(from, to)),
            json!(fresh.trace(from, to)),
            "step {step} trace"
        );
        assert_eq!(
            v.outline(from, to),
            fresh.outline(from, to),
            "step {step} outline"
        );
    }
    assert_eq!(
        v.graph(focus, true),
        fresh.graph(focus, true),
        "step {step} graph"
    );
    if step % 17 == 0 {
        assert_eq!(
            discover::related(v, focus),
            discover::related(fresh, focus),
            "step {step}"
        );
    }
}

#[test]
fn paired_edits_match_rebuild_after_every_put() {
    let mut docs = vec![
        note("Box/Entry.md", "[[Ref/Key]] [[Echo]]"),
        note("Ref/Key.md", ""),
        note("Box/Ref/Key.md", ""),
        note("Box/Echo.md", ""),
        note("Else/Echo.md", ""),
        note("Box/Ice #2.md", ""),
        note("Ω.md", ""),
        note("Other.md", "[[red]] [[blue]] [[Echo]]"),
        note("Hub.md", "[[Box/Entry]] [[Ω]]"),
    ];
    let mut v = Vault::new(docs.clone());
    let mut seed = 0xfe12_09a5_u32;
    let mut pick = |n: usize| {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (seed as usize >> 8) % n
    };
    let targets = [
        "[[red]]",
        "[[blue]]",
        "[[Echo]]",
        "[[Box/Echo]]",
        "[[Hub]]",
        "[[#heading]]",
        "[[Ref/Key]]",
        "[local](Ref/Key)",
        "[ice](./Ice%20%232.md#part)",
        "[[Ω]]",
        "[[../Other.md]]",
        "[[added/2]]",
        "[[missing]]",
        "`[[Hub]]`",
        "[[Hub]] [[Hub]]",
    ];
    let aliases = ["", "red", "blue", "red, RED, red", "Echo", "Ω", "red, blue"];
    for pair in 0..512 {
        // Adding a note can turn an unresolved edge into a real one. Rebuild
        // the reference from our own documents, never from v.files.
        let id = if pair % 128 == 0 {
            docs.push(note(&format!("added/{}.md", pair / 128), ""));
            docs.len() - 1
        } else {
            pick(docs.len())
        };
        let alias = aliases[pick(aliases.len())];
        let mut links = String::new();
        for _ in 0..pick(5) {
            links.push_str(targets[pick(targets.len())]);
            links.push(' ');
        }
        // Always follow a structural edit with a prose/tag-only change. Move
        // link spans and update quoted text while retaining address semantics.
        for (offset, body) in ["needle #phase/open", "\n\n revised #phase/closed"]
            .iter()
            .enumerate()
        {
            let step = pair * 2 + offset;
            let value = format!("---\naliases: [{alias}]\n---\n{body} {step} {links}");
            docs[id].text = value;
            v.put(id, docs[id].clone()).unwrap();
            check_state(&v, &Vault::new(docs.clone()), id, step);
        }
    }
}

#[test]
fn identical_spelling_different_link_type_and_revised_source() {
    let mut v = Vault::new(vec![
        note("Box/Entry.md", "[[Ref/Key]]"),
        note("Ref/Key.md", ""),
        note("Box/Ref/Key.md", ""),
    ]);
    assert_eq!(v.links(0)[0].matches, [1]);
    v.put(0, note("Box/Entry.md", "[local](Ref/Key)")).unwrap();
    assert_eq!(v.links(0)[0].matches, [2]);
    assert!(v.trace(1, 0).is_none());
    let moved = "\u{feff}# Header\r\n\r\nupdated [label](Ref/Key)";
    v.put(0, note("Box/Entry.md", moved)).unwrap();
    let hop = v.trace(2, 0).unwrap().remove(0);
    assert_eq!(
        (hop.source, hop.line, hop.quote.as_str()),
        (0, 3, "updated [label](Ref/Key)")
    );
    v.put(0, note("Box/Entry.md", "[[Ref/Key]]")).unwrap();
    assert_eq!(v.links(0)[0].matches, [1]);
    assert!(v.trace(2, 0).is_none());
}

#[test]
fn alias_disambiguation_and_backlink_order_survive_rewrites() {
    let mut v = Vault::new(vec![
        note("Hub.md", "[[red]] [[blue]]"),
        note("A.md", "---\naliases: [red, Red]\n---\n[[Hub]] [[Hub]]"),
        note("B.md", "[[Hub]]"),
    ]);
    assert_eq!(v.links(0)[0].matches, [1]);
    v.put(2, note("B.md", "---\nalias: red\n---\n[[Hub]]"))
        .unwrap();
    assert_eq!(v.links(0)[0].matches, [1, 2]);
    v.put(2, note("B.md", "---\nalias: blue\n---\n[[Hub]]"))
        .unwrap();
    assert_eq!(v.links(0)[0].matches, [1]);
    assert_eq!(v.links(0)[1].matches, [2]);
    v.put(1, note("A.md", "[[Hub]]\n[[Hub]]\n[[A]]")).unwrap();
    assert!(v.links(0)[0].matches.is_empty());
    assert_eq!(
        v.inspect(0)["back"],
        json!([
            {"id":1, "line":1, "quote":"[[Hub]]"},
            {"id":1, "line":2, "quote":"[[Hub]]"},
            {"id":2, "line":4, "quote":"[[Hub]]"}
        ])
    );
    assert!(v.inspect(1)["back"].as_array().unwrap().is_empty());
    let red = note("Red.md", "[[A]]");
    assert!(v.put(4, red.clone()).is_err());
    v.put(3, red).unwrap();
    assert_eq!(v.links(0)[0].matches, [3]);
    assert!(v.put(4, note("RED.md", "duplicate")).is_err());
    assert!(v.put(3, note("Other.md", "rename")).is_err());
    assert_eq!(v.files.len(), 4);
    assert_eq!(v.trace(0, 3).unwrap()[0].source, 0);
    assert_eq!(v.files[3].text, "[[A]]");
}

#[test]
fn media_shadowing_and_metadata_continue_to_resolve() {
    let mut docs = vec![
        note("Start.md", "![[cue.wav#t=1]]"),
        note("cue.wav.md", ""),
        note("End.md", "[[other.wav]]"),
    ];
    let audio: Vec<_> = ["cue.wav", "other.wav"]
        .iter()
        .map(|path| Asset {
            kind: "track".into(),
            path: path.to_string(),
            meta: json!({"artist":"Singer", "album":"Tape", "title":"Track"}),
        })
        .collect();
    let (mut v, _) = Vault::collection(docs.clone(), audio.clone());
    assert_eq!(v.trace(0, 2).unwrap().len(), 4);
    for id in docs.len()..v.files.len() {
        let path = v.files[id].path.clone();
        assert!(v.put(id, note(&path, "[[Start]]")).is_err());
    }
    for (step, body) in [
        "\n![[cue.wav#t=1]]",
        "[[cue.wav.md]]",
        "[[cue.wav]] [[cue.wav.md]]",
        "[[cue.wav.md]] [[cue.wav]]",
        "[[missing]]",
        "[cue](cue.wav)",
        "",
    ]
    .iter()
    .enumerate()
    {
        docs[0].text = body.to_string();
        v.put(0, docs[0].clone()).unwrap();
        let fresh = Vault::collection(docs.clone(), audio.clone()).0;
        check_state(&v, &fresh, 0, step);
        assert_eq!(v.outline(2, 0), fresh.outline(2, 0));
    }
}

#[test]
fn long_chain_and_hub_match_after_disconnect_and_repair() {
    let mut docs = vec![note("Hub.md", ""), note("Isolated.md", "")];
    for i in 0..1024 {
        let link = if i == 0 {
            "[[Hub]]".into()
        } else {
            format!("[[chain/{}]]", i - 1)
        };
        docs.push(note(&format!("chain/{i}.md"), &link));
    }
    for i in 0..1024 {
        docs.push(note(&format!("leaf/{i}.md"), "[[Hub]]"));
    }
    let mut v = Vault::new(docs.clone());
    let tail = 1025;
    let cut = 514;
    assert_eq!(v.trace(0, tail).unwrap().len(), 1024);
    for (id, body, connected) in [
        (cut, "\nnew source [[chain/511]]", true),
        (cut, "[[Isolated]]", false),
        (cut, "[[chain/511]]", true),
        (1027, "[[Isolated]] [[Hub]] [[Hub]]", true),
        (1027, "[[Hub]]", true),
    ] {
        docs[id].text = body.into();
        v.put(id, docs[id].clone()).unwrap();
        let fresh = Vault::new(docs.clone());
        assert_eq!(v.trace(0, tail).is_some(), connected);
        assert_eq!(json!(v.trace(0, tail)), json!(fresh.trace(0, tail)));
        assert_eq!(v.graph(0, true), fresh.graph(0, true));
        for i in [0, 1, cut - 1, cut, 1027] {
            assert_eq!(v.inspect(i), fresh.inspect(i));
        }
    }
}

#[test]
fn same_size_prose_edit_updates_source_without_changing_a_shortest_path_tie() {
    // A reverse walk from Start sees both notes in file order. Removing and
    // reinserting First at the end would quietly choose another shortest path.
    let mut v = Vault::new(vec![
        note("Start.md", ""),
        note("First.md", "old [[Start]] [[End]]"),
        note("Second.md", "via [[Start]] [[End]]"),
        note("End.md", ""),
    ]);
    for body in [
        "new [[Start]] [[End]]",
        "new [[End]] [[Start]]",
        "new [[Start]] [[End]]",
    ] {
        v.put(1, note("First.md", body)).unwrap();
        let hops = v.trace(0, 3).unwrap();
        assert_eq!(hops.len(), 2);
        assert!(hops.iter().all(|hop| hop.source == 1 && hop.quote == body));
        assert!(v.search("old").is_empty());
        assert_eq!(v.search("new"), [1]);
        assert_eq!(v.inspect(0)["back"][0]["id"], 1);
        assert_eq!(v.inspect(3)["back"][0]["id"], 1);
    }
}
