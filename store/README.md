# Brane Store · native developer preview

Import Markdown, close the program, then search or follow links without opening the original folder again. Each changed import adds one local revision. Revisit a previous account with its original wording, citations and aliases. The standalone browser does not open the SQLite database. The [native Mac reader](../archive/README.md) opens a closed, verified database directly. The standalone browser can open a bounded map export.

**Use disposable or approved local material.** The database and exports contain unencrypted text, including earlier and removed notes. Deleting a source does not erase archived copies. A database also contains the canonical source directory. Keep it outside the vault, Git, shared directories and sync services. Exports omit that binding but retain every imported path and body. Inspect before sharing. Use trusted local databases and private, stable directories.

Search follows the [shared phrase and filter rules](../SEARCH.md). To pass quotes through a shell, enclose the whole query in single quotes.

## Try the two editions

Requires Rust 1.85 or later, a linker, SQLite with FTS5 and the case-sensitive trigram tokenizer, and Python 3 for the example. Atomic output creation uses macOS renamex_np or Linux renameat2 with no replacement. The host filesystem must support this and directory sync. The build uses the same locked Rust dependency set as the Brane engine and links to the operating system's SQLite. Tested on Apple Silicon. Run these commands in the store directory, with the normal Cargo target location.

```sh
cargo build --locked --release
BIN=target/release/brane-store
python3 demo.py "$BIN" ./walkthrough
"$BIN" trace walkthrough/demo.db Opening.md Bridge.md 1
"$BIN" trace walkthrough/demo.db Opening.md Bridge.md 2
"$BIN" history walkthrough/demo.db Bridge.md
"$BIN" search-at walkthrough/demo.db 1 '1911'
"$BIN" search-at walkthrough/demo.db 2 '' 10 0
"$BIN" neighborhood walkthrough/demo.db Opening.md 96 --quotes
python3 read_snapshot.py walkthrough/saltglass.jsonl --path Bridge.md --revision 1
```

The example requires a new destination. It uses the first two public records of the fictional [Saltglass guide](../examples/history/archive.json). In the first import the path crosses the 1926 guide, page 37, which reports 1911. In the second it crosses the 1954 guide, page 44, which reports 1912. Both source notes remain. The example changes the bridge note's reference to the most recently catalogued guide. It makes no judgment about which account is correct.

In the offline Brane preview, press ⌘ P or Ctrl P and choose **Explore an index map**. The built-in example is checked against this exact two-edition export. Choose **Open map** for another file. This view only contains a small part of the resolved graph. It preserves direction and citations even if the other notes are missing. It never changes the open vault.

If you have a portable snapshot and the compiled CLI only, run `brane-store restore local.db saltglass.jsonl`, then use `local.db` for both trace commands. No model, account, server or access to the original folder is required.

## Bring a Markdown collection

```sh
"$BIN" import study.db ../demo
"$BIN" stats study.db
"$BIN" search study.db 'path:research #radio' 25 0
"$BIN" links study.db 'Research/The ninth signal.md'
"$BIN" trace study.db 'Research/The ninth signal.md' 'People/Eli Voss.md'
"$BIN" show study.db 'Research/The ninth signal.md' 1
"$BIN" verify study.db
"$BIN" export study.db first-backup.jsonl
"$BIN" restore recovered.db first-backup.jsonl
```

Commands emit one JSON object. Failures exit nonzero. Quote names containing spaces. Note arguments are exact, case-sensitive, slash-separated paths including the extension.

