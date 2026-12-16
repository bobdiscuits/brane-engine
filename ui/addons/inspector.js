// Both views consume immutable host snapshots. Keep all state and events inside the mount.
const {mountInspector, mountTags} = (() => {
  function node(type, cls, text) {
    const el = document.createElement(type);
    if (cls) el.className = 'bri-' + cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function button(cls, label, run) {
    const el = node('button', cls, label);
    el.type = 'button';
    el.onclick = run;
    return el;
  }
  function view(root, kind) {
    const box = node('div');
    box.className = 'bri';
    box.dataset.biView = kind;
    const content = node('div', 'content');
    box.append(content);
    root.replaceChildren(box);
    return content;
  }
  function search(label, change) {
    const input = node('input', 'search');
    input.type = 'search';
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    input.dataset.biSearch = '';
    input.oninput = () => change(input.value.trim().toLowerCase());
    return input;
  }
  function count(n, noun) {
    return n.toLocaleString() + ' ' + noun + (n === 1 ? '' : 's');
  }
  function status() {
    const el = node('div', 'status');
    el.setAttribute('role', 'status');
    el.setAttribute('aria-atomic', 'true');
    return el;
  }
  function openButton(api, note, label) {
    const open = button('open', label, () => api.open(note.id));
    open.dataset.biOpen = note.id;
    open.title = note.path;
    open.setAttribute('aria-label', 'Open ' + note.path);
    const arrow = node('span', null, '↗');
    arrow.setAttribute('aria-hidden', 'true');
    open.append(arrow);
    return open;
  }
  // Fixed-size pages keep controls reachable without allocating a row for every file/tag.
  function pages(label, size, render) {
    const head = node('div','navigation'), info = status(), list = node('div','list');
    const prev = button('arrow', '←', () => change(-1));
    const next = button('arrow', '→', () => change(1));
    prev.setAttribute('aria-label', 'Previous ' + label + 's');
    next.setAttribute('aria-label', 'Next ' + label + 's');
    list.setAttribute('role','list');
    list.setAttribute('aria-label',label);
    head.append(info, prev, next);
    let data = [], start = 0, empty = '';
    function change(delta) {
      start = Math.max(0, start + delta * size);
      paint();
      if (delta > 0 && next.disabled) prev.focus();
      if (delta < 0 && prev.disabled) next.focus();
    }
    function paint() {
      const end = Math.min(start + size, data.length);
      const many = data.length > size;
      info.textContent = many ? (start+1) + '–' + end + ' of ' + count(data.length, label) : count(data.length, label);
      prev.hidden = next.hidden = !many;
      prev.disabled = !start;
      next.disabled = end >= data.length;
      list.replaceChildren();
      if (!data.length) {
        const notice = node('div','empty',empty);
        notice.setAttribute('role','listitem');
        list.append(notice);
      }
      for (const item of data.slice(start, end)) {
        const row = node('div','row');
        row.setAttribute('role','listitem');
        row.append(render(item));
        list.append(row);
      }
    }
    return {head, list, update(items, message, reset = true) {
      data = items;
      empty = message;
      if (reset || start >= data.length) start = 0;
      paint();
    }};
  }

  // Extract only the visited lines. A single very long source line must not
  // expand an entire page or force a split of a multi-megabyte note.
  function excerpt(note, issue) {
    const text = note.text;
    let start = 0;
    for (let n = 1; n < issue.line; n++) {
      const end = text.indexOf('\n', start);
      if (end < 0) return null;
      start = end + 1;
    }
    const end = text.indexOf('\n', start);
    const line = text.slice(start, end < 0 ? undefined : end).trim();
    if (!line) return null;
    const quote = node('div', 'quote');
    const hit = line.indexOf(issue.target);
    if (hit < 0) {
      quote.textContent = line.slice(0, 280) + (line.length > 280 ? '…' : '');
    } else {
      const after = hit + issue.target.length;
      quote.append((hit > 116 ? '…' : '') + line.slice(Math.max(0, hit-116),hit),
        node('mark',null,issue.target.slice(0,160) + (issue.target.length > 160 ? '…' : '')),
        line.slice(after,after+116) + (line.length > after+116 ? '…' : ''));
    }
    return quote;
  }

  function mountInspector(root, api) {
    const panel = view(root, 'inspector');
    const notes = api.notes();
    const byId = new Map(notes.map(n => [n.id, n]));
    const connected = new Set(), groups = {broken:[], ambiguous:[], orphans:[]};
    for (const note of notes) {
      for (const to of note.links) {
        if (to !== note.id) {
          connected.add(note.id);
          connected.add(to);
        }
      }
      for (const issue of note.issues) {
        if (!issue.matches.length) groups.broken.push({note, issue});
        else if (issue.matches.length > 1) groups.ambiguous.push({note, issue});
      }
    }
    for (const note of notes) if (!connected.has(note.id)) groups.orphans.push({note});
    const filters = [
      ['broken', 'Broken', 'No local file matches these targets. Check the spelling or the path.'],
      ['ambiguous', 'Ambiguous', 'Several items match each target. Compare the candidates before using a full path.'],
      ['orphans', 'Orphans', 'These notes have no resolved links to or from another item. Self-links are ignored.'],
    ];
    let kind = filters.find(([k]) => groups[k].length)?.[0] || 'broken', query = '';
    const picks = node('div', 'stats'), hint = node('div','hint');
    picks.setAttribute('role','group');
    picks.setAttribute('aria-label','Link categories');
    const field = search('Filter by source or target', term => { query = term; update(); });
    const results = pages('result', 16, ({note, issue}) => {
      const card = node('div','entry');
      const row = node('div','line');
      const title = issue ? issue.target : note.title;
      const name = node('strong','name', title.length > 260 ? title.slice(0,260) + '…' : title);
      name.title = title;
      row.append(name, openButton(api, note, issue ? 'Open source' : 'Open note'));
      card.append(row, node('div', 'path', note.path + (issue ? ' · Line ' + issue.line : '')));
      if (issue) {
        const quote = excerpt(note, issue);
        if (quote) card.append(quote);
        if (issue.matches.length) {
          const matches = node('div','matches');
          matches.append(node('span','hint',count(issue.matches.length,'candidate')));
          for (const id of issue.matches.slice(0,4)) {
            const target = byId.get(id);
            if (target) matches.append(openButton(api,target,target.path));
            else matches.append(node('span','hint','Media or derived item'));
          }
          if (issue.matches.length > 4) matches.append(node('span','hint','+' + (issue.matches.length - 4) + ' more'));
          card.append(matches);
        }
      }
      return card;
    });
    for (const [key, label] of filters) {
      const choice = button('stat', null, () => { kind = key; update(); });
      choice.dataset.biKind = key;
      choice.append(node('span', null, label), node('b',null,groups[key].length.toLocaleString()));
      picks.append(choice);
    }
    function update() {
      for (const choice of picks.children)
        choice.setAttribute('aria-pressed', String(choice.dataset.biKind === kind));
      hint.textContent = filters.find(([k]) => k === kind)[2];
      const rows = groups[kind];
      const filtered = query ? rows.filter(({note,issue}) =>
        note.path.toLowerCase().includes(query) || note.title.toLowerCase().includes(query) ||
        issue?.target.toLowerCase().includes(query)) : rows;
      const none = {broken:'All indexed targets have a match.', ambiguous:'No ambiguous targets.', orphans:'Every note connects to another item.'};
      results.update(filtered, !notes.length ? 'Open a vault with Markdown notes to inspect its links.' :
        rows.length ? 'No results for this filter. Clear the search to see this category.' : none[kind]);
    }
    panel.append(node('div','kicker',count(notes.length,'note') + ' checked'), picks, hint, field, results.head, results.list);
    update();
  }

  function mountTags(root, api) {
    const panel = view(root,'tags'), notes = api.notes();
    const selected = new Set(), index = new Map();
    for (const note of notes) {
      for (const tag of note.tags) {
        if (!index.has(tag)) index.set(tag, new Set());
        index.get(tag).add(note.id);
      }
    }
    const tags = Array.from(index.keys()).sort((a,b) => index.get(b).size - index.get(a).size || a.localeCompare(b));
    let query = '';
    const top = node('div', 'line'), chips = node('div','chips');
    const hint = node('div','hint');
    hint.setAttribute('role','status');
    const clear = button('clear','Clear', () => { selected.clear(); update(); field.focus(); });
    clear.dataset.biClear = '';
    const save = button('save','Save as view', () => {
      const values = [...selected];
      const title = values.map(tag => '#' + tag.replaceAll('/', ' › ')).join(' + ');
      api.saveView(title.length <= 64 ? title : 'View of ' + count(values.length, 'tag'), values);
    });
    save.dataset.biSave = '';
    top.append(node('div','kicker', count(index.size,'tag') + ' across ' + count(notes.length,'note')), clear, save);
    const columns = node('div','columns'), dictionary = node('div','dictionary'), matches = node('div','results');
    const field = search('Find a tag', term => { query = term.replace(/^#/, ''); filterTags(); });
    const choices = pages('tag', 12, tag => {
      const total = index.get(tag).size;
      const btn = button('pick',null,() => toggle(tag));
      btn.dataset.biTag = tag;
      btn.title = '#' + tag + ' · ' + count(total,'note');
      btn.setAttribute('aria-pressed', String(selected.has(tag)));
      btn.append(node('span', 'taglabel', '#'+tag), node('span','amount', total.toLocaleString()));
      btn.style.setProperty('--bri-share', (100 * total / notes.length) + '%');
      return btn;
    });
    const results = pages('note', 15, note => {
      const card = button('note',null,() => api.open(note.id));
      card.dataset.biOpen = note.id;
      card.title = note.path;
      card.append(node('strong','name', note.title), node('span','path', note.path));
      if (note.tags.length) {
        const tags = node('span','rowtags');
        for (const tag of note.tags.slice(0,6)) {
          const t = node('span', 'badge', '#' + tag);
          if (selected.has(tag)) t.classList.add('bri-on');
          tags.append(t);
        }
        if (note.tags.length > 6) tags.append(node('span','hint','+' + (note.tags.length-6)));
        card.append(tags);
      }
      return card;
    });
    function filterTags() {
      choices.update(query ? tags.filter(tag => tag.includes(query)) : tags,
        tags.length ? 'No tags match this search.' : 'Add #tags to a note to start exploring.');
    }
    function toggle(tag) {
      if (selected.has(tag)) selected.delete(tag);
      else selected.add(tag);
      update();
    }
    function update() {
      const values = [...selected];
      clear.hidden = !values.length;
      const invalid = values.some(tag => tag.length > 96 ||
        !/^[\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*$/u.test(tag));
      save.disabled = !values.length || values.length > 32 || invalid;
      chips.hidden = !values.length;
      chips.replaceChildren();
      for (const tag of values.slice(-32)) {
        const remove = button('chip', '#' + tag + ' ×', () => {
          toggle(tag);
          (chips.firstElementChild || field).focus();
        });
        remove.setAttribute('aria-label', 'Remove #' + tag);
        chips.append(remove);
      }
      if (values.length > 32) chips.prepend(node('span','hint','+' + (values.length-32) + ' earlier'));
      for (const btn of choices.list.querySelectorAll('[data-bi-tag]')) {
        const pressed = selected.has(btn.dataset.biTag);
        btn.setAttribute('aria-pressed', String(pressed));
      }
      hint.textContent = values.length > 32 ? values.length + ' tags selected. Choose up to 32 to save this view.' :
        invalid ? 'To save, choose tags up to 96 characters using letters, numbers, underscores, hyphens or slashes between segments.' :
        'Select exact tags to find notes containing all of them. Counts show the whole vault.';
      results.update(values.length ? notes.filter(n => values.every(tag => index.get(tag).has(n.id))) : notes,
        notes.length ? 'No notes contain all selected tags. Remove a tag to broaden the results.' : 'No Markdown notes in this vault.');
    }
    dictionary.append(field, choices.head, choices.list);
    matches.append(results.head, results.list);
    columns.append(dictionary, matches);
    panel.append(top, hint, chips, columns);
    filterTags();
    update();
  }

  return {mountInspector, mountTags};
})();
