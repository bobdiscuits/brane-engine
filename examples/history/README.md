# When did Saltglass Bridge open?

A fictional evidence archive for Brane. The two guidebooks disagree, a newspaper arrives late, and two communities disagree about the identity of the bridge. All pages and names are original inventions. The digit error simulates OCR. The pages are preserved as text, with no image scans or OCR dependency.

## Try it

Run these commands from the repository root using Python 3.9 or later. The destination must be new.

```sh
python3 -B examples/history/test_history.py -v
python3 -B examples/history/build.py ../saltglass
```

Open `../saltglass/Brane-History.html` locally with JavaScript enabled. That file alone carries the full public journal and the linked notes. The source `reader.html` is a template.

1. Select **First edition**, then **Revised edition**. Choose **Compare editions**. Each quoted passage includes its page and inclusive line span.
2. Select **Clipping found**. The 1912 newspaper entered the archive in 2024. Compare the machine reading of 1910 with the digit on line 3. Select **See correction**. The page fingerprint stays the same, and the recorded date changes.
3. Set **Published by** to 1912 and **Event year** to 1911. Move back one release and notice the empty result. Clear the filters, then move to **Identity disputed** and switch between the two interpretations.
4. Choose **Download notes**. In a fresh Brane window, select **Open ZIP** in the vault menu and choose `Saltglass.zip`. Start at **01 Saltglass Bridge**. The seven notes form a static reading guide. The JSON preserves the full journal.

Arrow keys, Home and End navigate focused timeline controls. The date selectors narrow the evidence list. Interpretations and the edition comparison reflect the selected release. Both downloads contain the entire public history.

## Recover a copy without Brane

Copy just `read.py` and the generated JSON files to an empty folder. Run the following there. The first command pins the reviewed digest, extracts the exact page bytes and shows the early transcription. The second appends the correction offline. Applying the same patch twice to the same tip is safe. A different base is rejected. Existing output files and folders are never replaced.

```sh
python3 -I -B read.py Saltglass.json --head b145b173e6a597df2085ed8218570ffbd07ebbbf2a0374552766bc10af1e0076 --through 2024-02-03 --published 1912-12-31 --year 1910 --pages pages
python3 -I -B read.py Before.json --apply Correction.json --save After.json
python3 -I -B read.py After.json --apply Correction.json --year 1911
python3 -I -B read.py Saltglass.json
```

`--through` selects a prefix of the archive by its recording date. `--pages` and `--save` operate on that whole prefix. `--published` and `--year` filter printed evidence by issue date and the claimed event year. The command line prints only opinions whose evidence is visible. `--head` checks the input before applying a patch.

## Portable format

* The JSON envelope carries `schema` equal to `brane.saltglass.v1`, an ordered `events` list and its last event digest in `head`. A patch adds `base` and includes only the appended events.
* An event includes an ID, title, attribution, recording day, explanation and previous event digest in `parent`. The first parent is 64 zeros. A digest is lowercase SHA-256 over UTF-8 JSON with keys sorted by Unicode code point, no extra whitespace, no ASCII escaping of non-ASCII characters and no final newline. Files add one LF. The fixture uses strings, integers, lists and objects only. IDs are unique within the journal.
* A `catalogue` entry preserves one page with edition, issue day and printed page number. Its SHA-256 covers UTF-8 text with LF after every line, including the last. Each reading cites a page ID and a 1-based inclusive line interval. Join those lines with one space. A checked reading must match exactly. The simulated OCR variant permits a differing year.
* A `correction` adds a checked reading over the same event and locator, retiring only its named OCR predecessor from the active view. An `opinion` cites active reading IDs. Community positions coexist and leave the evidence unchanged.

## Boundaries

`build.py` selects explicitly public records before constructing the chain. It requires a reviewed digest because the illustration and note prose describe this exact collection. Tests inject a transient random private value and require identical bytes across all five outputs. They also exercise replay with the source absent, bad links, altered records, malformed dates, invalid line ranges and incorrect patches. A hash detects changes relative to a trusted digest. It cannot authenticate an author or establish that a claim is correct.

The reader is a small reference example for a trusted local fixture. General ingestion, permissions enforcement, signatures, concurrent merges, large collections and safe handling of untrusted uploads remain outside this example.
