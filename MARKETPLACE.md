# Local Marketplace preview

Choose **Marketplace** below New note or search for it in the command palette. Select a profile at the upper left. Use **Enable** and **Open** on a card. **Details** lists what the view reads and which profiles use it. The sidebar shows shortcuts to the first three enabled views. Every enabled view is also available from the command palette.

## Profiles

| Starting profile | Initially enabled | Try it |
| --- | --- | --- |
| Personal | Tag explorer | Select radio and theory in the Signal Archive. Save the exact intersection. |
| Research | Tag explorer and Link inspector | Check unresolved targets, ambiguous links and orphan notes. |
| Studio | Listening room | Search an album or artist, then open a track in the existing player. Opening a view never starts audio. |
| Cases | Tag explorer and Caseboard | Open the sample when there are no case records. Follow a ticket into its case and back. |

Use the sliders beside the profile to create a copy, rename it or delete an arrangement. Enabling or disabling applies to the active profile. Uninstall removes a view across all profiles. Built-ins stay bundled and can be reinstalled from Browse. Uninstalling a saved filter deletes its definition. Export the filter first to keep a copy.

Profiles control visible tools. Anyone able to access the same browser context may see the same settings and recovery cache. Names and saved tags are unencrypted. Profiles do not separate accounts, vault permissions or employer data. Keep approved work material in a separate environment. Settings use browser storage scoped to this build path where available. A new path or profile may start with defaults. A warning indicates session-only operation if storage fails, settings cannot be validated or a competing tab has already saved changes.

## A first shared view

Choose Import view and select [radio-theories.json](examples/radio-theories.json) with the sample open. Review the name and tags, then choose Install and enable. Open the result to see The ninth signal. The file contains only this definition.

```json
{"format":"brane.view.v1","name":"Radio theories","tags":["radio","theory"]}
```

A view matches all listed tags exactly, case-insensitively. A parent tag does not match a nested tag by prefix. Use 1–32 distinct tags with up to 96 characters each and a unique name up to 64 characters. Imports are UTF-8 JSON up to 16 KiB, with an optional leading BOM. The validator rejects unknown or duplicate fields. No third-party scripts, URLs or package installation commands run. Export includes the view name and selected tags, which can reveal information. Inspect them before sharing.

## Caseboard conventions

Search a ticket by its key, path, metadata or first Markdown heading. A missing heading falls back to its filename. Tags use exact matches. The detail panel counts unique connected cases and tickets separately from outgoing links to other resolved notes. A repeated citation counts once. The board requests metadata in pages of 256 and opens the full source on demand.

Use a Markdown note for a case and separate notes for its tickets. Link them explicitly. Supported simple frontmatter includes type, status or state, key, owner and priority. Example for a note in Cases.

```markdown
---
type: case
status: investigating
key: C-17
---
# Refresh stalls after wake
Reports from [[Tickets/T-402]] and [[Tickets/T-411]].
```

Notes with type case, ticket or issue also work outside those folders. The board can recognize #case and #ticket, or paths containing Cases/ and Tickets/. Simple status fields take priority over #state/ and #status/ tags. Unknown states have their own column. Edit the original Markdown in Brane to change state. This read-only projection does not connect to Jira or write status updates. Sample cards exist only inside their own view.

## Architecture and trust

The Rust library owns indexing and link resolution. A separate script with its own content security policy digest adds the optional client. The composition root in ui/marketplace.js registers bundled views. ui/extensions.js owns data-only settings. ui/extension-host.js projects the loaded collection into frozen objects and validates navigation against the current collection and pane lifetime. It supplies no write handle. Built-in code shares the page and is trusted. This interface limits accidental coupling and cannot securely run arbitrary code from strangers.

The tag explorer and saved filters receive note names, paths and tags. The caseboard and inspector also use text and resolved links. The inspector receives unresolved targets. The listening room receives track metadata. No recordings are decoded by the catalog. The host yields between chunks of the index and drops stale navigation after unload or vault replacement. Views are generated on demand. Close and reopen to refresh.

### Build and test

Use the locked Rust dependencies, Python and the browser test setup in the [README](README.md). The regular target starts in the notebook. Append #marketplace to open the catalog, or #core to skip catalog activation. A core-only build physically omits the optional scripts and styles.

```sh
python3 build.py
python3 build.py --core-only --output /tmp/Brane-core.html
python3 build.py --start-marketplace --output /tmp/Brane-marketplace.html
node tests/extensions.cjs
node tests/pane-host.cjs
node tests/recovery-live.cjs Brane.html /tmp/Brane-core.html
node tests/private-output.cjs
node tests/marketplace.cjs Brane.html /tmp/Brane-core.html
node tests/marketplace-layout.cjs Brane.html
node tests/caseboard.cjs Brane.html
node tests/inspector.cjs Brane.html
```

### Distribution

Use the reviewed [source and build instructions](DEVELOPER.md). The core-only build excludes the local application host. Always keep third-party notices with the artifacts.
