# Brane

**A local-first Rust notebook that can show you why two things are connected, and when the answer changed.**

Two reports share a workload. Take it out of the graph and a replacement machine still connects them. But the replacement arrived the day after the outage. Could the original machine explain the connection? [Try the 90-second investigation](docs/dated.md) and see what changes when a correction arrives.

[Try the case timeline](preview/Cases.html) · [Open the notebook](preview/Brane.html) · [Compare two editions](preview/History.html) · [Build from source](DEVELOPER.md)

![The September case link disappears in October and returns under a new classification in November.](docs/images/cases.gif)

## Start in a minute

This is **0.5.0-alpha.1**. Download the files from [preview](preview/README.md) or use a checkout. On GitHub, open a file and choose **Download raw file**. Open the saved HTML locally in desktop Brave or Chrome. No server, account, model or installation is required. The included collections are fictional.

| Start with | What to try |
| --- | --- |
| [Aftershift.zip](preview/Aftershift.zip) | In Brane, select **Signal Archive → Open ZIP** and choose this file. Trace **T-103** to **T-201**. Try without **Long render**, then compare **Dated evidence** known by day **28** and day **31**. Open the cited correction. |
| [Cases.html](preview/Cases.html) | Step through September, October and November. Open **View line 10** on both reports. The walkthrough replays verified results from a Rust database of 6,000 tickets and 100 cases. |
| [Brane.html](preview/Brane.html) | Play the embedded recording in *The ninth signal*. Choose **Trace** to *Side B*. Exclude *Low Water*, then select **Map route**. The alternate path uses an artist credit. |
| [Trestle.zip](preview/Trestle.zip) | In Brane, click **Signal Archive → Open ZIP**. Select this ZIP without extracting it. Compare `violet trestle` with `"violet trestle"`. Three results become one. Clear search, open **Graph → Vault**, find `Axis-00`, and drag it. |
| [History.html](preview/History.html) | Compare the two guides. Select **Clipping found**, inspect the simulated transcription error and choose **See correction**. The page fingerprint stays the same. |

![A synthetic transport archive of 1,280 notes with a selected hub and its 302 neighbors lit up.](docs/images/hub.png)

[See the whole graph](docs/images/trestle.png) · [See the cited music route](docs/images/route.png) · [Using Brane](docs/guide.md) · [Search syntax](SEARCH.md)

## One engine, separate applications

- **Notebook** runs the Rust index as WebAssembly. Write Markdown, follow backlinks, annotate a recording, explore a force-directed graph or export a cited trail and Markdown video outline. Add a local Caseboard or Link inspector from the [bundled Marketplace](MARKETPLACE.md).
- **Store** records explicit imports in a separate SQLite database. [Search an earlier revision](store/README.md), verify the index, export its journal and restore to an empty destination.
- **Archive** is a [read-only Apple Silicon reader](archive/README.md). Pick a revision, browse the source and follow each hop. The two portable HTML walkthroughs illustrate the same questions without requiring the Mac application.

The browser and Store keep separate state. A browser edit does not create a Store revision. A revision tells you what was observed at import time. The date of an event and the date a source reported it can be different.

## Build and verify

Python 3.11+ can check the bundled previews with the standard library. Building the notebook also requires Rust, Cargo and the WebAssembly target.

```sh
python3 -B tools/verify_preview.py
rustup target add wasm32-unknown-unknown
python3 -B build.py --output ../Brane-Studio.html
```

For the full native and browser checks, see [the engineering walkthrough](DEVELOPER.md). See [the latest intake, graph and recovery tests](docs/focus.md). The [earlier measurement notes](docs/measurements.md) separate direct engine timings, native import costs and interactive browser limits.

## Before using your own notes

Start with a copy. **Open folder** can write a note when you save. ZIP imports are snapshots, so export a fresh ZIP to keep changes. Drafts, local databases and exports can contain readable text, including earlier or deleted information. Keep the original folder and an independent backup. Read [storage and security](SECURITY.md) before importing sensitive material.

Browser intake is limited to 12,000 files, 40 MiB of Markdown in total and 4 MiB per note. The larger benchmarks use the engine directly. There is no background sync, live ticketing integration, remote plugin store or rendered video export in this alpha.

[Release notes](CHANGELOG.md) · [Architecture and roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Third-party notices](NOTICES.txt)

## License

Brane is licensed under the [Mozilla Public License 2.0](LICENSE). See [licensing and source availability](LICENSING.md) and [third-party notices](NOTICES.txt). Your own vault and recordings remain yours.
