# Offline previews

The [MPL 2.0 license](../LICENSE), [third-party notices](../NOTICES.txt) and [matching source](../) accompany these previews. For a portable copy with everything included, [build the browser bundle](../DEVELOPER.md#portable-browser-bundle). Follow the [sample walkthrough](START-HERE.txt) after extracting that bundle.

Download **[Brane.html](Brane.html)** for the notebook and **[Trestle.zip](Trestle.zip)** for an optional large graph. Open the HTML in desktop Brave or Chrome and use **Signal Archive → Open ZIP**. Keep the ZIP intact. If your browser expanded it automatically, use the folder import on a copy or get the original ZIP again.

Start with [Aftershift.zip](Aftershift.zip) for the [dated investigation](../docs/dated.md). Select **Trace** in T-103, try without Long render and change **Known by day** from 28 to 31 in **Dated evidence**. Click the correction to inspect the source.

The app starts with 12 notes and two recordings. Trestle replaces that sample with 1,280 generated dispatches. Use **Find a node** in the Vault graph to select `Axis-00`. Drag the hub, release it, then choose **Fit**. The [graph overview](../docs/images/trestle.png) shows the expected collection.

- [Cases.html](Cases.html) works by itself. Left and right arrows move through the six verified imports. Select a citation to read its Markdown.
- [History.html](History.html) works by itself. Download the seven linked notes for Brane or save the full evidence journal as JSON.

Use trusted files. In this directory on macOS, `shasum -a 256 -c SHA256SUMS` checks all four against the [manifest](SHA256SUMS). From the repository root, `python3 -B tools/verify_preview.py` also checks script hashes, embedded samples and versions. Comparing bytes with a local manifest detects drift. It does not authenticate the person who supplied both files.

[Return to Brane](../README.md) · [Rebuild the previews](../DEVELOPER.md)
