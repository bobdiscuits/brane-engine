# Building and checking Brane

Choose a fresh directory for outputs. The commands below start in the repository root and assume a POSIX shell. They need no personal files or credentials. For a quick integrity check with Python 3.11+, run `python3 -B tools/verify_preview.py`.

## Toolchain

The reference build used Rust and Cargo 1.90.0 with the `wasm32-unknown-unknown` target and Rust documentation, Python 3.12, Node 24 and system SQLite with FTS5 and its trigram tokenizer. The native Store relies on macOS or Linux filesystem primitives. The separate Swift reader requires Apple Silicon, macOS 14+ and Apple command line tools. See [the Store guide](store/README.md) for platform boundaries.

Use rustup to select the reference compiler in the current shell. The initial toolchain and locked crate fetch need network access. Build and runtime checks can then run offline.

```sh
rustup toolchain install 1.90.0 --profile minimal --component rust-docs,rustfmt,clippy --target wasm32-unknown-unknown
export RUSTUP_TOOLCHAIN=1.90.0
cargo fetch --locked
cargo fetch --locked --manifest-path store/Cargo.toml
export CARGO_NET_OFFLINE=true
```

## Build and verify

```sh
python3 -B build.py --output ../Brane-Studio.html
python3 -B build.py --core-only --output ../Brane-Preview.html
python3 -B tools/build_native.py ../bin --offline
../bin/brane --version
../bin/brane-store --version
../bin/brane demo search '"ninth signal"'
python3 -B examples/history/build.py ../saltglass
python3 -B examples/cases/build.py ../bin/brane-store ../Cases.html
python3 -B examples/trestle.py ../Trestle.zip
```

The first command embeds the locked Rust engine, the Signal Archive recordings and notes, notices and bundled applications. The second excludes the extension host. Neither binds a port. Use **Signal Archive → Open ZIP** to load the Trestle fixture. `build.py --wasm` accepts only the reviewed engine digest when reusing a binary.

Native and WebAssembly Cargo artifacts are built separately. The inspector and Store use different profile settings for the Rust library. Sharing one Cargo target directory between the two manifests can reuse an incompatible artifact. The native helper isolates those outputs and checks each executable's reported version. Clear custom `RUSTFLAGS` and `CARGO_ENCODED_RUSTFLAGS` for the reference build. The build helpers remap local source paths when no custom flags are set.

## Run the checks

```sh
python3 -B tools/check.py --offline --reproduce
```

This compiles the engine and CLIs in temporary directories. It exercises both Rust suites, recovery, compression, earlier imports, search, graph layout, input isolation, source packaging and the fictional examples. `--reproduce` also requires byte-identical HTML and ZIP previews and checks the generated Rust notices. Omit the flag for functional testing with another toolchain. The verifier always checks the committed previews. Native executable bytes can vary with linker and platform.

For browser coverage use a disposable Python environment, a separate Node dependency directory and a local Chromium executable. The setup commands below install test tools into the sibling folder. Use a pre-provisioned environment to keep the entire run offline.

```sh
python3 -m venv ../brane-qa
../brane-qa/bin/python -m pip install playwright==1.66.0
npm install --prefix ../brane-qa --ignore-scripts --no-audit --no-fund playwright@1.62.1
export NODE_PATH="$(cd ../brane-qa/node_modules && pwd)"
export CHROME_BIN="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"
../brane-qa/bin/python -B tools/check.py --offline --reproduce --browser --mac
```

Change `CHROME_BIN` for other desktop browsers and leave off `--mac` outside Apple Silicon. Browser tests open temporary profiles. The recovery test deliberately stops a disposable renderer to check saved drafts. The Mac self-check opens a windowless WebKit view with the actual Rust subprocess. It does not operate the system file chooser. No tests require a work account.

For static checks, give each Cargo profile its own target directory.

```sh
cargo fmt --check
cargo fmt --manifest-path store/Cargo.toml --check
cargo clippy --locked --release --all-targets --target-dir target/lint -- -D warnings
cargo clippy --locked --release --lib --target wasm32-unknown-unknown --target-dir target/lint-wasm -- -D warnings
cargo clippy --locked --release --manifest-path store/Cargo.toml --all-targets --target-dir target/lint-store -- -D warnings
```

## Follow a link across imports

After building the CLIs, create a fresh walkthrough. The source folder stays separate from the database.

```sh
BIN=../bin/brane-store
python3 -B store/demo.py "$BIN" ../walkthrough
DB=../walkthrough/demo.db
"$BIN" verify "$DB"
"$BIN" trace "$DB" Opening.md Bridge.md 1
"$BIN" trace "$DB" Opening.md Bridge.md 2
"$BIN" history "$DB" Bridge.md
"$BIN" neighborhood "$DB" Opening.md 96 --quotes > ../walkthrough/example.brane-map.json
```

The path between the same two endpoints goes through *Guide 1926* and then *Guide 1954*. Choose **Explore an index map** in the notebook command palette and open the neighborhood JSON. The map is read-only. The explicit `--quotes` option includes source text. Treat the result as private whenever the underlying notes are private.

For a full native timeline see [Brane Archive](archive/README.md). For conflicts between multiple accounts see the [Saltglass journal](examples/history/README.md). The journal has its own schema and must be opened by its matching tools.

## Produce a source archive

From a clean Git checkout run `python3 -B tools/release_source.py ../Brane-Source.zip`. The helper reads committed blobs from HEAD. It rejects symlinks, unsafe paths, unexpected files and duplicates, preserves file modes and uses fixed ZIP timestamps. An uncommitted change will not appear. Review the [inventory](tools/release-files.txt) before packaging. No Git metadata, untracked outputs or browser data enter the archive.

[Architecture](ROADMAP.md) · [Search](SEARCH.md) · [Graph implementation](NIGHT-GRAPH.md) · [Benchmarks](docs/measurements.md) · [Security](SECURITY.md)

## Focused checks

See [the dated format and CLI](docs/dated.md) and [the measured scale tests](docs/focus.md). Generate the small archive with `python3 -B examples/aftershift.py ../Aftershift.zip`. The full browser suite checks cancellation, cutoff changes and opening a cited line in the editor.

## Portable browser bundle

From a clean Git checkout, run `python3 -B tools/browser_bundle.py ../Brane-browser.zip`. This creates a new ZIP from the committed release inventory with the offline notebook, Cases, History, Aftershift, Trestle, a quick start, license, notices and the corresponding source. The build validates the reviewed preview checksums, script hashes and license before writing. Run the full reproducibility checks before distributing any build. Keep the matching source with it.

For a Windows trial, extract the outer ZIP to a short local path, open `START-HERE.txt` and use the fictional samples. There is no native Windows application in this package. Managed browsers may restrict local HTML or WebAssembly. Follow the device policy if a step is blocked.
