# Dated Trace, intake and recovery measurements

This is a local 0.5.0-alpha.1 candidate on an Apple M2 Max with 64 GB of memory, macOS 27.0.1 arm64 and Node 24.16.0. The [measurement record](focus.json) identifies the HTML, engine, native binary and synthetic inputs by SHA-256. The previous build has the same version. Compare digests. The [earlier benchmarks](measurements.md) cover different runs.

## Desktop browser

A fresh headless Brave profile opened the local notebook offline. A stored Brane ZIP contained 200 cases and 11,800 tickets. Three runs per build used the same file, with separate medians for each stage. The timer starts on file selection. Preparation includes the next animation frame after the notebook became available. The board timer runs from launch to visible cards. Independent medians and frame scheduling mean the parts need not sum to the total. Some runs overlapped other local work.

| Operation | Earlier | Candidate |
| --- | ---: | ---: |
| Check paths, headers and CRC | 7,905 ms | 160 ms |
| Decode notes | 648 ms | 32 ms |
| Index and initial render | 92 ms | 89 ms |
| File selection to usable notebook | 8,688 ms | 304 ms |
| Blob arrayBuffer calls | 36,002 | 4 |
| Launch Caseboard to first cards | 332 ms | 92 ms |
| Engine requests for board | 12,000 | 47 |

A 2 MiB window amortizes small file reads. Each header, path, size, offset and CRC is still checked. Larger payloads use bounded reads. The board requests metadata for up to 256 notes at a time. Searching the exact heading found the last ticket in both the board and notebook. The earlier board returned zero. Exact tag counts stayed at 2,950 and one. Refusing file 12,001 preserved the previous selection, contents and query. Cancellation is cooperative during intake and up to the final synchronous indexing step. The ZIP limits remain 12,000 files, 40 MiB total Markdown and 4 MiB per note, within a 512 MiB stored archive. This reader expects Brane's own ZIP format.

## Rust engine via WebAssembly

Each built-in workload used three fresh processes. Cells show medians of process load times or per-process p95 values, in milliseconds. These include the JS bridge. No browser UI or persistent store participates.

| Input | Markdown MB | Load | Search p95 | Trace p95 | WASM MiB after load | Process peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 61,000 sparse | 91.77 | 722 | 6.33 | 0.084 | 318 | 859 |
| 100,000 sparse | 151.42 | 1,184 | 12.07 | 0.109 | 524 | 1,403 |
| 100,000 one hub | 12.13 | 1,108 | 6.00 | 0.257 | 112 | 381 |

The built-in shapes have different text sizes. A second comparison used identical 100,000 paths, 6,339,890 bytes, 99,000 links and two-hop endpoints with four alternating fresh runs per shape. Only the link destinations changed. Trace p95 through a single hub went from 1.292 to 0.086 ms. Distributed across 1,000 cases it went from 0.088 to 0.088 ms. The optimization checks for the destination's own citation at a busy hub, while respecting outgoing-link priority and citation order. A miss falls back to the full traversal. Load medians increased on both shapes, from 620 to 661 ms and from 560 to 571 ms. No general load speedup is claimed.

Discovery still takes work. At 50,500 notes a related-note scan took 327 ms median over seven runs versus 2.05 ms for a filtered search over thirty. Word overlap can include a negated phrase. Treat suggestions as leads. Trace citations come from explicit links.

## Native Store

**Live folder.** 100,040 separate Markdown files, 150,553,540 source bytes. Import took 14.17 s, unchanged rescan 8.13 s and verification 10.13 s. The initial database occupied 713,273,344 bytes. The median of three same-link edits was 6.12 ms. A group of 32 refreshes took 38.05 ms versus 211.95 ms for separate processes. One grouped sample took 176 ms. Earlier Trace using a small indexed overlay took 5.13 ms versus 3.78 s for full replay. Search on earlier text took 53 ms with the overlay versus 1.93 s scanning. The exported journal survived a byte-identical restore and re-export. The reader protocol was exercised on this collection. This did not time the Mac UI.

**Recovery.** Generated two-revision journals contain mostly short notes, 0.1% longer bodies, one hub cited by 20% of notes and a separate pair pattern. A single body changes in revision two. Restore builds a database and verifies it. First search uses a fresh CLI process with uncontrolled filesystem caches. Warm rare-term search is the median of five further processes. Other timings are single samples per tier. Peak child RSS covers the largest subprocess. Re-exported journals matched byte for byte at all three sizes.

| Notes | Markdown MB | Links | Restore + verify | DB MB | Peak MiB | First search ms | Warm ms | Prior search ms | Export s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100,000 | 2.82 | 30,000 | 2.22 s | 35 | 157 | 5.55 | 4.79 | 10.45 | 0.13 |
| 1,000,000 | 29.25 | 300,000 | 26.40 s | 353 | 1,572 | 5.61 | 3.88 | 48.51 | 1.34 |
| 5,000,000 | 150.68 | 1,500,000 | 243.41 s | 1,775 | 6,589 | 6.58 | 4.22 | 237.87 | 19.45 |

At five million, tracing to early and late hub siblings took 4.37 and 4.15 ms. An isolated endpoint took 3.87 ms. Proving there was no path to a different linked component took **3.84 seconds**. Avoid treating the fast path as a bound. The five-million-note run has about the same total text as the live folder above. It establishes recovery for that journal shape. Dense collections, five million separate files, cold disk performance, and interactive browsing at that size remain unverified. Dated Trace has its [own smaller replay limits](dated.md).

## Reproduce the built-in checks

Use a fresh checkout, the [build instructions](../DEVELOPER.md) and local scratch disk. Keep source notes and databases separate. The scale script requires Python 3.11+ and a Unix platform. The largest run checks for about 25 GB free and may take several minutes. Each JSON output must be new. The browser and controlled tests above used separate external fixtures. The repository includes the built-in workloads and the regression cases.

```sh
node tests/scale-engine.cjs preview/Brane.html 61000 sparse
node tests/scale-engine.cjs preview/Brane.html 100000 sparse
node tests/scale-engine.cjs preview/Brane.html 100000 hub
python3 -B store/tests/dated.py /path/to/brane-store
python3 -B store/benchmark.py /path/to/brane-store --cases 1640 --trials 3 --groups --reader
python3 -B store/scale_review.py /path/to/brane-store 100000 ../small.json
python3 -B store/scale_review.py /path/to/brane-store 1000000 ../medium.json
python3 -B store/scale_review.py /path/to/brane-store 5000000 ../large.json
```
