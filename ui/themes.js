// Appearance is local to this browser. No preference files are written to a vault.
function chooseTheme() {
  braneAppearance.open();
}

const braneAppearance = (() => {
  // Name, scheme, paper, sidebar, foreground, subdued foreground, accent, secondary.
  const palettes = [
    ['Sonar', 'dark', '#111921', '#0b1219', '#edf4f7', '#a4b4c2', '#70e1d3', '#ffb487'],
    ['Nebula', 'dark', '#1d192b', '#151321', '#f2eefe', '#bcb3d0', '#c0a7ff', '#fea5ce'],
    ['Kelp', 'dark', '#13201e', '#0d1715', '#ebf4e9', '#aabfb5', '#b2e38a', '#87d9e5'],
    ['Ember', 'dark', '#221c1c', '#181415', '#faf0e7', '#cbb7ae', '#ff986e', '#ffdb82'],
    ['Cobalt', 'dark', '#131b33', '#0d1429', '#f0f4ff', '#adbad8', '#84baff', '#d5ef81'],
    ['Carbon', 'dark', '#151516', '#0b0b0c', '#f7f7fa', '#b8b8be', '#ebebef', '#bcbec9'],
    ['Linen', 'light', '#fffaf2', '#f4ede2', '#37302b', '#74655b', '#a13d24', '#286956'],
    ['Glacier', 'light', '#f7fbff', '#e8f1fa', '#152b43', '#50657b', '#185ca6', '#8c4174'],
    ['Matcha', 'light', '#fafbf3', '#ebefdf', '#2a382c', '#57664e', '#326135', '#9b461f'],
    ['Petal', 'light', '#fff8fa', '#f8e9ef', '#392a37', '#745669', '#a22657', '#5c53a0'],
    ['Lagoon', 'light', '#f3fcfa', '#e0f1ee', '#183a3a', '#486664', '#036765', '#984526'],
    ['Paper', 'light', '#ffffff', '#f4f4f5', '#171719', '#56565e', '#3c3c4a', '#53535c'],
  ];
  const typefaces = [
    ['Literary', 'var(--book-font)'],
    ['System', 'var(--ui-font)'],
    ['Mono', 'var(--mono)'],
  ];
  const key = 'brane.appearance.v1';
  const defaults = () => ({ palette: 0, font: 0, size: 18, accent: '' });
  const prefs = defaults();
  const hex = (s) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
  const index = (i, list) => Number.isInteger(i) && i >= 0 && i < list.length;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved) {
      if (index(saved.palette, palettes)) prefs.palette = saved.palette;
      if (index(saved.font, typefaces)) prefs.font = saved.font;
      if (Number.isInteger(saved.size) && saved.size >= 14 && saved.size <= 26)
        prefs.size = saved.size;
      if (hex(saved.accent)) prefs.accent = saved.accent;
    }
  } catch {
    /* Storage can be unavailable for local files. */
  }

  function channels(color) {
    return color
      .slice(1)
      .match(/../g)
      .map((v) => parseInt(v, 16));
  }
  function brightness(color) {
    const [r, g, b] = channels(color).map((n) => {
      const v = n / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  // Pull low-contrast custom colors toward the foreground until links and
  // selected rows have room for a background tint. Preserve the chosen swatch.
  function readable(color, surface, foreground) {
    const a = channels(color);
    const b = channels(foreground);
    const bg = brightness(surface) + 0.05;
    for (let step = 0; step <= 100; step++) {
      const next =
        '#' +
        a
          .map((v, i) =>
            Math.round(v + ((b[i] - v) * step) / 100)
              .toString(16)
              .padStart(2, '0'),
          )
          .join('');
      const ratio = (brightness(next) + 0.05) / bg;
      if (Math.max(ratio, 1 / ratio) >= 6.3) return next;
    }
    return foreground;
  }

  function apply(save = true) {
    const [name, scheme, bg, panel, ink, muted, accent, sage] = palettes[prefs.palette];
    const custom = prefs.accent ? readable(prefs.accent, bg, ink) : accent;
    const body = document.body;
    body.dataset.theme = name;
    body.classList.toggle('dark', scheme === 'dark');
    body.style.colorScheme = scheme;
    const vars = {
      bg,
      panel,
      ink,
      muted,
      accent: custom,
      sage,
      serif: typefaces[prefs.font][1],
      'read-size': prefs.size + 'px',
    };
    for (const [token, value] of Object.entries(vars)) body.style.setProperty('--' + token, value);
    const button = $('[data-do=theme]');
    if (button) {
      button.title = 'Appearance · ' + name;
      button.setAttribute('aria-label', 'Appearance');
      button.setAttribute('aria-haspopup', 'dialog');
    }
    if (save) {
      try {
        localStorage.setItem(key, JSON.stringify(prefs));
      } catch {
        const status = $('#appearanceStorage');
        if (status) status.hidden = false;
      }
    }
    return custom;
  }

  function open() {
    const cards = palettes
      .map(
        ([name, scheme, bg, , ink, , accent, sage], i) =>
          '<label class="paletteCard" style="--sample-bg:' +
          bg +
          ';--sample-fg:' +
          ink +
          ';--sample-primary:' +
          accent +
          ';--sample-secondary:' +
          sage +
          '">' +
          '<input type="radio" name="palette" data-palette="' +
          name +
          '" value="' +
          i +
          '" aria-label="' +
          name +
          ' · ' +
          scheme +
          '">' +
          '<span class="palettePreview" aria-hidden="true"><i></i><i></i><i></i></span>' +
          '<span class="paletteName">' +
          name +
          '</span></label>',
      )
      .join('');
    modal(
      'Appearance',
      '<div id="appearancePanel"><fieldset><legend class="label">Color palette</legend>' +
        '<div class="paletteGrid">' +
        cards +
        '</div></fieldset>' +
        '<div class="appearanceRow"><label for="customAccent">Accent</label><span class="grow"></span>' +
        '<output for="customAccent" id="effectiveAccent"></output><input id="customAccent" type="color">' +
        '<button type="button" id="clearAccent" title="Use the original palette accent">Reset</button></div>' +
        '<div class="appearanceRow"><label for="readingFont">Reading font</label><span class="grow"></span>' +
        '<select id="readingFont">' +
        typefaces.map(([label], i) => '<option value="' + i + '">' + label + '</option>').join('') +
        '</select></div>' +
        '<div class="appearanceRow"><label for="readingSize">Type size</label><span class="grow"></span>' +
        '<input type="range" min="14" max="26" step="1" id="readingSize">' +
        '<output for="readingSize" id="readingPx"></output></div>' +
        '<div class="appearancePreview">The ninth signal</div>' +
        '<small hidden id="appearanceStorage">Preferences are temporary in this browser.</small>' +
        '<div class="appearanceActions"><button id="restoreTheme" type="button">Restore defaults</button>' +
        '<button type="button" class="primary" data-do="close">Done</button></div></div>',
    );
    const picker = $('#customAccent');
    const size = $('#readingSize');
    const font = $('#readingFont');
    function sync(save = true) {
      const actual = apply(save);
      const original = palettes[prefs.palette][6];
      $('#appearancePanel input[value="' + prefs.palette + '"][type=radio]').checked = true;
      font.value = prefs.font;
      size.value = prefs.size;
      picker.value = prefs.accent || original;
      $('#readingPx').textContent = prefs.size + ' px';
      $('#effectiveAccent').textContent = actual.toUpperCase();
      $('#effectiveAccent').title = actual !== picker.value ? 'Adjusted for contrast' : 'Accent color';
      $('#clearAccent').disabled = !prefs.accent;
    }
    $('#appearancePanel').oninput = (e) => {
      if (e.target.dataset.palette) {
        prefs.palette = +e.target.value;
        prefs.accent = '';
      } else if (e.target === picker) prefs.accent = picker.value;
      else if (e.target === font) prefs.font = +font.value;
      else if (e.target === size) prefs.size = +size.value;
      else return;
      sync();
    };
    $('#clearAccent').onclick = () => {
      prefs.accent = '';
      sync();
      picker.focus();
    };
    $('#restoreTheme').onclick = () => {
      Object.assign(prefs, defaults());
      sync();
    };
    sync(false);
    $('#appearancePanel input:checked').focus({ preventScroll: true });
  }

  $('#dialog').setAttribute('aria-labelledby', 'dialogTitle');
  const launcher = $('[data-do=theme]');
  if (launcher)
    launcher.innerHTML =
      '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="8" r="5.6"/><circle cx="8" cy="15" r="5.6"/><circle cx="16" cy="15" r="5.6"/></svg>';
  const logo = $('#left .logo');
  if (logo) {
    logo.setAttribute('stroke-width', '1.85');
    logo.setAttribute('aria-hidden', 'true');
    logo.innerHTML =
      [0, 1, 2, 3]
        .map(
          (i) =>
            '<ellipse cx="19" cy="' +
            (10 + i * 6) +
            '" rx="14.7" ry="6.2" transform="rotate(-21 19 19)" opacity="' +
            (1 - i * 0.13) +
            '"/>',
        )
        .join('') +
      '<circle cx="30.4" cy="5" r="3.2" stroke="var(--panel)" stroke-width="1.4" fill="var(--sage)"/>';
  }
  apply(false);
  return { open };
})();
