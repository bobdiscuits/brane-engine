# Security and data handling

Brane is an experimental local application. Keep an independent backup. Use the included fictional examples first.

## What can leave the source folder

| Area | Data retained | Precaution |
| --- | --- | --- |
| Browser editor | Draft history, preferences, sample edits and profile settings can persist in browser storage. | Use a dedicated profile. Check **Draft recovery** before moving the HTML file or clearing storage. Disabling new checkpoints leaves existing copies. |
| Folder access | A save can change a file after permission and content checks. A concurrent editor can still race the write. | Work on a copy. Pause sync during tests. Reopen the folder to see external edits. |
| ZIP and Markdown exports | Loaded drafts, source names and original media can be present. A snapshot excludes unsupported and skipped files. | Inspect the export before sharing. Keep the original vault. |
| SQLite and history | The database can contain the source root, note text, older versions, removed material and derived data. Journals, staging files and exports can hold copies. | Use a private directory outside the vault. Deletion from Markdown does not erase recovery or history. Compression provides no encryption. |
| Maps and reports | A title, tag, relationship or quote can disclose information without a complete note. | Review every output. Only request quotes if needed. |

## Trust boundaries

The browser previews bundle scripts and use content security policies. They need no server or model. Browser navigation to a link a reader chooses can leave the application. HTML is executable code. Verify its origin and the [checksums](preview/SHA256SUMS) before opening it. A matching hash proves equality to a reference, and the source of that reference matters.

Bundled Marketplace views share the page's trust boundary. Profile settings govern which views open. They provide no isolation from malicious code. Imported saved views are constrained data. Do not paste executable plugin code into a build.

Only open trusted, verified, closed local databases in [Brane Archive](archive/README.md). Use `brane-store verify` separately before opening. The development reader has a local signature and no App Sandbox entitlement or notarization. A self-check does not evaluate every possible database, browser, codec or operating system.

## Reporting

Only the current alpha is under evaluation. If a private reporting channel is available in the repository's **Security** tab, use it for sensitive reports. Otherwise request a private channel without sharing details. Keep private data out of issues and patches. A useful report gives the version, operating system, a minimal fictional example and the expected and actual behavior.

## Release checks

Run the [verification commands](DEVELOPER.md), check both Cargo locks and dependency notices, and inspect generated samples, archives and binary paths. Screen source, Git history and extracted artifacts separately. Secret scanners can miss personal data and legitimate secrets. If a credential is exposed, revoke it and review access before relying on a history cleanup.

The pinned audio dependency currently brings in the unmaintained build-time macro `paste` 1.0.15. [RUSTSEC-2024-0436](https://rustsec.org/advisories/RUSTSEC-2024-0436.html) classifies this as an informational maintenance advisory. Recheck the dependency path and upstream migration options for the next build.
