# Large vault graph · implementation and validation

Choose **Graph → Vault**. The finder ranks exact labels above partial matches and lists up to eight entries. Choose an item, click its dot to read the note, reopen Graph and drag the same dot again. Neighbors should respond and settle after release. A restored graph used to stop advancing its simulation when picked up again.

## Why the second drag used to stall

Restoring a cached layout returned before initializing the force solver's damping parameter. Raising the energy on a later drag then produced NaN. The worker could neither advance nor report that it had settled. A restored layout now starts at zero energy, sleeps until needed and wakes on drag. Hiding a page releases active drags and suspends further simulation work. Returning to an idle layout leaves it idle.

## Changes in the hot path

- The graph asks Rust for up to 256 records at a time using `mapSlice`. Only unambiguous target IDs and tags cross that boundary. This avoids rendering every note and copying HTML, quotes and backlinks. The graph keeps the existing source order, deduplicates undirected connections and omits self-links. A version check prevents a collection changed during a frame yield from populating an obsolete cache.
- Each worker reuses quadtree cells. Once per simulation step, a depth-first walk caches cell centroids and the index immediately beyond each subtree. Near a particle, traversal visits the children in the original summation order. Far from a particle, traversal skips the subtree. Processing nearby particles together lets them reuse the same hot cells. Per-particle forces depend on fixed positions, so the traversal order of particles can change safely before the original ordered spring pass. Coincident particles sharing a leaf fall back to the complete input list.
- The renderer can skip segments with both endpoints outside the same side of the viewport. Crossing segments stay visible. Label priority depends on neighbor count and is reused while moving the camera.
- On a settled graph of at least 256 nodes, the first pointer lookup builds a grid of 32 CSS pixel buckets. It includes a border around the canvas. The search checks the pointer bucket and its neighbors and uses the original distance threshold and source-order tie break. Camera and position changes invalidate the grid. Small or moving graphs use a linear scan.
- The graph keeps the original item and edge counts. Costs still depend on connectivity and tag count. A dense, fully zoomed-out graph can still be limited by rasterization. The worker retains its peak tree capacity until the graph is closed or rebuilt.

## Reproduction

Use the repository's trusted sample builds and a local Node runtime. For the browser tests install Playwright separately and set `CHROME_BIN` to a local Brave or Chromium executable if needed. The browser test uses generated notes and disposable offline profiles. Only run source or HTML you trust.

```sh
node tests/night-graph.cjs
node tests/night-graph.cjs --bench
node tests/night-graph.cjs --compare /path/to/prior/ui/forces.js
node tests/night-graph-browser.cjs /path/to/current-core.html
node tests/night-graph-browser.cjs /path/to/current-core.html --bench /path/to/prior-core.html
```

The Node regression checks moving coincident nodes, reactivating a cached graph, suspension, reduced motion and idle behavior. It verifies 3,210 touch and mouse picks against the linear rule. Its optional comparison uses a fixed scheduler and hashes the emitted Float32 coordinates from each run. It compares those hashes for exact equality. The timing covers worker callback execution in Node. It excludes browser messaging, drawing, compositing and user input latency.

The browser regression checks 521 notes spanning three graph batches. It exercises duplicate links, self-links, missing and ambiguous names, finder priority, click, restored drag, neighbor response, filters, scope switching and idle behavior. Its optional startup comparison uses 6,100 synthetic notes plus 13 tags and 24,400 links. A SHA-256 comparison verifies ordered edge equality. The timer starts immediately before switching to Graph, with notes already loaded. It records the worker initialization request, first coordinate message and settled message. None of those is a displayed-frame metric. For a release comparison, alternate run order with both versions on the same machine and record thermal and power conditions.

## Canvas and pointer regression

```sh
node tests/night-graph-render.cjs /path/to/prior/ui/vault-map.js
```

The comparison records the sequence of fills with the same inputs, including overlapping nodes. It checks that the first drag wakes the solver immediately, repeated positions can coalesce and the final position is delivered before release or hiding. In the fixed fixture, initial color writes fell from 258 to 5 and hold messages from 20 to 3. Those are operation counts. Use actual browser measurements for drawing time and compositor cadence.