| Operation | Contract |
|---|---|
| `import DB FOLDER` | Read the entire folder. Compare actual text even when size and timestamp match. One transaction covers all changes, derived edges, tags and search data. An identical scan adds no revision. Omitting a path from a later import records a removal. An empty scan is refused. |
| `import DB FOLDER --rebind` | Deliberately attach a restored database or replace the original root. First check the folder is complete. Anything missing is recorded as removed. |
| `refresh DB PATH.md` | Recheck only one existing file in the bound tree. Does not detect changed siblings. Use a full import for additions, removals or renames. |
| `refresh-many DB A.md B.md ...` | Check 1 to 64 distinct existing paths, at most 16 MiB combined, atomically. Assign a single revision to all changed notes. A failure rolls back the entire group. Unlisted siblings stay at the last imported revision. Output IDs follow input order. A no-op keeps the previous revision. |
| `stats DB` | Count active notes, all known paths, revisions, observations, tags and resolved, ambiguous or missing link occurrences. |
| `search DB QUERY [LIMIT [OFFSET]]` | Return a page of paths and stable IDs, with a more-results flag. Defaults to 50 rows, maximum 1,000. Queries accept up to 64 terms and 4,096 bytes. Combine literal substrings, tag prefixes and path filters as in Brane. |
| `search-at DB REV QUERY [LIMIT [OFFSET]] [--indexed]` | Search one existing import revision using the same filters, page limits and ordering. Use `''` as the query to browse paths. The JSON includes `revision`, `method`, `hits` (ID and path), a zero-based `offset` and `more`. Add `--indexed` last to opt into faster recent searches on a verified local database. |
| `neighborhood DB PATH.md [LIMIT] [--quotes]` | Export a two-hop JSON graph. The root counts towards the limit of 96 nodes and the default is 96. Source excerpts are opt-in. Even the default includes file names and should be treated as private. |
| `links DB PATH.md` | Current links and backlinks. A target with zero or multiple candidate files has no resolved destination. |
| `trace DB FROM.md TO.md [REV [--indexed]]` | Return the shortest path through resolved links and backlinks. Each hop retains the actual source file, one-based line and quote. Disconnected endpoints give null hops. Equal endpoints give an empty list. A missing endpoint is an error. An explicit revision reconstructs that import from historical Markdown by default. Add `--indexed` after REV on a verified database to opt into the fast path described below. |
| `history DB PATH.md` | Changes to one path, including removals and reappearances. |
| `show DB PATH.md [REV]` | Return the last observation on or before the requested revision, including the revision in which it changed. A null body is a removal. Unknown revisions and paths not yet observed are errors. |
| `verify DB` | Check SQLite and FTS5 integrity, history checksums and live indexes against a fresh Rust parse. Requires write access for the FTS5 integrity command. |
| `rebuild DB` | Atomically rebuild disposable search and graph tables, then verify. This cannot repair corrupt original records. |
| `export DB NEW.jsonl` | Verify and stream all Markdown history to a new file outside the source folder. This also works when derived index tables are missing. |
| `restore NEW_DB FILE.jsonl` | Validate the complete snapshot, rebuild and verify in a private staging file. Publish locally only after success. No source binding is inherited. |

## What a revision means

A revision is an atomic import of one or more changes. Its observation time is Unix seconds at ingestion. Two imports in one second have distinct sequence numbers. This clock records when the local database learned something. It cannot establish a publication date, historical event date, or the instant a file was edited. Saving multiple times between imports records only the observed version.

Each exact path receives a positive ID that survives edits, removals and reappearances. A rename adds a new ID and tombstones the old path. The engine does not guess that two similar texts are the same work. IDs belong to a particular archive and survive export and restoration. A fresh scan into a different database does not preserve another database's history.

### Search an earlier revision

Try `search-at study.db 1 'path:research #radio signal' 25 0` to require all three conditions. The path must contain `research`, a tag must begin with `radio`, and the path or text must contain `signal`. Matching uses Unicode lowercase. Paths containing the entire query rank first. Each group follows case-sensitive path order. If `more` is true, add the page size to the offset and keep the revision fixed. Open a hit with `show DB PATH.md REV` using that same revision to see its original wording.

At the latest revision, `method` is `current-index`. It uses the same derived tables as current search. Earlier revisions default to `historical-scan`. This read-only scan checks event counts and parent paths through the selected revision and verifies the checksum of each path’s last observation at that point, including removals. It works independently of the current search index. A path first seen later, or removed at the selected revision, is absent.

The independent scan keeps one note and the result page in memory plus SQLite buffers and parser workspace. An empty query walks the ordered paths once. Other queries walk them twice to preserve rank without sorting every hit. Each selected body is read once and only tag filters require Markdown parsing. Every page still scans the revision, even a page with a single hit. Large histories can take time.

For a verified database, try `search-at study.db 1 'path:research #radio signal' 25 0 --indexed`. A result marked `historical-overlay` excludes every path touched since that revision from the live search, rechecks each changed path's earlier text and tags, then merges its matches with one window of unchanged results. This handles additions, removals, revivals and alias edits. With K matching earlier documents, the query requests at most K extra live hits plus one lookahead for `more`. Broad queries and deep offsets can still require substantial SQLite work.

If there were more than 512 later events, more than 64 changed paths or more than 8 MiB of earlier text to examine, the command returns to `historical-scan`. It also scans if a required search table is absent. The fast method checks membership counts for the selected revision and each later revision, plus checksums of the earlier observations it reuses. It trusts the current index for unchanged documents and assumes older history was verified. Run `verify` separately for a complete audit, including dangling event IDs and stale derived rows. Neither search method changes the database.

A hard interruption can leave hidden `.brane-*` staging files and their journals in the new database’s directory. They can contain earlier text. Keep the entire directory private. Successful creation uses an exclusive rename. If the requested destination is absent, retry restoration from the original snapshot. If present, verify it before relying on it. The recovery tests kill only their own child processes while staging and while updating a disposable database. Physical power loss remains untested.

