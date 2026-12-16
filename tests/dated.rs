use brane::{first_heading, File, Vault};
fn note(path: &str, text: &str) -> File {
    File {
        path: format!("{path}.md"),
        text: text.into(),
    }
}
fn dated(data: &str) -> Vault {
    Vault::new(vec![
        note(
            "A",
            "@incident day=28 known=28 [[K6]]\n\nReplacement [[K8]]",
        ),
        note("B", "@incident day=12 known=13 [[R]]"),
        note("K6", data),
        note("K8", "@fact from=29 through=40 known=29 [[Orbit]]"),
        note("R", "@fact from=12 through=12 known=12 [[Orbit]]"),
        note("Orbit", ""),
        note("Terra", ""),
    ])
}
#[test]
fn isolate_time_identity_and_late_correction() {
    let base = "@fact from=23 through=28 known=23 [[Terra]]";
    let correction = "@fact from=23 through=28 known=31 corrects=23 [[Orbit]]";
    let v = dated(&format!("{base}\n\n{correction}"));
    let at = |day| v.dated_trace(0, 1, day, None, 128);
    assert_eq!(at(27)["status"], "unknown");
    let then = at(28);
    assert_eq!(then["status"], "different");
    assert_eq!(then["sides"][0]["observation"]["target"], "Terra.md");
    assert!(!then.to_string().contains("known=31"));
    let now = at(31);
    assert_eq!(now["status"], "connected");
    assert_eq!(now["sides"][0]["observation"]["line"], 3);
    assert_eq!(now["sides"][0]["observation"]["quote"], correction);
    assert_eq!(now["sides"][0]["observation"]["known"], 31);
    assert_eq!(now["sides"][0]["superseded"], 1);
    assert_eq!(v.dated_trace(0, 1, 31, Some(2), 128)["status"], "excluded");
    assert_eq!(v.dated_trace(0, 1, 31, None, 1)["status"], "incomplete");
    assert_eq!(v.dated_trace(0, 1, 31, None, 128), now);
}
#[test]
fn reject_shortcuts_and_unsubstantiated_claims() {
    for facts in [
        "No card recorded",
        "@fact from=29 through=30 known=29 [[Orbit]]",
        "@fact from=10 through=27 known=23 [[Orbit]]",
        "@fact through=28 known=28 [[Orbit]]",
        "@fact from=28 through=28 known=25 corrects=26 [[Orbit]]",
        "@fact from=28 through=28 known=31 corrects=28 [[Orbit]]",
        "@fact from=28 through=28 known=31 [[Missing]]",
        "[[Orbit]]",
        "```md\n@fact from=28 through=28 known=28 [[Orbit]]\n```",
    ] {
        let v = dated(facts);
        assert!(v.trace(0, 1).is_some()); // Generic route via the replacement is valid.
        assert_eq!(
            v.dated_trace(0, 1, 31, None, 128)["status"],
            "unknown",
            "{facts}"
        );
    }
    let v = dated(
        "@fact from=23 through=30 known=23 [[Orbit]]\n@fact from=23 through=30 known=23 [[Terra]]",
    );
    assert_eq!(v.dated_trace(0, 1, 31, None, 128)["status"], "conflict");
    let mut v = dated("@fact from=23 through=30 known=23 [[Orbit]]");
    v.put(0, note("A", "@incident known=28 [[K6]]")).unwrap();
    assert_eq!(v.dated_trace(0, 1, 31, None, 128)["status"], "unknown");
}

#[test]
fn heading_uses_markdown_structure() {
    let input="\u{feff}---\r\ntype: ticket\r\n# Hidden\r\n---\r\n\r\n```\r\n# Fake\r\n```\n\n    # Code\n\n## Real **thing** · `é`\n# Other";
    assert_eq!(first_heading(input).as_deref(), Some("Real thing · é"));
    assert_eq!(first_heading("plain\n===\n").as_deref(), Some("plain"));
    assert_eq!(first_heading("    # snippet\n\nNo title\n"), None);
}

#[test]
fn reverse_probe_preserves_first_citation_and_outgoing_priority() {
    let mut files = vec![
        note("A", "[[Hub]]"),
        note("End", "[[Hub]]\n[[Hub]]"),
        note("Hub", ""),
    ];
    for i in 0..100 {
        files.push(note(&format!("Fan{i}"), "[[Hub]]"))
    }
    let mut v = Vault::new(files);
    let check = |v: &Vault, source, line| {
        let hops = v.trace(0, 1).unwrap();
        assert_eq!(hops.len(), 2);
        assert_eq!((hops[1].source, hops[1].line), (source, line));
        assert!(v.trace_excluding(0, 1, Some(2)).is_none());
    };
    check(&v, 1, 1);
    v.put(2, note("Hub", "outgoing first\n[[End]]")).unwrap();
    check(&v, 2, 2);
    v.put(2, note("Hub", "")).unwrap();
    v.put(1, note("End", &("[[Missing]]\n".repeat(70) + "[[Hub]]")))
        .unwrap();
    check(&v, 1, 71);
    v.put(1, note("End", "")).unwrap();
    assert!(v.trace(0, 1).is_none());
    assert!(v.trace(1, 1).unwrap().is_empty());
}
