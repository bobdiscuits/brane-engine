//! Incremental alias edits must match a rebuild, including ordered incoming
//! references. Keep an independent copy of the intended input at each step.
use brane::{File, Vault};
use serde_json::json;

fn note(path: &str, text: &str) -> File {
    File {
        path: path.into(),
        text: text.into(),
    }
}

fn edit(v: &mut Vault, docs: &mut [File], id: usize, aliases: &str, body: &str) {
    docs[id].text = format!("---\naliases: [{aliases}]\n---\n{body}");
    v.put(id, docs[id].clone()).unwrap();
    let fresh = Vault::new(docs.to_vec());
    for from in 0..docs.len() {
        assert_eq!(
            v.inspect(from),
            fresh.inspect(from),
            "aliases {aliases} source {from}"
        );
        assert_eq!(v.graph(from, true), fresh.graph(from, true));
        for to in 0..docs.len() {
            assert_eq!(
                json!(v.trace(from, to)),
                json!(fresh.trace(from, to)),
                "aliases {aliases} route {from} to {to}"
            );
        }
    }
    for name in ["Orbit", "orbit.md", "Comet", "Ω", "MÉTRO#4", "Red", "new"] {
        assert_eq!(v.lookup(name), fresh.lookup(name), "lookup {name}");
        assert_eq!(v.search(name), fresh.search(name), "search {name}");
    }
}

#[test]
fn preserve_intrinsic_names_when_repeated_aliases_are_removed() {
    let mut docs = vec![
        note(
            "Entry.md",
            "[[Orbit]] [[Orbit.md]] [[Comet]] [[Comet.md]] [[Red]]",
        ),
        note("A/Orbit.md", ""),
        note("B/Comet.md", ""),
        note("B/Local.md", "[[Comet]] [[Comet.md]] [[Red]]"),
        note("C/Peer.md", "---\nalias: red\n---\n"),
    ];
    let mut v = Vault::new(docs.clone());
    let names = "Orbit, orbit.MD, Comet, Red, ORBIT, Comet.md, red";
    edit(&mut v, &mut docs, 1, names, "[[Red]]");
    assert_eq!(v.links(0)[0].matches, [1]);
    assert_eq!(v.links(0)[1].matches, [1]);
    assert_eq!(v.links(0)[2].matches, [1, 2]);
    assert_eq!(v.links(0)[3].matches, [2]); // Actual filename wins.
    assert_eq!(v.links(0)[4].matches, [1, 4]);
    assert_eq!(v.links(3)[0].matches, [2]); // Local file beats alias.
    edit(&mut v, &mut docs, 1, "COMET, red, ORBIT", "[[Red]]");
    edit(&mut v, &mut docs, 1, "", "[[Red]]");
    assert_eq!(v.links(0)[0].matches, [1]);
    assert_eq!(v.links(0)[1].matches, [1]);
    assert_eq!(v.links(0)[2].matches, [2]);
    assert_eq!(v.links(0)[4].matches, [4]);
    edit(&mut v, &mut docs, 1, names, "[[Red]]");
}

#[test]
fn decode_before_matching_but_split_fragments_before_decoding() {
    let mut docs = vec![
        note(
            "Links.md",
            concat!(
                "[[%CE%A9#one/two]] [[ω#path/with/slash]] ",
                "[mark](M%C3%89TRO%234#room/4) [[literal%2520space]] ",
                "[[a%2Fb]] [[/Ω]] [[#self]]"
            ),
        ),
        note("A/Owner.md", ""),
        note("A/Other.md", ""),
    ];
    let mut v = Vault::new(docs.clone());
    let names = "Ω, Métro#4, literal%20space, a/b";
    edit(&mut v, &mut docs, 2, names, "");
    assert_eq!(v.links(0).len(), 7);
    for link in &v.links(0)[..4] {
        assert_eq!(link.matches, [2], "{}", link.target);
    }
    // A slash in a decoded filename makes it a qualified path. A slash
    // inside a fragment does not. Root paths bypass the alias namespace.
    assert!(v.links(0)[4].matches.is_empty());
    assert!(v.links(0)[5].matches.is_empty());
    assert_eq!(v.links(0)[6].matches, [0]);
    edit(&mut v, &mut docs, 1, "ω, MÉTRO#4", "");
    assert_eq!(v.links(0)[2].matches, [1, 2]);
    edit(&mut v, &mut docs, 2, "", "");
    assert_eq!(v.links(0)[1].matches, [1]);
    assert!(v.links(0)[3].matches.is_empty());
}

#[test]
fn removing_and_reintroducing_alias_restores_backlink_tie_order() {
    let mut docs = vec![
        note("Start.md", ""),
        note("Earlier.md", "source [[Red]] [[End]]\nagain [[Red]]"),
        note("Later.md", "other [[Start]] [[End]]"),
        note("End.md", ""),
        note("Last.md", "[[Red]]"),
    ];
    let mut v = Vault::new(docs.clone());
    let first = |v: &Vault| v.trace(0, 3).unwrap()[0].source;
    assert_eq!(first(&v), 2);
    for _ in 0..3 {
        edit(&mut v, &mut docs, 0, "Red, RED", "[[Red]]");
        assert_eq!(first(&v), 1);
        assert_eq!(v.trace(3, 0).unwrap()[0].source, 1);
        let info = v.inspect(0);
        let ids: Vec<_> = info["back"]
            .as_array()
            .unwrap()
            .iter()
            .map(|b| b["id"].as_u64().unwrap())
            .collect();
        assert_eq!(ids, [1, 1, 2, 4]);
        edit(&mut v, &mut docs, 4, "red", "[[Red]]");
        assert_eq!(first(&v), 2);
        edit(&mut v, &mut docs, 4, "", "[[Red]]");
        assert_eq!(first(&v), 1);
        edit(&mut v, &mut docs, 0, "new", "new [[Missing]]");
        assert_eq!(first(&v), 2);
    }
}