## How the index works

- The notes, revisions and events tables retain the authoritative paths and full text. A per-event CRC-32 covers the ID, revision, timestamp, path, presence and body. Each revision records its expected number of changes. Verification and export reject missing members and duplicate consecutive observations. CRCs catch accidental damage. They cannot authenticate an author or resist deliberate replacement.
- Current Markdown is parsed by the parent Rust vault. The FTS5 index narrows substring searches using trigrams. Exact matching, path ranking and tag-prefix comparisons determine the returned paths. Short terms and broad filters can require scanning most rows.
- On ordinary edits only changed notes are parsed and their search and tag entries replaced. Existing link resolutions can be reused when target order, relative-link mode and aliases stay identical. The citation lines and quotes are always refreshed.
- A changed link probes the stored name index using the same Rust path rules as a full import. Each probe keeps the match count, giving literal filenames priority over aliases. Changed aliases, path additions and removals trigger a full index rebuild so previously unrelated links can become ambiguous or resolve again.
- The current Trace walks indexed SQLite edges without loading every note. It visits outgoing links in document order, then incoming ones in source-path order, as in the native Rust engine. Historical Trace recreates an in-memory Rust vault for the requested revision. This keeps later aliases and revisions out of old routes.
- After running `verify`, you can try `trace study.db A.md B.md 1 --indexed`. The result includes a `method` field. `current` uses the live revision. `overlay` reconstructs the earlier edges for up to 64 changed documents, 512 events, 16,384 link occurrences, 8 MiB of quoted passages and 8 MiB of earlier Markdown in a temporary in-memory view. It reuses the live index only if paths and aliases agree at the two endpoints. Missing documents, alias differences or larger changes choose `replay` automatically. The fast option trusts the current derived index, as current Trace does. Use the default replay for an independent historical result. Neither approach authenticates an untrusted database. The query never rewrites the main database.
- Import accepts regular UTF-8 Markdown files up to 4 MiB per note. BOM and CRLF survive round trips. Hidden entries and non-Markdown files are skipped. Visible symlinks, NUL content, control characters in names, backslashes, colons, paths over 4,096 bytes and invalid UTF-8 fail closed. This prototype does not store media files or derived music credits.
- Rebuild, verify, first import, restore and historical Trace need enough memory for a complete active Markdown vault. Unchanged scans still read every file. Import checks for path-set changes and changes while reading, but a live directory is not an atomic filesystem snapshot. Close external editors or take a stable copy when consistency matters.
- SQLite serializes writers. A reader may see the last committed revision while an import proceeds. Staged output is installed by exclusive rename. A force-quit during initial creation can leave a private staging file starting with .brane-. If directory sync fails after installation, check the destination before trying again. Existing databases recover via SQLite's rollback journal. After an interruption run verify with write access before reopening read-only. Keep separate backups and test restoring them.
- Review the small native SQLite boundary in [src/sqlite.rs](src/sqlite.rs) before embedding it into another application. There is no network service, model integration, automatic watcher or automatic schema migration in this preview. The database schema is version 2. To read a prototype schema 1 database, export it using the matching earlier CLI and restore its JSONL into a new database with this version.

## Bounded graph exchange

The neighborhood command emits one `brane.map.v1` object with an integer revision, root ID, a nodes array of positive IDs and relative paths, an edges array, and a boolean truncated flag. IDs and line numbers fit in a safe JavaScript integer. Each edge carries a source ID in `from`, destination ID in `to`, and a one-based citation `line`. Direction follows the original link. A reverse traversal never swaps the author of the citation.

The graph visits outgoing occurrences in document order and backlinks in stable source ID and link order. It includes associated resolved edges among selected nodes, including repeats and self-links. Ambiguous and missing links remain visible in the links command only. They cannot become resolved by omitting another file from a small export.

At most 385 rows per direction are returned by SQL per visited node. The emitter reserves edges that discovered new nodes before enforcing the cap of 384 resolved occurrences. If any resolved occurrence exceeds the node, depth or edge budget, truncated is true. A high-degree note with many repetitions can therefore fill the edge budget before the node limit is reached. Each output is a single read transaction. The graph represents the current revision only.

With `--quotes` each edge includes a quote. The parser retains at most 500 Unicode scalar values from its line. At that boundary the exporter keeps 499 and adds an ellipsis. Without the flag, there is no quote field. Do not embed raw output in HTML or interpret paths and quotes as markup.

## Portable snapshot

