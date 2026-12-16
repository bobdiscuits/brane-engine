# Using Brane

## Three minutes with the sample

1. Play *Before the Beacon* in the first note, **The ninth signal**. Switch to **Graph** while listening. Try hiding notes to isolate the music credits, then toggle notes back on. Drag the map or zoom with the wheel.
2. Open **Trace**. The sample destination is **Side B**. Follow the route through *Low Water*. Every step cites a line of Markdown or a track's embedded metadata. The **Video outline** download turns the route into an editable production draft with prompts for footage, evidence and interpretation.
3. Open **Glass Tide**, seek to a moment and press **Note** on the player. Create the draft and write what you heard. Switch to Read and follow the underlined timestamp to seek back to it.
4. Choose **Discover** from the connections pane. On a note it suggests other notes and gives reasons. On a track it compares recordings by sound. **Connect** creates an editable Markdown note linking two items.
5. Open the palette icon beside Brane. Choose from 12 palettes, pick a custom accent, or change the reading font and size. Preferences use local browser storage where available.

The **Signal Archive** is a fictional story told across twelve notes and two original stereo miniatures. The sleeve art is generated from the album title. The music is produced from scratch with [tools/demo_music.py](../tools/demo_music.py) using Python, NumPy and FFmpeg. The tagged recordings are already included.

## Bring your own collection

Click **Signal Archive** to open the vault menu. Try a copy of your vault first. The app never loads Obsidian plugins or alters hidden settings folders.

| Way to start | How changes are kept |
| --- | --- |
| New vault | Begin with Home.md in memory. Use Vault ZIP before leaving. |
| Open folder | In a browser that grants directory access, Save writes the current Markdown file. It requests permission, checks the prior contents and refuses detected conflicts. Reopen the folder for external changes. |
| Import snapshot | Read a selected folder as temporary copies. Export individual Markdown files or a fresh ZIP. |
| Open ZIP | Restore a ZIP produced by Brane as a snapshot. The reader checks paths, structure and CRC32 before replacing the collection. For ordinary ZIPs, extract them first and open the folder. |
| Sample vault | Save individual sample notes to this browser. Clearing browser data, switching profiles or moving the HTML may lose this state. Reset sample replaces saved sample edits. |

### Draft recovery

The clock in the footer and the vault menu open Draft recovery. When enabled (default), Brane stores text in this browser's IndexedDB, separate from writing to disk. It attempts a checkpoint after 400 ms idle or about two seconds of ongoing typing, and on navigation. Very recent keystrokes may still be lost. A disabled or full store can prevent checkpoints. Keep saving normally. The sample uses the existing browser sample storage key.

Each tab and vault load has a separate random session ID. Each note path keeps up to three revisions in that session. Recovery lists sessions for this app path, including other vaults with the same name. When an open folder has a readable handle at the same path, Brane compares the disk text to the original base by SHA-256 and checks again before copying. If the disk changes during review, read the updated comparison and choose Restore copy again. Without a readable handle, check the loaded text or the checkpoint alone. A matching path or hash does not establish vault identity. **Restore copy** creates an unsaved note under `Recovered/`. Export downloads the selected revision. Neither operation overwrites the original.

Saving or reverting clears this session's checkpoints for that note. Groups older than seven days since the last checkpoint are pruned when recovery is checked. Forget versions removes a selected group. Turning off new checkpoints leaves existing copies. The text is local and unencrypted. Browser profiles, origin, file path, private mode and clearing site data can affect availability. Keep original media and vault backups.

### Media and backup safety

- **Media** or drag and drop adds recordings and supported attachments to this session. Use **Vault ZIP** to keep them with drafts, or choose **Media → Copy additions to folder** in a writable folder. That command asks before copying and skips existing names. Saving a note alone does not copy its audio.
- **Vault ZIP** includes the loaded Markdown, including unsaved text, and original bytes of loaded media. Derived artist and album pages are rebuilt from tags. It omits hidden paths, skipped files, other extensions, and application settings. Keep the original vault and check the download. A ZIP export does not clear the unsaved warning.
- **Reopening larger exports.** When edited Markdown exceeds 4 MiB per note or 40 MiB in total, ZIP export still includes the complete loaded content within the archive limits. Brane warns that Open ZIP cannot load it. Extract the archive and split large notes or open smaller folders in a separate working copy.
- Files are local. The HTML bundles its modules, code, demo and styles. It makes no API requests. Raw HTML appears as text, external media requests are disabled, and PDFs are represented by file nodes. Inspect excerpts before sharing exported Markdown.
- Saving uses a text comparison before and during the write. This cannot eliminate every race with concurrent editors or sync clients. New file creation may leave an empty placeholder if interrupted. Keep versioned backups. Import preserves an initial UTF-8 BOM and detects CRLF. Mixed line endings may be normalized when edited.

### Links that travel

