# Brane release notes

## 0.5.0-alpha.1 · Developer preview

### What to try first

Open [the case timeline](preview/Cases.html). Two reports share a diagnosis in September, separate in October and reconnect in November. Open both line 10 citations. For the real native query path, build [Brane Archive](archive/README.md) and choose **Cases**.

### Changes

- [Aftershift](docs/dated.md) compares incident dates, observation intervals and late corrections in Trace. Store adds a revision-specific `trace-dated` query.
- Caseboard now searches Markdown headings, keeps stable keys and separates linked records from supporting evidence.
- ZIP imports batch small reads, show progress and accept cancellation before the index commits. Existing file and size limits remain in place.
- Trace can finish a shortest path through a busy hub without sorting every backlink. [Measurements and limits](docs/focus.md).

- Brane uses [MPL 2.0](LICENSE). The [offline browser bundle](DEVELOPER.md#portable-browser-bundle) carries the matching source and third-party notices.
- Both Rust crates and CLIs now identify this alpha. Use `--version` to check a local build.
- Quoted phrases, quoted paths, tag prefixes and mixed queries use the same parser in the notebook and Store. [Search examples](SEARCH.md)
- Incremental note edits update dependent links, and the vault graph reads the index in batches. A restored graph wakes up on drag and settles afterward.
- The SQLite Store tracks observations, indexes current notes, searches prior revisions, exports bounded neighborhoods and checks restored journals.
- The standalone notebook can compare a second cited route by excluding an item. Studio includes four bundled views and profile-local settings. The core-only build omits the extension host.
- The Mac reader opens trusted, closed databases read-only. The offline case and history demos ship with synthetic records. Their scripts have content hashes.
- A source inventory, dedicated build directories and [local checks](DEVELOPER.md) protect the preview from accidental private inputs and stale artifacts.

### Upgrading a test setup

Keep the old app and a separate backup. Export in-memory edits and recovery copies before moving HTML files. Browser state can be tied to the file location and profile. Open the new version separately. Rehearse history export and restoration on a disposable database before relying on it. The Store guide covers [format and recovery limits](store/README.md).

### Known limits

No release is signed for public distribution. The Mac development build uses a local ad-hoc signature. No sync, native background watcher, live ticket integration or third-party plugin installer is included. The Store records import time and source changes. Claims about the world can disagree, and a link describes evidence of a relationship rather than a verified cause.

[Measured costs](docs/measurements.md) · [Security and reporting](SECURITY.md) · [Next milestones](ROADMAP.md)
