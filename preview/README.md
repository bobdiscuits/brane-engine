# Offline previews

The [MPL 2.0 license](../LICENSE), [third-party notices](../NOTICES.txt) and [matching source](../) accompany these previews. For a portable copy with everything included, [build the browser bundle](../DEVELOPER.md#portable-browser-bundle). Follow the [sample walkthrough](START-HERE.txt) after extracting that bundle.

Download **[Brane.html](Brane.html)** for the notebook and **[Trestle.zip](Trestle.zip)** for an optional large graph. Open the saved HTML in a desktop browser and use **Signal Archive → Open ZIP**. Keep the ZIP intact. If your browser expanded it automatically, use the folder import on a copy or get the original ZIP again.

Start with [Aftershift.zip](Aftershift.zip) for the [dated investigation](../docs/dated.md). In T-103, choose **Trace** to T-201 and use **Try without** to exclude *Long render*. In **Dated evidence**, apply day 28 and then day 31 under **Known by day**. Select K6’s line 9 to read the correction.

The app starts with 12 notes and two recordings. Trestle replaces that sample with 1,280 generated dispatches. Use **Find a node** in the Vault graph to select `Axis-00`. Drag the hub, release it, then choose **Fit**. The [graph overview](../docs/images/trestle.png) shows the expected collection.

- [Cases.html](Cases.html) works by itself. Left and right arrows move through six sample imports. Select a citation to read its Markdown.
- [History.html](History.html) works by itself. Download the seven linked notes for Brane or save the full evidence journal as JSON.

Use trusted files. In this directory on macOS, `shasum -a 256 -c SHA256SUMS` checks the three HTML files and two sample ZIPs against the [manifest](SHA256SUMS). From the repository root, `python3 -B tools/verify_preview.py` also checks script hashes, embedded samples and versions. Comparing bytes with a local manifest detects drift. It does not authenticate the person who supplied both files.

[Return to Brane](../README.md) · [Rebuild the previews](../DEVELOPER.md)
