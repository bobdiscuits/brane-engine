//! Integration assertions go through fresh CLI processes, never a retained cache.
use brane::{File, Vault};
use serde_json::{json, Value};
use std::{
    env, fs,
    path::PathBuf,
    process::Command,
    sync::atomic::{AtomicUsize, Ordering},
};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        static N: AtomicUsize = AtomicUsize::new(0);
        let d = env::var_os("BRANE_TEST_TMPDIR")
            .map(PathBuf::from)
            .unwrap_or_else(env::temp_dir)
            .join(format!(
                "brane-store-test-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::Relaxed)
            ));
        fs::create_dir(&d).unwrap();
        fs::create_dir(d.join("vault")).unwrap();
        Fixture(d)
    }
    fn write(&self, path: &str, body: impl AsRef<[u8]>) {
        let f = self.0.join("vault").join(path);
        fs::create_dir_all(f.parent().unwrap()).unwrap();
        fs::write(f, body).unwrap();
    }
    fn output(&self, args: &[&str]) -> std::process::Output {
        Command::new(env!("CARGO_BIN_EXE_brane-store"))
            .current_dir(&self.0)
            .args(args)
            .output()
            .unwrap()
    }
    fn ok(&self, args: &[&str]) -> Value {
        let result = self.output(args);
        assert!(
            result.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&result.stderr)
        );
        serde_json::from_slice(&result.stdout).unwrap()
    }
    fn fails(&self, args: &[&str]) {
        let result = self.output(args);
        assert_eq!(
            result.status.code(),
            Some(1),
            "{args:?}: {}",
            String::from_utf8_lossy(&result.stdout)
        );
        assert!(result.stdout.is_empty());
    }
    fn import(&self) -> Value {
        self.ok(&["import", "test.db", "vault"])
    }
    fn search(&self, q: &str) -> Vec<String> {
        let v = self.ok(&["search", "test.db", q]);
        assert_eq!(v["more"], false);
        v["hits"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["path"].as_str().unwrap().to_owned())
            .collect()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn past_text_and_ids_survive_addition_removal_revival_restore() {
    let t = Fixture::new();
    let old = "\u{feff}# 1911\r\n[[End]]\r\n";
    let new = "\u{feff}# 1912\r\n[[End]]\r\n";
    t.write("History.md", old);
    t.write("Z/End.md", "#end");
    assert_eq!(t.import()["revision"], 1);
    assert_eq!(t.import()["index"], "unchanged");
    let f = t.0.join("vault/History.md");
    let mtime = f.metadata().unwrap().modified().unwrap();
    t.write("History.md", new);
    fs::File::options()
        .write(true)
        .open(&f)
        .unwrap()
        .set_modified(mtime)
        .unwrap();
    let r = t.import();
    assert_eq!(
        (r["revision"].as_u64(), r["updated"].as_u64()),
        (Some(2), Some(1))
    );
    assert_eq!(r["index"], "incremental");
    assert!(t.search("1911").is_empty());
    assert_eq!(t.search("1912"), ["History.md"]);
    t.write("Ahead.md", "[[History]]");
    assert_eq!(t.import()["index"], "full");
    assert_eq!(t.ok(&["show", "test.db", "History.md"])["id"], 1);
    assert_eq!(t.ok(&["show", "test.db", "Ahead.md"])["id"], 3);
    fs::rename(&f, t.0.join("vault/Moved.md")).unwrap();
    assert_eq!(t.import()["removed"], 1);
    assert!(t.ok(&["show", "test.db", "History.md"])["body"].is_null());
    assert_eq!(t.ok(&["show", "test.db", "Moved.md"])["id"], 4);
    t.write("History.md", "Not the earlier edition");
    assert_eq!(t.import()["revived"], 1);
    let h = t.ok(&["history", "test.db", "History.md"]);
    let list = h["changes"].as_array().unwrap();
    assert_eq!(
        list.iter()
            .map(|v| v["revision"].as_i64().unwrap())
            .collect::<Vec<_>>(),
        [1, 2, 4, 5]
    );
    assert!(list.iter().all(|v| v["id"] == 1));
    assert_eq!(list[2]["removed"], true);
    let stats = t.ok(&["verify", "test.db"]);
    let archive = t.ok(&["export", "test.db", "one.jsonl"]);
    let data = fs::read_to_string(t.0.join("one.jsonl")).unwrap();
    assert!(!data.contains(t.0.to_str().unwrap()));
    assert_eq!(t.ok(&["restore", "copy.db", "one.jsonl"]), stats);
    assert_eq!(t.ok(&["export", "copy.db", "two.jsonl"]), archive);
    assert_eq!(data, fs::read_to_string(t.0.join("two.jsonl")).unwrap());
    assert_eq!(t.ok(&["show", "copy.db", "History.md", "1"])["body"], old);
    assert_eq!(t.ok(&["show", "copy.db", "History.md", "3"])["body"], new);
    assert_eq!(t.ok(&["rebuild", "copy.db"]), stats);
    t.fails(&["import", "copy.db", "vault"]);
    assert_eq!(
        t.ok(&["import", "copy.db", "vault", "--rebind"])["index"],
        "unchanged"
    );
}

#[test]
fn searches_and_all_routes_match_the_rust_vault() {
    let t = Fixture::new();
    let data = [
        (
            "A/Blue sky.md",
            "---\ntags: [old, wet/cloud]\naliases: [Ω]\n---\n[[Other]]\n[[/B/Blue sky]]\n#Δοκιμή",
        ),
        ("A/Other.md", "[story](../B/Blue%20sky.md)\n[[Blue sky]]"),
        (
            "B/Blue sky.md",
            "[double](../A/Other.md)\n\n[[Lost]] #Extra",
        ),
        ("C.md", "[[Blue sky]] [[Ω]] [[missing]]\n\n#Cømpønent/foo"),
        (
            "E.md",
            "[[A/Other]]\n\n\u{1f31b}signal héllø O'Neil \"abc\" \u{1f31b}λλ",
        ),
        (
            "F.md",
            "#test\n\n`#not_a_tag`\n\n[[C]]\n\nline ends\r\n[[C]]",
        ),
        ("Lost.md", "[[C]]\n#closed"),
        ("missing-high.md", "Disconnected"),
    ];
    let mut files = vec![];
    for (path, text) in data {
        t.write(path, text);
        files.push(File {
            path: path.into(),
            text: text.into(),
        });
    }
    let v = Vault::new(files);
    assert_eq!(t.import()["added"], 8);
    assert_eq!(t.ok(&["stats", "test.db"])["ambiguous"], 1);
    assert_eq!(t.ok(&["stats", "test.db"])["missing"], 1);
    for q in [
        "",
        "a",
        "path:A/",
        "#Δοκιμή",
        "#CØmpø",
        "#wet/cloud",
        "path:blue #wet #OLD",
        "a/other",
        "missing",
        "#",
        "path:",
        "Ω",
        "O'Neil",
        "\u{1f31b}λλ",
        "\u{1f31b}si",
        "\"abc\"",
        "abc\"",
        "\"]]",
        "[[C",
        "closed",
        "#not_a_tag",
        "HÉLL",
        "ømp",
        "%20",
        "..",
        "other.md",
        "path:blue #e",
        "[[",
        "xx' OR 1=1",
        "\n   ",
    ] {
        let expected: Vec<_> = v
            .search(q)
            .into_iter()
            .map(|i| v.files[i].path.clone())
            .collect();
        assert_eq!(t.search(q), expected, "q={q:?}");
    }
    for (i, a) in v.files.iter().enumerate() {
        for (j, b) in v.files.iter().enumerate() {
            let res = t.ok(&["trace", "test.db", &a.path, &b.path]);
            let expected = v.trace(i, j).map(|hops| {
                hops.into_iter()
                    .map(|h| {
                        json!({
                            "from":v.files[h.from].path,"to":v.files[h.to].path,
                            "source":v.files[h.source].path,"line":h.line,"quote":h.quote
                        })
                    })
                    .collect::<Vec<_>>()
            });
            assert_eq!(
                res["hops"],
                json!(expected),
                "Trace {} -> {}",
                a.path,
                b.path
            );
        }
    }
    let page = t.ok(&["search", "test.db", "", "2", "2"]);
    assert_eq!(page["hits"][0]["path"], "B/Blue sky.md");
    assert_eq!(page["more"], true);
    t.fails(&["search", "test.db", "", "1001"]);
    t.fails(&["search", "test.db", "", "50", "-1"]);
}

#[test]
fn incremental_updates_manage_aliases_quotes_and_deleted_indexes() {
    let t = Fixture::new();
    t.write("A.md", "[[B]] #one");
    t.write("B.md", "---\naliases: [Else]\n---\n#end");
    t.write("C.md", "[[Else]]");
    t.import();
    t.write("A.md", "\nnew [[Else]] #two");
    assert_eq!(t.import()["index"], "incremental");
    let r = t.ok(&["trace", "test.db", "B.md", "A.md"]);
    assert_eq!(r["hops"][0]["line"], 2);
    assert_eq!(r["hops"][0]["quote"], "new [[Else]] #two");
    assert!(t.search("#one").is_empty());
    assert_eq!(t.search("#two"), ["A.md"]);
    assert_eq!(
        t.ok(&["links", "test.db", "B.md"])["backlinks"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    t.write("B.md", "---\naliases: [Other]\n---\n#end");
    assert_eq!(t.import()["index"], "full");
    assert_eq!(t.ok(&["stats", "test.db"])["missing"], 2);
    t.write("A.md", "No links");
    assert_eq!(t.import()["index"], "incremental");
    assert_eq!(t.ok(&["verify", "test.db"])["missing"], 1);
}

#[test]
fn late_error_rolls_back_the_whole_import() {
    let t = Fixture::new();
    t.write("A.md", "old");
    t.write("Z.md", "old");
    t.import();
    t.write("A.md", "new");
    t.write("B.md", "new");
    t.write("Z.md", [255u8, 255u8]);
    t.fails(&["import", "test.db", "vault"]);
    assert_eq!(t.ok(&["verify", "test.db"])["revision"], 1);
    assert_eq!(t.ok(&["show", "test.db", "A.md"])["body"], "old");
    assert_eq!(t.search("old"), ["A.md", "Z.md"]);
    assert!(t.search("new").is_empty());
    t.write("Z.md", "recovered");
    assert_eq!(t.import()["revision"], 2);
    assert_eq!(t.ok(&["verify", "test.db"])["events"], 5);
}

#[test]
fn reject_invalid_inputs_and_avoid_replacing_existing_files() {
    let t = Fixture::new();
    t.fails(&["import", "test.db", "vault"]);
    assert!(!t.0.join("test.db").exists());
    t.write(".local/secret.md", "not in export");
    t.write("ignore.txt", "hidden canary");
    t.write("Note.md", "good");
    t.fails(&["import", "vault/db.sqlite", "vault"]);
    assert_eq!(t.import()["notes"], 1);
    t.fails(&["export", "test.db", "vault/backup.jsonl"]);
    t.ok(&["export", "test.db", "safe.jsonl"]);
    let bytes = fs::read_to_string(t.0.join("safe.jsonl")).unwrap();
    assert!(!bytes.contains("canary"));
    assert!(!bytes.contains("not in export"));
    t.fails(&["export", "test.db", "safe.jsonl"]);
    t.fails(&["restore", "test.db", "safe.jsonl"]);
    assert_eq!(bytes, fs::read_to_string(t.0.join("safe.jsonl")).unwrap());
    for bad in [
        bytes.replace("good", "evil"),
        bytes[..bytes.len() - 1].to_owned(),
        bytes.clone() + "\n",
        bytes.replace("\"body\":\"good\"", "\"extra\":false"),
    ] {
        fs::write(t.0.join("bad.jsonl"), bad).unwrap();
        t.fails(&["restore", "bad.db", "bad.jsonl"]);
        assert!(!t.0.join("bad.db").exists());
    }
    fs::write(t.0.join("other.db"), "unrelated").unwrap();
    t.fails(&["import", "other.db", "vault"]);
    assert_eq!(
        fs::read_to_string(t.0.join("other.db")).unwrap(),
        "unrelated"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::{symlink, PermissionsExt};
        for name in ["test.db", "safe.jsonl"] {
            let mode = fs::metadata(t.0.join(name)).unwrap().permissions().mode();
            assert_eq!(mode & 0o077, 0);
        }
        symlink(t.0.join("other.db"), t.0.join("vault/link.md")).unwrap();
        t.fails(&["import", "test.db", "vault"]);
    }
}

#[test]
fn refresh_keeps_citation_provenance_and_detects_relative_path_changes() {
    let t = Fixture::new();
    t.write("A/Note.md", "[[Folder/X.md]] #old");
    t.write("A/Folder/X.md", "[[Y]]");
    t.write("Folder/X.md", "[[Other]]");
    t.write("Y.md", "text");
    t.write("Other.md", "text");
    t.import();
    let location = || t.ok(&["links", "test.db", "A/Note.md"])["links"][0]["path"].clone();
    let refresh = || t.ok(&["refresh", "test.db", "A/Note.md"]);
    assert_eq!(location(), "Folder/X.md");
    t.write("A/Note.md", "\n\nCite [[Folder/X.md]] #new");
    t.write("Y.md", "unobserved");
    assert_eq!(refresh()["index"], "incremental");
    assert_eq!(location(), "Folder/X.md");
    let reverse = t.ok(&["links", "test.db", "Folder/X.md"]);
    assert_eq!(
        reverse["backlinks"][0]["quote"],
        "Cite [[Folder/X.md]] #new"
    );
    assert_eq!(reverse["backlinks"][0]["line"], 3);
    assert_eq!(t.search("#new"), ["A/Note.md"]);
    assert!(t.search("#old").is_empty());
    assert!(t.search("unobserved").is_empty());
    t.write("A/Note.md", "Changed [ref](Folder/X.md)");
    assert_eq!(refresh()["index"], "incremental");
    assert_eq!(location(), "A/Folder/X.md");
    assert_eq!(refresh()["index"], "unchanged");
    t.write(
        "A/Note.md",
        "---\nalias: Something\n---\n[ref](Folder/X.md)",
    );
    assert_eq!(refresh()["index"], "full");
    assert_eq!(t.ok(&["verify", "test.db"])["revision"], 4);
    t.write("extra.md", "new");
    t.fails(&["refresh", "test.db", "extra.md"]);
    t.fails(&["refresh", "test.db", "../extra.md"]);
    t.fails(&["refresh", "test.db", "/extra.md"]);
    assert_eq!(t.import()["revision"], 5);
    assert_eq!(t.search("unobserved"), ["Y.md"]);
}

#[test]
fn oversized_and_nul_notes_leave_no_incomplete_target() {
    let t = Fixture::new();
    t.write("A.md", "\0not text");
    t.fails(&["import", "test.db", "vault"]);
    let f = fs::File::create(t.0.join("vault/A.md")).unwrap();
    f.set_len(4 * 1024 * 1024 + 1).unwrap();
    t.fails(&["import", "test.db", "vault"]);
    assert!(!t.0.join("test.db").exists());
}

#[test]
fn history_replays_backlinks_and_path_gaps_after_restoration() {
    let t = Fixture::new();
    t.write("Origin.md", "[[Old name]]");
    t.write("Target.md", "---\nalias: Old name\n---\nbody");
    t.import();
    // Both edits constitute a single revision. A target lookup must never
    // pair the old document with the new alias (or the reverse).
    t.write("Target.md", "---\nalias: New name\n---\nbody");
    t.write("Origin.md", "\nnew account [[New name]]");
    assert_eq!(t.import()["revision"], 2);
    fs::remove_file(t.0.join("vault/Origin.md")).unwrap();
    t.import();
    t.write("Origin.md", "An unrelated description");
    t.import();
    t.ok(&["export", "test.db", "backup.jsonl"]);
    t.ok(&["restore", "fresh.db", "backup.jsonl"]);
    let args = ["trace", "fresh.db", "Target.md", "Origin.md"];
    let at = |n: &str| {
        let mut a = args.to_vec();
        a.push(n);
        t.ok(&a)
    };
    let first = at("1");
    let second = at("2");
    assert_eq!(first["hops"][0]["line"], 1);
    assert_eq!(first["hops"][0]["source"], "Origin.md");
    assert_eq!(first["hops"][0]["quote"], "[[Old name]]");
    assert_eq!(second["hops"][0]["line"], 2);
    assert_eq!(second["hops"][0]["quote"], "new account [[New name]]");
    for n in ["0", "3", "5"] {
        let mut a = args.to_vec();
        a.push(n);
        t.fails(&a);
    }
    let last = t.ok(&args);
    assert_eq!(last, at("4"));
    assert!(last["hops"].is_null());
}

#[test]
fn neighborhood_limits_depth_quotes_and_never_re_resolves_ambiguous_edges() {
    let t = Fixture::new();
    let secret = "Ω".repeat(600);
    t.write(
        "A.md",
        format!("[[B]] private sentinel {secret}\n[[X]]\n[[A]]\n[[B]]"),
    );
    t.write("B.md", "[[C]]");
    t.write("C.md", "[[D]]");
    t.write("D.md", "not shown");
    t.write("Near/X.md", "[[A]]");
    t.write("Far/X.md", "unconnected");
    t.import();
    let bare = ["neighborhood", "test.db", "A.md"];
    let public = t.ok(&bare);
    assert!(public["truncated"].as_bool().unwrap());
    assert_eq!(public["format"], "brane.map.v1");
    let nodes = public["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), 4);
    assert_eq!(nodes[0]["id"], public["root"]);
    assert!(!nodes
        .iter()
        .any(|n| n["path"] == "D.md" || n["path"] == "Far/X.md"));
    let near = nodes.iter().find(|n| n["path"] == "Near/X.md").unwrap();
    let edges = public["edges"].as_array().unwrap();
    assert_eq!(edges.len(), 5);
    assert!(edges
        .iter()
        .all(|e| e.get("quote").is_none() && e["to"] != near["id"]));
    assert!(!public.to_string().contains("private sentinel"));
    let quoted = t.ok(&["neighborhood", "test.db", "A.md", "96", "--quotes"]);
    let line = quoted["edges"][0]["quote"].as_str().unwrap();
    assert!(line.contains("private sentinel"));
    assert_eq!(line.chars().count(), 500);
    assert!(line.ends_with('…'));
    let solo = t.ok(&["neighborhood", "test.db", "A.md", "1"]);
    assert_eq!(solo["nodes"].as_array().unwrap().len(), 1);
    assert_eq!(solo["edges"].as_array().unwrap().len(), 1);
    assert_eq!(solo["edges"][0]["to"], solo["root"]);
    for wrong in ["0", "97", "-1", "--anything"] {
        t.fails(&["neighborhood", "test.db", "A.md", wrong]);
    }
}

#[test]
fn neighborhood_retains_spanning_edges_behind_duplicate_links() {
    let t = Fixture::new();
    t.write("A.md", "[[B]]\n".repeat(400));
    t.write("B.md", "[[Z]]");
    t.write("C.md", "[[A]]");
    t.write("Z.md", "end");
    t.import();
    let result = t.ok(&["neighborhood", "test.db", "A.md"]);
    assert_eq!(result["truncated"], true);
    let edges = result["edges"].as_array().unwrap();
    assert_eq!(edges.len(), 384);
    assert_eq!(result["nodes"].as_array().unwrap().len(), 4);
    assert_eq!(edges[381]["line"], 382);
    assert_eq!(
        (edges[382]["from"].as_u64(), edges[382]["to"].as_u64()),
        (Some(2), Some(4))
    );
    assert_eq!(
        (edges[383]["from"].as_u64(), edges[383]["to"].as_u64()),
        (Some(3), Some(1))
    );
}

#[test]
fn neighborhood_exact_boundaries_and_invalid_import_arguments() {
    let t = Fixture::new();
    t.write("Start.md", "root");
    for index in 0..95 {
        t.write(&format!("Leaf-{index}.md"), "[[Start]]");
    }
    t.import();
    let at = t.ok(&["neighborhood", "test.db", "Start.md"]);
    assert_eq!(at["nodes"].as_array().unwrap().len(), 96);
    assert_eq!(at["truncated"], false);
    t.write("Leaf-95.md", "[[Start]]");
    t.import();
    let over = t.ok(&["neighborhood", "test.db", "Start.md"]);
    assert_eq!(over["nodes"].as_array().unwrap().len(), 96);
    assert_eq!(over["truncated"], true);
    t.fails(&["import", "test.db"]);
    t.fails(&["import", "test.db", "vault", "--rebind", "unexpected"]);
    t.fails(&["show", "test.db", "Start.md", "3"]);
    t.fails(&["show", "test.db", "Start.md", "0"]);
}

#[test]
fn committed_name_keys_match_full_reconstruction_when_multiple_sources_retarget() {
    let t = Fixture::new();
    for (path, body) in [
        ("Root.md", "---\naliases: [Echo, Echo, root, Ω]\n---"),
        ("Other.md", "---\naliases: [Root.md, Echo, Note]\n---"),
        ("A/Root.md", "local"),
        (
            "A/Blue sky.md",
            "---\naliases: [Blue sky, Azure, AZURE]\n---",
        ),
        ("B/Ω.md", "local"),
        ("B/Ω.md.md", "different"),
        ("A/Note.md", "start"),
        ("B/Note.md", "start"),
    ] {
        t.write(path, body);
    }
    t.import();
    let links = |path| t.ok(&["links", "test.db", path])["links"].clone();
    t.write("A/Note.md", "[[Root]] [[Echo]] [[Azure]] [[Ω]] [[#Section]] [[Missing]]\n[ref](Blue%20sky.md#Here) [[/Root.md]] [[../Other]]");
    t.write(
        "B/Note.md",
        "[[Root.md]] [[Ω]] [[Ω.md]] [[Note]] [[Azure]] [[%CE%A9]] [[Echo#p1]]",
    );
    assert_eq!(t.import()["index"], "incremental");
    let a = links("A/Note.md");
    let b = links("B/Note.md");
    assert_eq!(a[0]["path"], "A/Root.md");
    assert_eq!(a[1]["candidates"], 2);
    assert!(a[1]["path"].is_null());
    assert_eq!(a[2]["path"], "A/Blue sky.md");
    assert_eq!(a[3]["candidates"], 2);
    assert_eq!(a[4]["path"], "A/Note.md");
    assert_eq!(a[5]["candidates"], 0);
    assert_eq!(a[6]["path"], "A/Blue sky.md");
    assert_eq!(a[7]["path"], "Root.md");
    assert_eq!(a[8]["path"], "Other.md");
    // Two real Root.md files outrank the third note's identically named alias.
    assert_eq!(b[0]["candidates"], 2);
    assert!(b[0]["path"].is_null());
    assert_eq!(b[1]["path"], "B/Ω.md");
    assert_eq!(b[2]["path"], "B/Ω.md");
    assert_eq!(b[3]["path"], "B/Note.md");
    assert_eq!(b[4]["path"], "A/Blue sky.md");
    assert_eq!(b[5]["path"], "B/Ω.md");
    assert_eq!(b[6]["candidates"], 2);
    t.ok(&["verify", "test.db"]);
    t.ok(&["rebuild", "test.db"]);
    assert_eq!(links("A/Note.md"), a);
    assert_eq!(links("B/Note.md"), b);
}

#[test]
fn repeated_sql_retargets_match_fresh_rust_vault() {
    let t = Fixture::new();
    let mut files = Vec::new();
    for group in 0..5 {
        for n in 0..12 {
            let path = format!("Box{group}/D{n}.md");
            let text = format!("---\naliases: [friend{group}, alt{group}-{n}, D{n}]\n---\n");
            t.write(&path, &text);
            files.push(File { path, text });
        }
    }
    let path = "Box0/Test.md";
    t.write(path, "start");
    files.push(File {
        path: path.into(),
        text: "start".into(),
    });
    t.import();
    let id = files.len() - 1;
    for rev in 0..24 {
        let mut body = format!("# Pass {rev}\n");
        for k in 0..24 {
            let n = (rev * 13 + k) % 14;
            let group = (rev * 11 + k * 3) % 6;
            body += &match (rev + k) % 8 {
                0 => format!("[[alt{group}-{n}]]"),
                1 => format!("[[D{n}]]"),
                2 => format!("[[Box{group}/D{n}#topic]]"),
                3 => format!("[X](../Box{group}/D{n}.md)"),
                4 => format!("[[friend{group}]]"),
                5 => format!("[[/Box{group}/D{n}]]"),
                6 => format!("[[D{n}.md]]"),
                _ => "[[#me]]".to_owned(),
            };
            body += "\n";
        }
        t.write(path, &body);
        files[id].text = body;
        let fresh = Vault::new(files.clone());
        assert_eq!(t.ok(&["refresh", "test.db", path])["index"], "incremental");
        let stored = t.ok(&["links", "test.db", path]);
        let links = stored["links"].as_array().unwrap();
        assert_eq!(links.len(), 24);
        for (link, row) in fresh.links(id).iter().zip(links) {
            let chosen = match link.matches.as_slice() {
                [k] => json!(files[*k].path),
                _ => Value::Null,
            };
            assert_eq!(row["candidates"], link.matches.len());
            assert_eq!(row["path"], chosen);
            assert_eq!(row["line"], link.line);
            assert_eq!(row["quote"], link.quote);
        }
    }
    t.ok(&["verify", "test.db"]);
}

fn equivalent_trace(t: &Fixture, source: &str, target: &str, rev: &str, method: &str) {
    let plain = t.ok(&["trace", "test.db", source, target, rev]);
    let mut fast = t.ok(&["trace", "test.db", source, target, rev, "--indexed"]);
    assert_eq!(fast["method"], method);
    fast.as_object_mut().unwrap().remove("method");
    assert_eq!(fast, plain, "{source} -> {target} at {rev}");
}

#[test]
fn selected_history_handles_reversed_routes_absent_links_ties_and_local_overrides() {
    let t = Fixture::new();
    t.write("Start.md", "no outgoing links");
    t.write("A.md", "[[Start]]\n\n[[Goal]] old A");
    t.write("B.md", "[[Start]]\n\n[[Goal]] old B");
    t.write("Goal.md", "destination");
    t.write("X/Path.md", "local");
    t.write("X/Place/Path.md", "closer");
    t.write("Place/Path.md", "root");
    t.write("X/Ref.md", "[old](Place/Path.md)");
    t.import();
    t.write("Start.md", "new [[Goal]]");
    t.write("A.md", "broken [[missing]]");
    t.write("B.md", "[[Start]]\n[[Goal]] changed");
    t.write("X/Ref.md", "[[Place/Path.md]]\n[[Path]]");
    t.import();
    t.write("A.md", "[[Start]]");
    t.import();
    let db_before = fs::read(t.0.join("test.db")).unwrap();
    for (from, to) in [
        ("Start.md", "Goal.md"),
        ("Goal.md", "Start.md"),
        ("A.md", "Goal.md"),
        ("X/Ref.md", "X/Place/Path.md"),
        ("X/Ref.md", "Place/Path.md"),
        ("Goal.md", "X/Ref.md"),
        ("X/Ref.md", "X/Ref.md"),
    ] {
        equivalent_trace(&t, from, to, "1", "overlay");
        equivalent_trace(&t, from, to, "2", "overlay");
        equivalent_trace(&t, from, to, "3", "current");
    }
    assert_eq!(fs::read(t.0.join("test.db")).unwrap(), db_before);
    t.fails(&["trace", "test.db", "Goal.md", "Start.md", "1", "--typo"]);
    t.fails(&["trace", "test.db", "Goal.md", "Start.md", "0", "--indexed"]);
    t.fails(&["trace", "test.db", "Goal.md", "Start.md", "4", "--indexed"]);
}

#[test]
fn overlay_refuses_to_guess_across_alias_inventory_or_large_changes() {
    let t = Fixture::new();
    t.write("A.md", "[[London]]");
    t.write("B.md", "---\naliases: [London]\n---\n");
    t.write("C.md", "a different city");
    t.import();
    t.write("C.md", "---\naliases: [London]\n---\n");
    t.import();
    equivalent_trace(&t, "A.md", "B.md", "1", "replay");
    t.write("D.md", "[[B]]");
    t.import();
    equivalent_trace(&t, "A.md", "B.md", "2", "replay");
    fs::remove_file(t.0.join("vault/C.md")).unwrap();
    t.import();
    equivalent_trace(&t, "A.md", "C.md", "3", "replay");
    for n in 0..65 {
        t.write(&format!("r{n}.md"), "before")
    }
    t.import();
    for n in 0..65 {
        t.write(&format!("r{n}.md"), "after")
    }
    t.import();
    equivalent_trace(&t, "A.md", "B.md", "5", "replay");
}

#[test]
fn overlay_prefers_earlier_path_even_if_created_later() {
    let t = Fixture::new();
    t.write("Start.md", "start");
    t.write("Goal.md", "goal");
    t.write("Z.md", "[[Start]] and [[Goal]]");
    t.import();
    t.write("A.md", "[[Start]] and [[Goal]]");
    t.import();
    t.write("A.md", "gone");
    t.import();
    equivalent_trace(&t, "Start.md", "Goal.md", "2", "overlay");
    let result = t.ok(&["trace", "test.db", "Start.md", "Goal.md", "2", "--indexed"]);
    assert_eq!(result["hops"][0]["to"], "A.md");
    equivalent_trace(&t, "Goal.md", "Start.md", "2", "overlay");
}

#[test]
fn overlay_replays_when_repeated_links_would_fill_temp_tables() {
    let t = Fixture::new();
    t.write("A.md", "[[B]]\n".repeat(16_385));
    t.write("B.md", "singleton");
    t.import();
    t.write("A.md", "no links");
    t.import();
    equivalent_trace(&t, "A.md", "B.md", "1", "replay");
}

#[test]
fn grouped_updates_have_one_cut_and_skip_unlisted_siblings() {
    let t = Fixture::new();
    t.write("A.md", "first [[B]] #past");
    t.write("B.md", "second [[C]]");
    t.write("C.md", "original");
    t.write("D.md", "left alone");
    t.import();
    t.write("A.md", "new [[C]] #current");
    t.write("B.md", "return [[A]]");
    t.write("D.md", "ignored");
    let args = ["refresh-many", "test.db", "B.md", "C.md", "A.md"];
    let x = t.ok(&args);
    assert_eq!(
        x,
        json!({"ids":[2,3,1],"updated":2,"unchanged":1,"index":"incremental","revision":2})
    );
    assert_eq!(t.ok(&["show", "test.db", "D.md"])["body"], "left alone");
    assert_eq!(
        t.ok(&["trace", "test.db", "A.md", "C.md"])["hops"][0]["quote"],
        "new [[C]] #current"
    );
    assert_eq!(
        t.ok(&["trace", "test.db", "B.md", "C.md"])["hops"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    equivalent_trace(&t, "A.md", "C.md", "1", "overlay");
    let no = t.ok(&args);
    assert_eq!(no["revision"], 2);
    assert_eq!(no["updated"], 0);
    assert_eq!(no["index"], "unchanged");
    t.write("A.md", "[[star]]");
    t.write("C.md", "---\naliases: [star]\n---\n");
    let changed = t.ok(&args);
    assert_eq!(changed["index"], "full");
    assert_eq!(changed["revision"], 3);
    assert_eq!(
        t.ok(&["trace", "test.db", "A.md", "C.md"])["hops"][0]["quote"],
        "[[star]]"
    );
    equivalent_trace(&t, "A.md", "C.md", "1", "replay");
    t.ok(&["verify", "test.db"]);
    assert_eq!(t.import()["updated"], 1);
}

#[test]
fn grouped_update_failure_is_atomic_even_after_first_event() {
    let t = Fixture::new();
    t.write("A.md", "v1");
    t.write("B.md", "valid");
    t.import();
    t.ok(&["export", "test.db", "before.jsonl"]);
    t.write("A.md", "v2");
    t.write("B.md", [0xff]);
    t.write("C.md", "untracked");
    for second in ["B.md", "C.md", "A.md", "missing.md", "../escape.md"] {
        t.fails(&["refresh-many", "test.db", "A.md", second]);
    }
    t.fails(&["refresh-many", "test.db"]);
    let mut over = vec!["refresh-many", "test.db"];
    over.extend(["A.md"; 65]);
    t.fails(&over);
    t.ok(&["export", "test.db", "after.jsonl"]);
    assert_eq!(
        fs::read(t.0.join("before.jsonl")).unwrap(),
        fs::read(t.0.join("after.jsonl")).unwrap()
    );
    assert_eq!(t.ok(&["verify", "test.db"])["revision"], 1);
}

#[test]
fn search_at_matches_native_pages_across_edits_revivals_and_restore() {
    let t = Fixture::new();
    let data = [
        (
            "A.md",
            "\u{feff}---\r\ntags: [Old, Air/North]\r\n---\r\nBlue sky 1911 `#sample` #Sea",
        ),
        (
            "M/Blue sky.md",
            "Old edition #Old #Air/North\n\nO'Neil 🌛si",
        ),
        ("Plan.md", "blue sky #Old #Δοκιμή İSTANBUL"),
        ("Z/BLUE.md", "newer #Cømpønent/foo"),
        ("東京/東京.md", "HÉLLØ Blue 🌛signal #Air/West"),
    ];
    let baseline = Vault::new(
        data.iter()
            .map(|&(path, text)| {
                t.write(path, text);
                File {
                    path: path.into(),
                    text: text.into(),
                }
            })
            .collect(),
    );
    assert_eq!(t.import()["revision"], 1);
    let queries = [
        "",
        "   ",
        "#",
        "path:",
        "blue",
        "Blue sky",
        "path:blue #OLD #air/n",
        "1911",
        "1912",
        "revived",
        "path:東京",
        "#ΔΟΚΙΜΉ",
        "HéLL",
        "i\u{307}st",
        "#CØm",
        "O'Neil",
        "#sample",
        "🌛si",
        "\u{feff}",
        "path:m/ #o 🌛si",
    ];
    let expected = queries.map(|q| {
        let expected: Vec<_> = baseline
            .search(q)
            .into_iter()
            .map(|i| json!({"id": i+1, "path":baseline.files[i].path}))
            .collect();
        let current = t.ok(&["search", "test.db", q]);
        assert_eq!(current["hits"], json!(expected), "{q:?}");
        let latest = t.ok(&["search-at", "test.db", "1", q]);
        assert_eq!(
            latest,
            json!({"revision":1,"method":"current-index",
            "hits":expected,"more":false,"offset":0}),
            "{q:?}"
        );
        expected
    });
    t.write("A.md", "1912 #Current");
    t.write("0/New.md", "added later #Air/North");
    fs::remove_file(t.0.join("vault/M/Blue sky.md")).unwrap();
    assert_eq!(t.import()["revision"], 2);
    let gap = t.ok(&["search", "test.db", ""]);
    assert_eq!(gap["hits"][0], json!({"id":6,"path":"0/New.md"}));
    t.write("M/Blue sky.md", "revived #Current");
    assert_eq!(t.import()["revived"], 1);
    t.ok(&["export", "test.db", "backup.jsonl"]);
    t.ok(&["restore", "copy.db", "backup.jsonl"]);
    let copy = t.0.join("copy.db");
    let before = fs::read(&copy).unwrap();
    for (q, hits) in queries.into_iter().zip(&expected) {
        let at = t.ok(&["search-at", "copy.db", "1", q]);
        assert_eq!(
            at,
            json!({"revision":1,"method":"historical-scan","hits":hits,
            "more":false,"offset":0}),
            "{q:?}"
        );
        let overlay = t.ok(&["search-at", "copy.db", "1", q, "--indexed"]);
        assert_eq!(
            overlay,
            json!({"revision":1,"method":"historical-overlay","hits":hits,
            "more":false,"offset":0}),
            "{q:?}"
        );
    }
    // Cross the boundary between higher-ranked path hits and body matches.
    for (q, hits) in queries
        .into_iter()
        .zip(&expected)
        .filter(|(q, _)| matches!(*q, "" | "blue"))
    {
        for offset in 0..=hits.len() + 1 {
            let rows: Vec<_> = hits.iter().skip(offset).take(2).collect();
            let at = t.ok(&["search-at", "copy.db", "1", q, "2", &offset.to_string()]);
            assert_eq!(
                at,
                json!({"revision":1,"method":"historical-scan","hits":rows,
                "more":hits.len()>offset+2,"offset":offset}),
                "{q:?} at {offset}"
            );
        }
    }
    assert_eq!(
        t.ok(&["search-at", "copy.db", "2", ""])["hits"],
        gap["hits"]
    );
    assert_eq!(
        t.ok(&["search-at", "copy.db", "2", "path:sky"])["hits"],
        json!([])
    );
    assert_eq!(
        t.ok(&["search-at", "copy.db", "2", "", "--indexed"])["hits"],
        gap["hits"]
    );
    assert_eq!(
        t.ok(&["search-at", "copy.db", "2", "revived", "--indexed"])["hits"],
        json!([])
    );
    assert_eq!(
        t.ok(&["search-at", "copy.db", "2", "1911"])["hits"],
        json!([])
    );
    assert_eq!(
        t.ok(&["search-at", "copy.db", "2", "1912"])["hits"],
        json!([{"id":1,"path":"A.md"}])
    );
    assert_eq!(
        t.ok(&["search-at", "copy.db", "3", "revived"])["hits"],
        json!([{"id":2,"path":"M/Blue sky.md"}])
    );
    assert_eq!(
        t.ok(&["search-at", "copy.db", "3", "", "2", "1"])["hits"],
        t.ok(&["search", "copy.db", "", "2", "1"])["hits"]
    );
    assert_eq!(before, fs::read(copy).unwrap());
}

#[test]
fn search_at_bounds_and_invalid_revisions() {
    let t = Fixture::new();
    t.write("Only.md", "first");
    t.import();
    t.write("Only.md", "second");
    t.import();
    t.fails(&["search-at", "test.db"]);
    t.fails(&["search-at", "test.db", "1"]);
    for rev in ["-1", "0", "3", "first", "9223372036854775808"] {
        t.fails(&["search-at", "test.db", rev, ""]);
        t.fails(&["search-at", "test.db", rev, "", "--indexed"]);
    }
    for rev in ["1", "2"] {
        t.fails(&["search-at", "test.db", rev, "", "--indexed", "1"]);
        t.fails(&["search-at", "test.db", rev, "", "--indexed", "--indexed"]);
        t.fails(&["search-at", "test.db", rev, "", "1001", "--indexed"]);
        t.fails(&["search-at", "test.db", rev, "", "10", "-1", "--indexed"]);
        t.fails(&["search-at", "test.db", rev, &"a ".repeat(65), "--indexed"]);
        t.fails(&["search-at", "test.db", rev, "", "0"]);
        t.fails(&["search-at", "test.db", rev, "", "1001"]);
        t.fails(&["search-at", "test.db", rev, "", "10", "-1"]);
        t.fails(&["search-at", "test.db", rev, "", "10", "0", "extra"]);
        t.fails(&["search-at", "test.db", rev, &"é".repeat(2049)]);
        t.fails(&["search-at", "test.db", rev, &"a ".repeat(65)]);
        let last = t.ok(&[
            "search-at",
            "test.db",
            rev,
            "",
            "1000",
            "9223372036854775807",
        ]);
        assert_eq!(last["offset"], i64::MAX);
        assert_eq!(last["hits"], json!([]));
        assert_eq!(last["more"], false);
    }
}

fn compare_search(t: &Fixture, rev: &str, q: &str, limit: i64, offset: i64, method: &str) {
    let (l, o) = (limit.to_string(), offset.to_string());
    let mut expected = t.ok(&["search-at", "test.db", rev, q, &l, &o]);
    expected["method"] = json!(method);
    let indexed = t.ok(&["search-at", "test.db", rev, q, &l, &o, "--indexed"]);
    assert_eq!(
        indexed, expected,
        "rev={rev}, q={q:?}, limit={limit}, offset={offset}"
    );
}

#[test]
fn indexed_search_merges_ranked_pages_with_64_changed_paths_and_falls_back_at_65() {
    let t = Fixture::new();
    let path = |i: usize| {
        let name = if i % 5 == 0 { "Signal" } else { "Other" };
        format!("Entries/{i:03}-{name}.md")
    };
    for i in 0..140 {
        t.write(
            &path(i),
            format!("---\naliases: [Earlier {i}]\n---\nSignal #Past/Day café {i}"),
        );
    }
    t.import();
    // Exactly 64 IDs change. Some no longer exist, some still match in the
    // current index, and others change their searchable text and aliases.
    for i in (0..128).step_by(2) {
        let name = path(i);
        match i % 6 {
            0 => fs::remove_file(t.0.join("vault").join(name)).unwrap(),
            2 => t.write(&name, "---\naliases: [Later]\n---\nCurrent #Today"),
            _ => t.write(&name, "same signal #Today"),
        }
    }
    assert_eq!(t.import()["revision"], 2);
    let before = fs::read(t.0.join("test.db")).unwrap();
    for offset in [
        0,
        1,
        25,
        26,
        27,
        28,
        40,
        63,
        64,
        65,
        91,
        132,
        136,
        137,
        138,
        139,
        140,
        141,
        i64::MAX,
    ] {
        compare_search(&t, "1", "signal", 3, offset, "historical-overlay");
    }
    for q in [
        "",
        "path:Entries #Past/d CAFÉ",
        "earlier",
        "later",
        "#today",
        "none",
        "--indexed",
    ] {
        compare_search(&t, "1", q, 7, 82, "historical-overlay");
        compare_search(&t, "1", q, 1000, 0, "historical-overlay");
    }
    compare_search(&t, "2", "signal", 10, 14, "current-index");
    assert_eq!(before, fs::read(t.0.join("test.db")).unwrap());
    t.write("0-Added.md", "new signal");
    assert_eq!(t.import()["revision"], 3);
    compare_search(&t, "1", "signal", 4, 73, "historical-scan");
    compare_search(&t, "2", "signal", 3, 2, "historical-overlay");
}
