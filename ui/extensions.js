// The store accepts a Storage-compatible object (or null). Only profiles, IDs
// and exact tag filters cross the persistence boundary. No host callbacks.
function createExtensionStore(storage, key = 'brane.extensions.v1') {
  const builtins = ['caseboard', 'inspector', 'tags', 'listening'];
  const format = 'brane.view.v1';
  const maxProfiles = 32, maxViews = 128;
  const profile = (id, name, enabled) => ({id, name, enabled});
  const initial = {
    version: 1, next: 1, active: 'personal', installed: [...builtins], views: [],
    profiles: [
      profile('personal', 'Personal', ['tags']),
      profile('research', 'Research', ['tags', 'inspector']),
      profile('studio', 'Studio', ['listening']),
      profile('cases', 'Cases', ['tags', 'caseboard']),
    ],
  };

  function check(ok, message = 'Invalid extension settings.') {
    if (!ok) throw Error(message);
  }
  function exactFields(value, fields) {
    return value && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === fields.length && fields.every(k => Object.hasOwn(value, k));
  }
  const fold = s => s.normalize('NFKC').toLowerCase();
  function displayName(value, reserved) {
    check(typeof value === 'string' && value.length <= 64, 'Use a name of 1–64 characters.');
    const name = value.normalize('NFC').trim().replace(/ +/g, ' ');
    const normalized = fold(name);
    check(normalized.length > 0 && normalized.length <= 64 &&
      !/[\p{C}\p{Zl}\p{Zp}<>"*?:/\\|]/u.test(fold(value)) &&
      !/^\.|\.$|^(?:__proto__|constructor|prototype|con|aux|prn|nul|com\d|lpt\d)(?:\.|$)/.test(normalized),
      'Choose a visible name without control characters or file path symbols.');
    check(!reserved.has(normalized), 'That name is already in use. Choose a different name.');
    return name;
  }
  function viewNames(views) {
    return new Set([...builtins, 'link inspector', 'tag explorer', 'listening room',
      'listening studio', ...views.map(v => fold(v.name))]);
  }
  function exactTags(values) {
    check(Array.isArray(values) && values.length >= 1 && values.length <= 32,
      'Choose 1–32 exact tags for this view.');
    const tags = values.map(value => {
      check(typeof value === 'string' && value.length <= 96 && value.toLowerCase().length <= 96 &&
        /^[\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*$/u.test(value),
        'Each tag needs 1–96 characters. Use letters, numbers, hyphens, underscores or nested tags without #.');
      return value.toLowerCase();
    });
    check(new Set(tags).size === tags.length, 'Remove the duplicate tags.');
    return tags;
  }
  function parseView(raw) {
    check(typeof raw === 'string' && raw.length <= 16384, 'Choose a JSON view up to 16 KiB.');
    let bytes = 0;
    for (const c of raw) {
      const n = c.codePointAt(0);
      bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
    }
    check(bytes <= 16384, 'Choose a JSON view up to 16 KiB.');
    let view;
    try { view = JSON.parse(raw); } catch { throw Error('The view is not valid JSON.'); }
    // JSON.parse keeps the last duplicate field. A flat view contains exactly
    // three separators outside quoted strings, including escaped strings.
    const separators = raw.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length - 1;
    check(separators === 3 && exactFields(view, ['format','name','tags']) && view.format === format,
      'Expected a brane.view.v1 file with only format, name and tags.');
    return view;
  }

  function restore(raw) {
    check(typeof raw === 'string' && raw.length <= 1024 * 1024);
    const data = JSON.parse(raw);
    check(exactFields(data, ['version','next','active','profiles','installed','views']) &&
      data.version === 1 && Number.isSafeInteger(data.next) && data.next > 0 &&
      Array.isArray(data.views) && data.views.length <= maxViews &&
      Array.isArray(data.profiles) && data.profiles.length >= 1 && data.profiles.length <= maxProfiles);
    const generated = (id, prefix) => typeof id === 'string' && id.startsWith(prefix) &&
      /^[1-9]\d*$/.test(id.slice(prefix.length)) && Number(id.slice(prefix.length)) < data.next;
    const known = new Set(builtins), names = viewNames([]);
    for (const v of data.views) {
      check(exactFields(v, ['id','name','tags']) && generated(v.id, 'view-') && !known.has(v.id));
      v.name = displayName(v.name, names);
      v.tags = exactTags(v.tags);
      known.add(v.id);
      names.add(fold(v.name));
    }
    function subset(ids, allowed) {
      return Array.isArray(ids) && ids.length <= allowed.size &&
        new Set(ids).size === ids.length && ids.every(id => allowed.has(id));
    }
    check(subset(data.installed, known));
    const installed = new Set(data.installed);
    check(data.views.every(v => installed.has(v.id)));
    const profileIds = new Set(), profileNames = new Set();
    for (const p of data.profiles) {
      check(exactFields(p, ['id','name','enabled']) && !profileIds.has(p.id) &&
        (initial.profiles.some(original => original.id === p.id) || generated(p.id, 'profile-')) &&
        subset(p.enabled, installed));
      p.name = displayName(p.name, profileNames);
      profileIds.add(p.id);
      profileNames.add(fold(p.name));
    }
    check(profileIds.has(data.active));
    return data;
  }

  let data = initial, previous, persistent = false;
  try {
    previous = storage.getItem(key);
    if (previous !== null) data = restore(previous);
    persistent = typeof storage.setItem === 'function';
  } catch { /* Keep unreadable or newer settings untouched. */ }

  function freeze(value) {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }
  function snapshot() {
    const {active, profiles, installed, views} = data;
    return freeze({active, profiles, installed, views, persistent});
  }
  let state = snapshot();
  function change(fn) {
    // Work on a detached candidate. Validation failures cannot leak partial edits.
    const next = JSON.parse(JSON.stringify(data));
    const result = fn(next);
    if (persistent) {
      try {
        // Keep a stale tab from knowingly replacing newer settings.
        if (storage.getItem(key) !== previous) persistent = false;
        else {
          const raw = JSON.stringify(next);
          storage.setItem(key, raw);
          previous = raw;
        }
      } catch { persistent = false; }
    }
    data = next;
    state = snapshot();
    return result;
  }
  function findProfile(d, id) {
    const found = d.profiles.find(p => p.id === id);
    check(found, 'That profile no longer exists.');
    return found;
  }
  function fresh(d, prefix) {
    check(d.next < Number.MAX_SAFE_INTEGER, 'No more local IDs are available.');
    return prefix + d.next++;
  }
  function enable(d, id, on) {
    check(typeof on === 'boolean', 'Choose enabled or disabled.');
    check(d.installed.includes(id), 'Install the extension first.');
    const p = findProfile(d, d.active);
    if (!on) p.enabled = p.enabled.filter(x => x !== id);
    else if (!p.enabled.includes(id)) p.enabled.push(id);
  }
  function install(d, id) {
    check(builtins.includes(id) || d.views.some(v => v.id === id), 'Unknown extension.');
    if (!d.installed.includes(id)) d.installed.push(id);
    enable(d, id, true);
  }
  return Object.freeze({
    state: () => state,
    install: id => change(d => install(d, id)),
    enable: (id, on) => change(d => enable(d, id, on)),
    remove: id => change(d => {
      check(d.installed.includes(id), 'That extension is not installed.');
      d.installed = d.installed.filter(x => x !== id);
      d.views = d.views.filter(v => v.id !== id);
      for (const p of d.profiles) p.enabled = p.enabled.filter(x => x !== id);
    }),
    select: id => change(d => { d.active = findProfile(d, id).id; }),
    create: name => change(d => {
      check(d.profiles.length < maxProfiles, 'Remove a profile before adding another. Limit 32.');
      const label = displayName(name, new Set(d.profiles.map(p => fold(p.name))));
      const id = fresh(d, 'profile-');
      d.profiles.push(profile(id, label, [...findProfile(d, d.active).enabled]));
      d.active = id;
      return id;
    }),
    rename: (id, name) => change(d => {
      const others = d.profiles.filter(p => p.id !== id);
      findProfile(d, id).name = displayName(name, new Set(others.map(p => fold(p.name))));
    }),
    drop: id => change(d => {
      findProfile(d, id);
      check(d.profiles.length > 1, 'Keep at least one profile.');
      d.profiles = d.profiles.filter(p => p.id !== id);
      if (d.active === id) d.active = d.profiles[0].id;
    }),
    importView: raw => change(d => {
      check(d.views.length < maxViews, 'Remove a saved view before adding another. Limit 128.');
      const parsed = parseView(raw);
      const name = displayName(parsed.name, viewNames(d.views));
      const tags = exactTags(parsed.tags), id = fresh(d, 'view-');
      d.views.push({id, name, tags});
      install(d, id);
      return id;
    }),
    exportView(id) {
      const view = data.views.find(v => v.id === id);
      check(view, 'Choose a saved tag view to export.');
      return JSON.stringify({format, name: view.name, tags: view.tags}, null, 2);
    },
  });
}
