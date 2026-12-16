# Architecture and direction

The Rust engine resolves links and answers queries. Each application decides what to display, what may be edited and when to save. A personal notebook, a music workspace and an investigation board can use the same graph without requiring one another.

## What is present

| Layer | Owns | Boundaries |
| --- | --- | --- |
| [Rust vault](src/lib.rs) | Markdown paths, aliases, tags, links, backlinks, evidence and incremental indexing | The in-memory vault can be rebuilt from source. Structural changes can trigger broader work. |
| [Shared search](src/search.rs) | Words, quoted phrases, path restrictions and tag prefixes | Match semantics stay consistent across the ordinary vault and native history queries. |
| [Wasm bridge](src/bridge.rs) and [browser UI](ui/) | An offline notebook, media tools, editing, graph display and export | User-granted folder access and browser storage are separate. Draft checkpoints do not commit history. |
| [Graph worker](ui/forces.js) | Simulation, dragging, settling and layout reuse | The worker receives numeric graph data. Screen positions are separate from source links. |
| [Native Store](store/README.md) | Local Markdown observations, transactional updates, derived indexes and verifiable journal export | Stores readable history. Rebuilding an index cannot reconstruct a source revision that was never recorded. |
| [Mac Archive](archive/README.md) | Read-only revision browser, cited paths, search and bounded neighborhoods | The system picker and opaque database selection stay in the Swift host. Earlier views cannot silently use a current map. |
| [Marketplace](MARKETPLACE.md) | Profiles, first-party views and declarative tag filters | The alpha has no third-party execution sandbox. |

### How a link changes

1. The parser keeps the source and line behind each resolved relationship. Ambiguous references remain visible for inspection.
2. An edit can change both the note's own outgoing links and the incoming references that depend on a name or alias. The incremental path is tested against fresh reconstructions.
3. The browser graph requests batches of tag and link IDs. Moving a node changes the view. **Try without** recomputes one route. Neither operation edits Markdown.
4. A Store import records changed observations together. Current queries use the index. Historical queries use a verified earlier view or replay. Import time and the dates reported in documents have distinct meanings.

## Next engineering milestones

1. **Safer editing.** Exercise same-name folders and conflicting external edits with persistence across restarts. Add explicit folder identity, compare base, draft and disk versions, and rehearse recovery before offering broader write access.
2. **Bigger local collections.** Page more of the desktop UI from the native index. Measure dense links, long lines, large deletions and rename-heavy edits. Reduce index amplification and measure the cost of fallback replay. Keep export and restore tests as a condition of format changes.
3. **Evidence acquisition.** Record original bytes, a content digest, source location and rights metadata separately from OCR and model-generated suggestions. Track observation date, publication date and asserted event date. Support corrections and conflicting readings without deleting prior accounts.
4. **Application boundary.** Version the host interface. Specify permissions, revocation, storage, offline operation and a usable sandbox before considering installable code. Test any ticket adapter on synthetic or explicitly approved exports first.
5. **Community archives.** Define independently verifiable, selectively shareable collections with attribution, review history and redaction checks. Keep private sources separate from shareable evidence.

The [Saltglass example](examples/history/README.md) demonstrates conflicting interpretations and a correction on fictional text. OCR, automatic ingestion, sync, hosted collaboration and consensus about factual truth are future research questions.
