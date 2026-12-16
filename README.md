# Brane

Brane is a local Markdown notebook powered by Rust. Write and search notes, explore their links on a graph, or use **Trace** to follow a path and inspect the source for each step.

[Download the browser ZIP](https://github.com/bobdiscuits/brane-engine/releases/download/v0.5.0-alpha.1/Brane-0.5.0-alpha.1-browser.zip) · [0.5.0-alpha.1 release and checksum](https://github.com/bobdiscuits/brane-engine/releases/tag/v0.5.0-alpha.1) · [Build from source](DEVELOPER.md)

## Try Trace with the included recordings

Extract the outer ZIP and open `Brane.html` in a desktop browser. The notebook runs offline and starts with a fictional collection called *Signal Archive*.

1. In *The ninth signal*, select **Trace**. Leave *Side B* selected as the destination.
2. The two notes reference different recordings from the same album, *Low Water*. Choose **Try without** to exclude that album from the route.
3. Select **Map route**. Both recordings credit *Mara Vale*, so a second path remains. Open **Sources** to inspect the links and credits.

![Brane shows the route from The ninth signal to Side B through two recordings and their shared artist, Mara Vale.](docs/images/route.png)

## What a link can tell you

In [Aftershift](docs/dated.md), a replacement machine links two incident reports. It arrived the day after the outage. What was installed on the original machine?

1. Choose **Signal Archive → Open ZIP** and select `Aftershift.zip` without extracting it.
2. Trace `T-103` to `T-201`. Choose **Try without** to exclude *Long render*. The path goes through the replacement, K8.
3. Choose **Dated evidence**. Under **Known by day**, apply `28` and then `31`.

On day 28, the inventory lists *Terra* for the original machine, K6. A correction received on day 31 says K6 had *Orbit* on day 28. Open K6’s line 9 to read the correction. The two reports now share a component family, but the cause of the failures remains unknown.

This comparison uses [explicit dates in the notes](docs/dated.md#how-to-write-evidence). It does not infer dates from prose or reconstruct earlier versions of a folder.

## Before opening your own files

- Start with a copy. **Open folder** can write to disk when you save. **Open ZIP** works on a snapshot. Export a new ZIP to keep your edits.
- We tested this release in Brave on Apple Silicon. We haven’t verified this build on Windows.
- The browser limits imports to 12,000 files, 40 MiB of Markdown in total and 4 MiB per note.
- Drafts and exports can contain readable text. See [storage and recovery](SECURITY.md) before importing sensitive material.

## Working with history

The optional [Store command-line tool](store/README.md) records imports as revisions in SQLite. The [Mac Archive reader](archive/README.md) opens those revisions read-only. Both are separate builds. Browser edits do not create Store revisions. Earlier imports may retain text you later delete.

[Notebook guide](docs/guide.md) · [Sample collections](preview/README.md) · [Search syntax](SEARCH.md) · [Measured results and limits](docs/focus.md) · [Contributing](CONTRIBUTING.md)

Brane is licensed under the [Mozilla Public License 2.0](LICENSE). See [source availability](LICENSING.md) and [third-party notices](NOTICES.txt).
