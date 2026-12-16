// Portable ZIP32 snapshots, store method only. The reader accepts exactly the writer’s format.
const { exportVaultZip, readBraneZip } = (() => {
  const maxBytes = 512 * 1024 * 1024;
  const maxEntries = intake.files;
  const utf8 = new TextEncoder();
  const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
    for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
    return i >>> 0;
  });
  let exporting = false;

  function safeName(path, seen) {
    if (typeof path !== 'string' || !path || path.length > 4096 || /[\ud800-\udfff]/u.test(path))
      throw Error('A file has a missing, invalid, or overly long name. Rename it and retry.');
    const pieces = path.split('/');
    if (pieces.length > 96) throw Error('The folder structure is too deep. Export a subfolder.');
    let parent = seen;
    for (const [i, part] of pieces.entries()) {
      // Check portability without rewriting the stored name or breaking wiki links.
      const canon = part.normalize('NFKC').toUpperCase().toLowerCase().normalize('NFC');
      // Fullwidth Japanese punctuation is legal on disk. Allow U+FF1A
      // only in known bundled basenames. Keep compatibility folding for
      // collision checks, and reject ASCII colons and all path separators.
      const checkName = i === pieces.length - 1 && edition?.wideNames.has(path)
        ? part.replaceAll('：','_').normalize('NFKC') : canon;
      if (
        !part ||
        /^\.|[ .]$/.test(canon) ||
        /[\x00-\x1f\x7f-\x9f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/.test(checkName) ||
        /^(con|prn|aux|nul|conin\$|conout\$|com[0-9]|lpt[0-9]) *(?:\.|$)/.test(canon) ||
        utf8.encode(part).length > 255
      )
        throw Error(
          'Unsafe or nonportable name “' +
            part.slice(0, 90) +
            '” in “' +
            path.slice(0, 160) +
            '”. Rename it and retry.',
        );

      const directory = i < pieces.length - 1;
      const prev = parent.get(canon);
      if (prev && !(prev.directory && directory && prev.part === part))
        throw Error(
          'Conflicting file or folder names near “' +
            path.slice(0, 160) +
            '”. Check spelling, case and Unicode.',
        );
      if (!prev) parent.set(canon, { directory, part, children: directory ? new Map() : null });
      parent = parent.get(canon).children;
    }
    const name = utf8.encode(path);
    if (name.length > 4096) throw Error('A path exceeds 4096 UTF-8 bytes. Shorten it first.');
    return name;
  }

  function snapshot() {
    const entries = [];
    const seen = new Map();
    let size = 22; // End of central directory.
    for (const file of files) {
      if (file.kind === 'album' || file.kind === 'artist') continue;
      if (entries.length >= maxEntries)
        throw Error('A ZIP can contain up to 12,000 files here. Try a smaller folder.');
      const path = file.path;
      const name = safeName(path, seen);
      let blob;
      if (!file.kind || file.kind === 'note') {
        if (typeof file.text !== 'string') throw Error('Missing Markdown for ' + path);
        if (file.text.length > maxBytes - size) throw Error('This backup exceeds 512 MiB.');
        blob = new Blob([file.text]);
      } else if ((file.kind === 'track' || file.kind === 'attachment') && file.blob instanceof Blob) {
        blob = file.blob;
      } else {
        throw Error('Missing media bytes for “' + path + '”. Reopen the source folder and retry.');
      }
      size += 30 + 46 + 2 * name.length + blob.size;
      if (size > maxBytes) throw Error('This backup exceeds 512 MiB. Export a smaller folder.');
      entries.push({ name, path, blob });
    }
    if (!entries.length) throw Error('Open a folder with notes or media before exporting.');
    return { entries, size };
  }

  // Matching local and central records. No compression, encryption, or data descriptors.
  function header(central, entry, crc, offset, date, time) {
    const record = new DataView(new ArrayBuffer(central ? 46 : 30));
    record.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
    if (central) {
      record.setUint16(4, 20, true);
      record.setUint32(42, offset, true);
    }
    const base = central ? 6 : 4;
    record.setUint16(base, 20, true);
    record.setUint16(base + 2, 0x0800, true); // UTF-8.
    record.setUint16(base + 6, time, true);
    record.setUint16(base + 8, date, true);
    record.setUint32(base + 10, crc, true);
    record.setUint32(base + 14, entry.blob.size, true);
    record.setUint32(base + 18, entry.blob.size, true);
    record.setUint16(base + 22, entry.name.length, true);
    return record;
  }

  async function freezeBytes(entry, checkpoint) {
    let lastYield = Date.now();
    let crc = 0xffffffff;
    const body = [];
    // Freeze exactly the bytes checksummed, even if the disk file changes later.
    const block = 1024 * 1024;
    for (let start = 0; start < entry.blob.size; start += block) {
      if (checkpoint) await checkpoint();
      let bytes;
      try {
        bytes = new Uint8Array(await entry.blob.slice(start, start + block).arrayBuffer());
        if (bytes.length !== Math.min(block, entry.blob.size - start)) throw Error();
      } catch {
        throw Error(
          'Could not read “' + entry.path + '”. Check the source file and reopen the folder.',
        );
      }
      for (let j = 0; j < bytes.length; j++) crc = crcTable[(crc ^ bytes[j]) & 255] ^ (crc >>> 8);
      body.push(new Blob([bytes]));
      if (Date.now() - lastYield > 75) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        lastYield = Date.now();
      }
    }
    crc = (crc ^ 0xffffffff) >>> 0;

    return { crc, body };
  }

  const mediaTypes = new Map(
    Object.entries({
      md: 'text/markdown',
      mp3: 'audio/mpeg',
      flac: 'audio/flac',
      wav: 'audio/wav',
      ogg: 'audio/ogg',
      oga: 'audio/ogg',
      opus: 'audio/ogg',
      m4a: 'audio/mp4',
      mp4a: 'audio/mp4',
      aif: 'audio/aiff',
      aiff: 'audio/aiff',
      aac: 'audio/aac',
      webm: 'audio/webm',
      pdf: 'application/pdf',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      gif: 'image/gif',
      mp4: 'video/mp4',
      mov: 'video/quicktime',
      mkv: 'video/x-matroska',
      avif: 'image/avif',
    }),
  );

  function check(valid) {
    if (!valid)
      throw Error(
        'Expected an intact Brane ZIP. For another ZIP format, unzip it manually and use Import snapshot.',
      );
  }

  async function readBraneZip(file, progress) {
    if (!(file instanceof Blob) || file.size > maxBytes)
      throw Error('Open ZIP supports Brane archives up to 512 MiB.');
    check(file.size >= 22);
    const tailStart = file.size - 22;
    const tail = new DataView(await file.slice(tailStart).arrayBuffer());
    check(
      tail.byteLength === 22 &&
        tail.getUint32(0, true) === 0x06054b50 &&
        tail.getUint32(4, true) === 0 &&
        tail.getUint16(20, true) === 0,
    );
    const count = tail.getUint16(8, true);
    if (count > maxEntries)
      throw Error(
        'The ZIP contains more than 12,000 files. Unzip it manually and open a smaller folder.',
      );
    check(count > 0 && tail.getUint16(10, true) === count);
    const length = tail.getUint32(12, true),
      start = tail.getUint32(16, true);
    check(start + length === tailStart && length >= 47 * count && length <= (46 + 4096) * count);
    const directory = new DataView(await file.slice(start, tailStart).arrayBuffer());
    check(directory.byteLength === length);
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const seen = new Map(),
      entries = [];
    let cursor = 0,
      offset = 0;
    for (let i = 0; i < count; i++) {
      if (progress && i%128===0) await progress('Checking paths',i,count);
      check(cursor + 46 <= length);
      const size = directory.getUint32(cursor + 24, true);
      const nameSize = directory.getUint16(cursor + 28, true);
      const crc = directory.getUint32(cursor + 16, true);
      const date = directory.getUint16(cursor + 14, true),
        time = directory.getUint16(cursor + 12, true);
      check(nameSize > 0 && nameSize <= 4096 && cursor + 46 + nameSize <= length);
      const name = new Uint8Array(directory.buffer, cursor + 46, nameSize);
      let path;
      try {
        path = decoder.decode(name);
      } catch {
        throw Error('ZIP paths must be valid UTF-8. Unzip manually to inspect this archive.');
      }
      safeName(path, seen);
      const payload = offset + 30 + nameSize;
      check(payload + size <= start);
      const entry = { path, name, blob: {size} };
      // Comparing full regenerated headers checks offsets, sizes, flags, method,
      // and rejects attributes such as symlinks, extra fields and encryption.
      const central = new Uint8Array(header(true, entry, crc, offset, date, time).buffer);
      check(central.every((v, j) => directory.getUint8(cursor + j) === v));
      entries.push({ entry, offset, date, time, crc });
      cursor += 46 + nameSize;
      offset = payload + size;
    }
    check(cursor === length && offset === start);
    // A disk-backed Blob slice can entail an IPC round trip. Read a bounded,
    // contiguous window, then verify *each* local header and CRC from those bytes.
    if (progress) {
      const warning = zipReopenWarning(entries.map(e=>e.entry));
      if (warning) throw Error(warning);
    }
    const verified = [], windowSize = 2 * 1024 * 1024;
    let block = new Uint8Array(), base = 0;
    for (const { entry, offset, date, time, crc } of entries) {
      if (progress && verified.length%128===0) await progress('Verifying files',verified.length,count);
      const { path, name, blob:{size} } = entry;
      const payload = offset + 30 + name.length;
      const small = payload + size - offset <= windowSize;
      if (base + block.length < (small ? payload + size : payload)) {
        base = offset;
        const stop = small ? Math.min(start,base + windowSize) : payload;
        block = new Uint8Array(await file.slice(base,stop).arrayBuffer());
        check(block.length===stop-base);
      }
      const local = block.subarray(offset-base,payload-base);
      const expected = new Uint8Array(header(false, entry, crc, offset, date, time).buffer);
      check(expected.every((v, j) => local[j] === v) && name.every((v, j) => local[j + 30] === v));
      let body;
      if (small) {
        const bytes = block.subarray(payload-base,payload-base+size);
        let sum = 0xffffffff;
        for (let i=0; i<bytes.length; i++) sum = crcTable[(sum ^ bytes[i]) & 255] ^ (sum >>> 8);
        body = {crc:(sum ^ 0xffffffff) >>> 0, body:[bytes]};
      } else {
        entry.blob = file.slice(payload,payload + size);
        body = await freezeBytes(entry,progress && (()=>progress('Verifying files',verified.length,count)));
      }
      if (body.crc !== crc)
        throw Error('ZIP checksum failed for “' + path.slice(0, 160) + '”. Try another copy.');
      const basename = path.split('/').pop();
      const type =
        mediaTypes.get(basename.split('.').pop().toLowerCase()) || 'application/octet-stream';
      if (small && progress && /\.md$/i.test(path)) {
        // Keep only this note's immutable snapshot, not the whole media window.
        verified.push({path, verifiedBytes:body.body[0].slice()});
      } else verified.push({ path, file: new File(body.body, basename, { type }) });
    }
    return verified;
  }

  async function zip(entries, size) {
    const data = [],
      directory = [];
    const now = new Date();
    const date =
      ((Math.min(2107, Math.max(1980, now.getFullYear())) - 1980) << 9) |
      ((now.getMonth() + 1) << 5) |
      now.getDate();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >>> 1);
    let offset = 0;
    for (const entry of entries) {
      const { crc, body } = await freezeBytes(entry);
      data.push(header(false, entry, crc, offset, date, time), entry.name, ...body);
      directory.push(header(true, entry, crc, offset, date, time), entry.name);
      offset += 30 + entry.name.length + entry.blob.size;
    }
    const tail = new DataView(new ArrayBuffer(22));
    tail.setUint32(0, 0x06054b50, true);
    tail.setUint16(8, entries.length, true);
    tail.setUint16(10, entries.length, true);
    tail.setUint32(12, size - offset - 22, true);
    tail.setUint32(16, offset, true);
    const archive = new Blob([...data, ...directory, tail], { type: 'application/zip' });
    if (archive.size !== size) throw Error('ZIP size mismatch. Try a smaller folder.');
    return archive;
  }

  async function exportVaultZip() {
    if (exporting) return toast('A ZIP export is already running.');
    exporting = true;
    try {
      if (files.length) flush();
      const { entries, size } = snapshot();
      const warning = zipReopenWarning(entries);
      toast('Preparing ' + entries.length + ' files for download…', 60000);
      const archive = await zip(entries, size);
      const anchor = document.createElement('a');
      const url = URL.createObjectURL(archive);
      try {
        anchor.href = url;
        anchor.download = 'Brane-vault-' + new Date().toISOString().slice(0, 10) + '.zip';
        document.body.appendChild(anchor);
        anchor.click();
        if (warning) toast('ZIP requested. ' + warning, 16000);
        else toast('ZIP requested for loaded notes and media only. Use Open ZIP to reopen it.', 8000);
      } finally {
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 120000);
      }
    } catch (error) {
      toast('Could not export ZIP. ' + (error.message || 'Check the files and try again.'), 12000);
    } finally {
      exporting = false;
    }
  }
  return { exportVaultZip, readBraneZip };
})();

// Backups may exceed the editor's limits. Keep every byte and explain how to
// recover the files. Both the frozen export and verified import use UTF-8 sizes.
function zipReopenWarning(entries) {
  let total = 0;
  for (const {path, blob, file, verifiedBytes} of entries) {
    if (!/\.md$/i.test(path)) continue;
    const bytes = verifiedBytes?.length ?? (blob || file).size;
    if (bytes > intake.noteBytes)
      return 'Open ZIP cannot load a note over 4 MiB. Extract the ZIP and split oversized notes in a copy.';
    total += bytes;
  }
  return total > intake.markdownBytes
    ? 'Open ZIP cannot load over 40 MiB of Markdown. Extract the ZIP and open smaller folders.'
    : '';
}
