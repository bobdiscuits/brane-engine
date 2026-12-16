# Brane Archive for Apple Silicon

This preview puts a read-only window on the Rust index. Browse one import at a time, search that version of each source and follow the links that existed then. No web server, network account or model is required. Brane's standalone HTML editor and this reader keep separate state.

## Follow two questions

1. Double-click **Brane Archive.app**. Saltglass opens with a guidebook that reports 1912. Choose the earlier revision. The cited guide changes and the page now reports 1911. Select a citation to see the actual line. Searching for 1912 at that earlier revision returns no match. The two dates are claims made by fictional books.
2. Choose **Cases**. The first visit restores a fictional six-month collection to a private temporary folder. The search for `#pair` narrows 6,000 tickets and 100 cases to two reports. Choose **Sep · First theory**, **Oct · Split**, then **Dec · Reunited**. September's working theory was wake delay. One ticket changed in October, leaving no resolved route between the reports. The other moved in November. December added evidence to the queue hypothesis. The source notes still call for confirmation.
3. Clear the search to browse forty results at a time. Cmd + F selects the search field. Use arrows and Return to navigate. Use [ and ] outside a field to step through imports. Choose **Set start** in one document and **Set end** in another to change the route. At the latest revision choose **Nearby** for a two-hop view. Older revisions disable this current-only map so it cannot silently import newer relationships.
4. Select the example again to reset. Quitting normally removes the temporary sample databases. A forced quit may leave the fictional samples in a temporary folder.

## Read your own test database

Build the [native store](../store/README.md) and use its import and verify commands on a disposable, trusted Markdown collection. Finish all writes. Open the verified, closed local v2 `.db`, `.sqlite` or `.sqlite3` file with the reader's Open button. Opening a database does not run a full integrity check. Never select a live, synced or untrusted database. If the database changes, close the reader, verify the new revision and reopen the file. Keep the database and exports private. They contain plaintext including removed text.

The Swift host provides one file selection through AppKit. A nonpersistent WebKit view loads the packaged page. It identifies the selected database by an opaque ticket. Only the host supplies the absolute path to the Rust subprocess. No note path, query or user-selected database appears in a query process's arguments. Each read has a 35-second cancellation timer and a 28 MiB response ceiling. The host checks file identity and modification metadata around each request and supersedes earlier work. The reader deliberately excludes active sidecars and WAL-mode files. These defenses assume trusted local storage. This is a locally signed development build without notarization or an App Sandbox entitlement.

The page shows source as text. It never renders Markdown as active HTML. One screen of a document has at most 160 lines or 32,768 UTF-16 units. A long line can span several screens. The reader requests a whole note before paging it. Desktop Trace limits output to 256 citations and refuses historical full replays above 100,000 documents or 128 MiB of text. Some searches still scan a revision and a route can still visit a whole component. An empty path only means these notes have no resolved route under the selected links. A route cannot establish causation.

## Build and verify from the source root

Use macOS 14 or later on Apple Silicon with the Apple command-line tools, Rust, Python 3.11 or later and system SQLite with FTS5 trigrams. The target must be new. The build signs the local app ad hoc and produces no installer.

```sh
cargo build --release --locked --manifest-path store/Cargo.toml
BIN="${CARGO_TARGET_DIR:-store/target}/release/brane-store"
WORK="$(mktemp -d)"
APP="$WORK/Brane Archive.app"
python3 -B archive/build.py "$BIN" "$APP"
codesign --verify --deep --strict "$APP"
"$APP/Contents/MacOS/BraneArchive" --check
python3 -B archive/test_reader.py "$BIN"
python3 -B store/tests/temporal.py "$BIN"
python3 -B archive/test_cases.py "$APP"
node archive/browser.cjs "$APP" "$WORK/screens"
```

The windowless WebKit check uses the actual Swift host and both bundled journals. It skips the system file chooser. The independent case check compares each monthly state to the journal, including missing future tickets, every citation and the original export. The last command needs Node and Playwright with Chromium or a browser configured in `CHROME_BIN`. It checks layouts and delayed responses with an injected test transport and the packaged Rust process. Keep test captures local. Review binary path remapping, signing and privacy before distributing any build.

## Inspect the sample before building

[Replay the six monthly imports](../preview/Cases.html) in a browser, or inspect [the October split](../docs/images/cases.png). The replay includes the two featured tickets. The Mac reader can query all 6,100 sample notes using Rust.

![The read-only case archive with the selected ticket, revision and both source citations.](../docs/images/archive.png)