| Syntax | Behavior |
| --- | --- |
| `[[Research/Question#Evidence\|the evidence]]` | A link to a heading with custom display text |
| `[source](../Logs/Day%201.md)` | Relative Markdown link |
| `![[Music/Glass Tide.mp3]]` | An inline player when placed on a line by itself |
| `[[Music/Glass Tide.mp3#t=6.50\|listen here]]` | A Brane timestamp link that opens and seeks to 6.5 seconds |
| `[[Music/Glass Tide.mp3#t=6.50,7.00\|loop]]` | Open a half-second loop in Brane |
| `[[Attachments/Map.png]]` | Open a file node with a preview when supported |

Real filenames take priority over a matching note stem. Use an explicit .md extension to select that note. A matching name in the same folder wins for bare links. Ambiguous remaining choices prompt for selection and produce no inferred edge. Links to the virtual @Albums and @Artists pages are specific to Brane and depend on metadata staying stable.

### Controls

| Action | Gesture |
| --- | --- |
| Find | Ctrl / Cmd + K, then enter words, "quoted phrases", #tag or path:folder. Combine terms to narrow results. |
| Edit or read | Ctrl / Cmd + E |
| Preview | Toggle Preview in Edit. Narrow screens stack the panes. |
| Format | Select text and use Ctrl / Cmd + B or I. Tab indents, Shift + Tab outdents, Escape then Tab leaves the editor. |
| Save | Ctrl / Cmd + S |
| Link | Type two opening brackets or select text and press Link. |
| Organize | Use Folder/Title in New note. Save the draft to create the file. |
| Listen | Use the seek bar. Left and right arrows jump five seconds. Shift adjusts by a quarter second. |
| Explore | In Graph, toggle types or Direct. Arrow keys pan, plus and minus zoom, Home resets. |

## How connections work

- **Trace** uses breadth-first search through explicit links and embedded credits in both directions. It chooses one shortest route by hop count. The route explains navigation and does not establish causation. A source excerpt is capped at 500 characters.
- **Music** groups album titles with their album artist, falling back to track artist and then folder for missing credits. Different releases with identical names and credits can merge. Compilations with inconsistent tags can split. No online catalog lookup occurs.
- **Related notes** uses title mentions, tags, shared neighbors and uncommon words in a bounded sample of prose. Text inside code and links is excluded from the word comparison. Suggestions never change the underlying graph.
- **Similar sounds** compares spectral balance, tonal peaks and changes in level with a Rust FFT. The browser decodes eligible recordings to mono at 22,050 Hz for analysis. The first 30 seconds of each track are compared against up to 30 candidates. The panel returns up to five close matches with a heuristic score of at least 0.80. This is a listening aid. It cannot identify a sample, establish authorship or infer influence.

## Scope and limits

The notebook uses Rust compiled to WebAssembly. The native CLI reads folders and the separate revision store keeps its SQLite database outside the source folder. The Mac archive reader is read-only. Folder watching, rename propagation, sync, automatic conflict resolution and installation of executable third-party add-ons remain outside this alpha.

- Browser intake supports 12,000 files per folder, 40 MiB of Markdown in total, and 4 MiB per UTF-8 Markdown file. Invalid, oversized and hidden notes are skipped. ZIP size is capped at 512 MiB, including headers. Nonportable or colliding archive paths stop export.
- Accepted audio names include MP3, WAV, FLAC, AIFF, M4A, Opus, Ogg, AAC and WebM. Tag extraction depends on file format and is skipped over 64 MiB. Playback depends on browser codecs. Waveforms and acoustic comparison require decodable audio up to 16 MiB and ten minutes. The simple seek control can still work on longer recordings.
- The reader shows at most three distinct inline players per note. JPG, PNG, WebP, GIF and AVIF nodes can preview images under 32 MiB. Video preview uses the browser's decoder for MP4, MOV and MKV. Other supported files can still be linked.
- The sidebar preview displays up to eight neighbors. Graph → Local displays up to 96 nearby items. Graph → Vault displays the whole collection. Search and Trace use the entire loaded collection. Frontmatter support covers common simple tags and alias lists. Block references, transclusion and full YAML handling are incomplete.

## The interactive graph

**Vault** opens by default for collections above 96 items. It renders each loaded item and, optionally, each unique note tag. Graph settings can hide tags, media and support files, and unlinked items. The count includes tag memberships when tags are visible. Rust supplies resolved links. Bidirectional and repeated links become one line, and unresolved, ambiguous and self links are omitted. Graph → **Local** keeps the neighborhood and the Trace overlay.

- Drag a node to pull its neighbors. Release to settle. The Vault layout uses damped springs and Barnes–Hut repulsion in an offline worker. Local uses springs anchored to the original Rust layout. Neither changes the vault.
- Drag the background to pan, pinch or scroll to zoom, and choose Fit or press Home to recenter. Click a node to open the item. Tag nodes search the sidebar. Use Find a node and Return to center a result, then Return again to open it.
- The sliders adjust repulsion, link length and centering. Reset graph restores defaults. Positions and controls are session-only. The first layout and indexing can take a moment. A later edit rebuilds the graph.
- A dedicated Blob worker contains the bundled solver and receives numeric indices, coordinates and simulation settings only. No remote scripts or network requests are required.
