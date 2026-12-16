use brane::{File, Vault};
fn file(label: &str, text: &str) -> File {
    File {
        path: format!("{label}.md"),
        text: text.into(),
    }
}
#[test]
fn exclude_intermediate_only_for_requested_trail() {
    let items = vec![
        file("Origin", "[[Shortcut]] [[B]]"),
        file("Shortcut", "[[End]]"),
        file("B", "[[C]]"),
        file("C", "[[B]]"),
        file("End", "text\n\n[[C]]"),
    ];
    let v = Vault::new(items);
    let before: Vec<_> = (0..5).map(|i| v.inspect(i)).collect();
    assert_eq!(v.trace(0, 4).unwrap().len(), 2);
    let path = v.trace_excluding(0, 4, Some(1)).unwrap();
    assert_eq!(path.iter().map(|h| h.to).collect::<Vec<_>>(), [2, 3, 4]);
    assert_eq!((path[2].source, path[2].line), (4, 3));
    let alt = v.outline_excluding(0, 4, Some(1)).unwrap();
    assert!(
        alt.contains("excludes Shortcut.md")
            && alt.contains("Beat 3")
            && alt.contains("line 3 (backlink)")
    );
    assert!(!v.outline(0, 4).unwrap().contains("excludes"));
    for k in [0, 4, usize::MAX] {
        assert!(v.trace_excluding(0, 4, Some(k)).is_none())
    }
    assert_eq!(v.trace(0, 4).unwrap()[0].to, 1);
    assert_eq!(before, (0..5).map(|i| v.inspect(i)).collect::<Vec<_>>());
}
#[test]
fn cut_vertex_must_not_fabricate_a_connection() {
    let v = Vault::new(vec![
        file("A", "[[middle]] [[Missing]]"),
        file("middle", "[[B]]"),
        file("B", "[[Missing]]"),
    ]);
    assert!(v.trace_excluding(0, 2, Some(1)).is_none());
    assert!(v.outline_excluding(0, 2, Some(1)).is_none());
    assert_eq!(v.trace(0, 2).unwrap().len(), 2);
}
