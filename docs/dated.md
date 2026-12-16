# What did we know on day 28?

Open [Brane.html](../preview/Brane.html) locally. Click the vault name, choose **Open ZIP**, then select [Aftershift.zip](../preview/Aftershift.zip) intact. The example is fictional. ZIP edits stay in the snapshot until you export a new ZIP.

## A 90-second investigation

1. **0–20s** · In **T-103**, choose **Trace** to **T-201**. Both reports point to Long render on line 10. A common workload is a clue. Could the two reports be connected without it?
2. **20–40s** · Select **Try without** on Long render. All links finds a genuine trail through **Unit K8** and **Orbit**. But K8 was the replacement. It arrived on day 29, after the incident. This route is useful for navigation and insufficient to establish which family was installed.
3. **40–60s** · Choose **Dated evidence**. Enter **28** under **Known by day** and apply. T-103 names K6 on line 13. K6's ledger on line 5 says Terra. T-201 names R on line 12, whose line 3 says Orbit.
4. **60–90s** · Apply **31**. K6's corrected ledger now says Orbit. Open the citation on line 9. Its interval still ends on day 28. What changed was our information about K6. The two reports now share a family. The cause of either outage remains open.

![The retrospective comparison with the correction and both reports' sources](images/dated.png)

Try a cutoff of 27 to see an unknown result. For a stronger test, remove both fact lines from K6 in a disposable copy. K8 still exists, but it cannot supply the missing observation. **All links** returns to the unrestricted graph with your previously excluded node still excluded. The sidebar and editor always show the open collection. A cutoff filters the comparison only. It does not redact the other views, so never use it to control access.

## How to write evidence

Use one day numbering scheme across the collection. Supply a positive integer day (up to 4294967295), a single resolved wikilink with its exact full path without the extension, and the fields shown below. Use a separate plain line under 500 characters for each statement. Keep links out of code blocks and frontmatter. The browser offers the comparison for marked reports. Ordinary prose, inferred links and suggestions cannot establish a dated match.

In a report, name one asset and the day the incident occurred. The report must arrive on or after that day.

```text
@incident day=28 known=28 [[Inventory/Unit K6]]
```

In the asset note, record observations about a single comparable property such as component family. Keep old facts alongside corrections.

```text
@fact from=23 through=28 known=23 [[Families/Terra]]
@fact from=23 through=28 known=31 corrects=23 [[Families/Orbit]]
```

Each report uses its own incident day. A fact must cover that day, including either endpoint. Both the report and fact must have arrived by the selected cutoff. **All arrivals** considers the entire open snapshot. A correction identifies exactly one earlier arrival on the same asset for the same interval. A later timestamp by itself never resolves a disagreement. When two qualifying facts disagree, expect a conflict. Missing observations, malformed linked statements or ambiguous corrections can leave the result unknown. A limit of 4,096 examined links per comparison yields an incomplete result if exhausted before the checks finish. An excluded dependency cannot prove a connection.

This is a narrow structured comparison of two reports. It does not date arbitrary graph edges or infer facts from natural language. Keep facts about different properties in separate asset notes. The author supplies and maintains dates. Browser cutoff queries cannot recover a deleted statement.

## Query an import revision

Unzip Aftershift into an empty directory called `notes` and use a new Store database. Replace the filenames if needed.

```sh
brane-store import sample.db notes
brane-store trace-dated sample.db Alerts/T-103.md Tickets/T-201.md 1 28
brane-store trace-dated sample.db Alerts/T-103.md Tickets/T-201.md 1 31
```

Here `1` selects the archived import. `28` and `31` select different knowledge cutoffs within it. Store replays that revision and checks body integrity before the comparison. The bounded replay accepts up to 100,000 notes and 128 MiB of text. Larger inputs can return an error. This command has no counterpart in the Mac reader yet. **Trace** in the reader follows ordinary links at the chosen import revision. Store history, journals and exported Markdown contain plaintext. Deleting a source later does not erase old imports.

Run `python3 -B store/tests/dated.py /path/to/brane-store` for the revision and citation checks. The test imports a correction separately, then removes the observations and queries the earlier versions. It also moves a folder containing 520 files, changes an alias and tests removal and reappearance against an explicit ledger of expected quotes.
