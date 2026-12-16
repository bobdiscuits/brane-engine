# Search the current vault or an older import

The notebook, read-only folder CLI and SQLite Store use [one Rust parser](src/search.rs). Conditions are combined with AND. Ordinary text matches a substring of the path or body. Double quotes preserve order, punctuation and the spaces between words.

| Query | Match |
| --- | --- |
| `violet trestle` | Both words, anywhere and in either order |
| `"violet trestle"` | The two words together, in this order, separated by one space |
| `path:"Case files" "queue depth"` | A path containing *Case files* and the phrase *queue depth* |
| `#traffic "violet trestle"` | A tag starting with *traffic* and the complete phrase |
| `"#marker" "path:lane"` | Two literal strings. The quoted prefixes do not activate filters. |

Try the first two queries in [Trestle.zip](preview/Trestle.zip). In the browser, return to **Read** and select the search box on the left. The unquoted query finds three reports. The phrase leaves **Work-0000**. Reverse the two words inside the quotes to find **Work-0001**.

In a POSIX shell, put single quotes around the query so the inner double quotes reach Brane.

```sh
brane demo search '"ninth signal"'
brane-store search current.db 'path:"Case files" "queue depth"'
brane-store search-at current.db 2 '"queue depth"' 40 0 --indexed
```

Replace `current.db` and the revision number with a verified local Store example. The optional indexed path narrows the candidates and checks them using the same matching rules. Historical queries can fall back to a full scan.

## Limits

- Use straight double quotes. A phrase cannot span a newline. Empty, mixed or unfinished quotes fall back to literal tokens. There are no escapes, regular expressions, stemming or wildcards.
- Case comparison uses Unicode lowercasing without normalization. A single quoted phrase favors paths containing the phrase. An unquoted `#tag` is a prefix test. A quoted string containing that text searches literal characters.
- The Store accepts up to 4,096 UTF-8 bytes and 64 whitespace-separated components, including words inside quotes. The Mac search field also caps input at 1,024 UTF-16 units.
- Graph **Find a node**, the Marketplace catalog, Caseboard filters and media finders are separate controls.

## Regression checks

From the root after following [the build instructions](DEVELOPER.md), run the test with the matching HTML and Store executable. The browser option needs Node Playwright.

```sh
node tests/phrases.cjs preview/Brane.html ../bin/brane-store
node tests/phrases.cjs preview/Brane.html ../bin/brane-store --browser --varied tests/dispatches.cjs
node tests/trestle.cjs preview/Brane.html preview/Trestle.zip
```

These checks compare ordered results in WebAssembly, current and historical Store queries, and the reader transport. They include repeated spaces, literal prefixes, non-ASCII text, invalid quotes, live edits and a complete ZIP import.
