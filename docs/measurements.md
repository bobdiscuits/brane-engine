# Earlier alpha measurements

These samples predate the dated Trace and ZIP changes. See [current checks](focus.md) for the candidate and its engine digest.

These are local observations from an Apple M2 Max on battery, macOS 27.0.1 arm64, Node 24.16.0 and Rust 1.90.0. The [raw timing samples and fixture digests](measurements.json) are included. The examples use generated text and links. No personal notes or external ticket data enter these tests.

## In-memory engine

Node instantiates the WebAssembly engine directly. The load timer includes request serialization and dispatch. Each ordinary edit changes text in one existing note while keeping its links. The search combines a path filter and two tags. Trace traverses a known two-hop route. These are engine calls with the JSON bridge. They exclude folder traversal, browser layout, persistence and drawing.

| Sparse collection | Load median | Search p95 | Trace p95 | Ordinary edit p95 | Alias edit p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 6,100 documents | 80.9 ms | 0.36 ms | 0.029 ms | 0.029 ms | 0.22 ms |
| 61,000 documents | 719.2 ms | 5.99 ms | 0.086 ms | 0.055 ms | 2.68 ms |

Each row combines eight fresh alpha processes from two counterbalanced runs. Load is the median across processes. Each operation column is the median of the per-process nearest-rank p95s. Short sample sets can make p95 close to the largest observation. See [the probe](../tests/scale-engine.cjs) for sample counts and warmup.

Graph structure matters. At 6,100 records, a long chain had a Trace p95 of 6.89 ms versus 0.029 ms on the sparse fixture. Each shape changes the path length, document size or number of neighbors. Chain, hub, mesh and linkless results use four processes each. A connected chain has only three measured Trace calls per process, so that figure summarizes the slowest of the three each time.

**Browser limits still apply.** Folder imports stop at 12,000 files, 40 MiB of Markdown total or 4 MiB for one note. Reaching 61,000 in a direct engine harness does not establish a browser import capacity, a frame rate or general performance on a dense real vault.

## Native history store

The native test writes real generated Markdown files, creates a new SQLite database and launches a new CLI process for each operation. Commands include process startup. Times use a separate 60-tickets-per-case fixture.

| Operation | 6,100 files | 61,000 files | Statistic |
| --- | ---: | ---: | --- |
| Initial import | 0.67 s | 7.77 s | One run |
| Unchanged full rescan | 0.37 s | 4.18 s | One run |
| Single-file refresh, same links | 5.65 ms | 6.17 ms | Median of 20 |
| Refresh 32 files together | 19.13 ms | 21.15 ms | Median of 20 |
| Prior route, indexed | 5.40 ms | 5.69 ms | Median of 20 |
| Prior route, complete replay | 193 ms | 2,246 ms | One run |
| Earlier search, recent changes overlay | 9.63 ms | 35.97 ms | Median of 6 |

On 61,000 files the initial index and history occupied 433.7 MB for 91.8 MB of Markdown. The 97.75 MB journal compressed to 1.65 MB. Repetitive synthetic text compresses exceptionally well. Both exports survived decompression, restoration, verification and re-export byte for byte. These sizes are decimal MB. Neither file is encrypted.

An indexed historical query can fall back to replay or scanning. Expect a large change in cost outside the [Store's fast paths](../store/README.md). Preserve independent backups and budget space for staging files.

## Repeat locally

Follow [the build steps](../DEVELOPER.md) first. The paired harness needs a new output path and checks power and disk space. Use AC power for sustained runs. The reference argument is ignored for `--candidate-only`, so the example passes the same trusted file twice. The local logs can include machine-health information. Review them before sharing.

```sh
python3 -B tests/paired-scale.py preview/Brane.html preview/Brane.html ../trial.jsonl --candidate-only --pairs 8 --sizes 6100 61000
python3 -B tests/paired-scale.py --summarize ../trial.jsonl
node tests/scale-engine.cjs preview/Brane.html 6100 chain
python3 -B store/benchmark.py ../bin/brane-store --cases 100 --trials 20 --groups --reader
python3 -B store/benchmark.py ../bin/brane-store --cases 1000 --trials 20 --groups --reader
```

Candidate-only results can differ with machine load and order. The tested Core and Studio previews contain the same WebAssembly bytes. The [graph checks](../NIGHT-GRAPH.md) separately exercise dragging, solver sleep, wakeup and the finder. The [phrase tests](../SEARCH.md) check exact results. They supply no speed comparison to other applications.