A UTF-8 JSON Lines file starts with the exact line `{"format":"brane.markdown.v1"}`. Every line ends in LF, including the last. Event objects carry `revision`, `observed`, `id`, `path` and `body`. The body is the exact text or an explicit JSON null on removal. Revisions increase consecutively from 1. Within each revision, events have ascending IDs and a shared observation time. New IDs are consecutive from 1 and keep their original path. Repeating the preceding body for the same ID is invalid.

The trailer has an integer `events` count and `crc32`, eight lowercase hex digits computed over every preceding byte, including the header and LF delimiters. [read_snapshot.py](read_snapshot.py) verifies this in a separate implementation using only Python's standard library. It also returns a SHA-256 digest of the complete file. Store that digest separately if it is needed for later comparison. The reference reader never writes archived paths to disk.

## Verify and measure

```sh
cargo test --locked --release
python3 tests/recovery.py "$BIN"
python3 benchmark.py "$BIN" --cases 100 --groups
```

The tests compare search order and shortest paths directly to a freshly parsed Rust vault. They cover same-timestamp edits, historical backlinks, alias changes, relative Markdown links and recovery after deletion. The Python recovery test uses newly generated temporary data, deliberately damages indexes and old records, and terminates its own disposable import process while the rollback journal is open. It exercises process interruption, not physical power loss.

The benchmark creates 60 synthetic tickets per case. The optional `--groups` phase alternates 32 individual CLI processes and one 32-note group on the same notes. Source writes are outside timing, and each changed file gets a different citation. Separate refreshes create 32 revisions. The group creates one. The initial observation and the raw measurements are included separately. Each measured operation includes a fresh CLI process, SQLite work and JSON output. Search returns only the first 50 results. The benchmark checks search results, a two-hop route, changed links, older text and byte-identical export after restoration. Set BRANE_TEST_TMPDIR to a private scratch directory with sufficient free space for the files, two databases and snapshots. Benchmarking 1,000 cases creates 61,000 files.

## Compress an export

The optional Python helper streams a standard gzip file and checks the uncompressed history with the independent reader. The pack step reads back the compressed result before making the output visible. Unpack checks the written file again. Keep the printed uncompressed SHA-256 separately. Pass it with `--expect-sha256` when recovering. A checksum inside an untrusted archive cannot establish authorship.

```sh
python3 pack_snapshot.py pack walkthrough/saltglass.jsonl example.jsonl.gz
python3 pack_snapshot.py unpack example.jsonl.gz copy.jsonl
"$BIN" restore copy.db copy.jsonl
"$BIN" verify copy.db
python3 tests/compression.py
```

Use a private folder that supports hard links and a fresh destination. The default expanded byte limit is 2 GiB. Change it with `--max-bytes` only for trusted archives that fit. The verifier tracks a fingerprint and path for each identity. The memory cost grows with the number of paths. Compression does not encrypt the archive or compact the live SQLite index.

## Capacity probe

```sh
python3 million.py "$BIN" --size 10000 --output ten-thousand.json
python3 million.py "$BIN" --size 100000 --output hundred-thousand.json
python3 million.py "$BIN" --size 1000000 --output million.json
```

Use the smaller sizes first and monitor free space and memory. Supply a new report path each time. These are metadata records in one revision, with disjoint links in one percent of the records and one rare search marker. The remaining bodies are empty. The script checks restore, indexes, search, reverse Trace, a graph neighborhood and a byte-exact export. It does not open a million files.

## Local reader protocol

`brane-store read-request` accepts a single UTF-8 JSON object on standard input and returns one JSON reply on success. The native host sets `database` to an absolute local path. A sample packet follows.

```json
{"database":"/example/notes.db","request":{"op":"search","revision":2,"query":"#pair","offset":0}}
```

Only `stats`, `search`, `show`, `trace` and `map` are accepted. Stats takes no other keys. All other operations need a positive existing revision. Search needs query and offset, a multiple of forty. Show and map take a path. Trace takes from and to. Map requires the latest revision. Packets are limited to 65,536 bytes. Search accepts up to 4,096 bytes and 64 terms. No write or database selection command is available inside a request. The CLI itself inherits its caller's filesystem permissions. Keep it local. The reader uses the verified-index optimization for small changes, and a bounded desktop policy for citations and historical replays.

From the store directory run `python3 -B benchmark.py "$BIN" --cases 100 --trials 20 --groups --reader` for a synthetic trial. It includes fresh processes for lookup, source, route and map operations. It also compares an independent earlier search and the optimized page in alternating order, with at most six timed pairs after the first. These timings exclude the Swift host, layout and display.

## Dated evidence and recovery

Use `brane-store trace-dated DB FROM.md TO.md REV KNOWN_DAY` to compare two structured reports at an import revision. See [the day-28 example](../docs/dated.md) for syntax and bounds. The [scale study](../docs/focus.md) separates journal recovery from importing a live folder and from historical evidence queries.
