// The textarea stays mounted. Only its companion view receives rendered Markdown.
const refreshPreview = (() => {
  const pane = $('#editing');
  const button = document.createElement('button');
  button.id = 'togglePreview';
  button.type = 'button';
  button.innerHTML = icon('panelR') + '<span>Preview</span>';
  button.title = 'Toggle Markdown preview';
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-controls', 'editPreview');
  button.setAttribute('aria-pressed', 'false');
  pane.querySelector('[data-do=link]').before(button);
  const pair = document.createElement('div');
  pair.className = 'editPair';
  const preview = document.createElement('section');
  preview.id = 'editPreview';
  preview.className = 'scroll';
  preview.setAttribute('aria-label', 'Markdown preview');
  preview.hidden = true;
  pane.append(pair);
  pair.append(editor, preview);
  let previous = null;
  function refresh() {
    if (mode !== 'edit' || preview.hidden) return;
    const note = files[current];
    const scroll = previous === note ? preview.scrollTop : 0;
    previous = note;
    preview.innerHTML = details.html || '<p class="empty">Start writing to preview your note.</p>';
    for (const link of preview.querySelectorAll('[data-link]')) {
      const ref = details.links[link.dataset.link];
      link.title = ref.target;
      link.classList.toggle('missing', ref.matches.length !== 1);
    }
    preview.scrollTop = scroll;
  }
  button.onclick = () => {
    preview.hidden = !preview.hidden;
    button.setAttribute('aria-pressed', String(!preview.hidden));
    pair.classList.toggle('split', !preview.hidden);
    refresh();
    editor.focus({ preventScroll: true });
  };
  // A last-moment edit can change the link indices before the next debounced
  // preview. Never let an old label navigate to a different destination.
  preview.addEventListener('click', (e) => {
    const link = e.target.closest('[data-link]');
    if (!link) return;
    flush();
    details = rust('inspect');
    if (details.links[link.dataset.link]?.target !== link.title) {
      e.stopPropagation();
      refresh();
    }
  });

  function replace(start, end, text, from = start + text.length, to = from) {
    const direction = editor.selectionDirection;
    editor.setSelectionRange(start, end);
    // Chromium and WebKit can keep these edits in the textarea's undo stack.
    if (!document.execCommand?.('insertText', false, text)) {
      editor.setRangeText(text, start, end, 'end');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
    editor.setSelectionRange(from, to, direction);
  }

  function wrap(mark, s, a, b) {
    const n = mark.length;
    const selection = s.slice(a, b);
    if (a >= n && s.slice(a - n, a) === mark && s.slice(b, b + n) === mark) {
      replace(a - n, b + n, selection, a - n, b - n);
    } else if (selection.length >= 2 * n && selection.startsWith(mark) && selection.endsWith(mark)) {
      replace(a, b, selection.slice(n, -n), a, b - 2 * n);
    } else {
      replace(a, b, mark + selection + mark, a + n, b + n);
    }
  }

  function indent(s, a, b, remove) {
    if (a === b && !remove) return replace(a, b, '  ');
    const first = a ? s.lastIndexOf('\n', a - 1) + 1 : 0;
    const stop = s.indexOf('\n', Math.max(a, b - 1));
    const last = stop < 0 ? s.length : stop;
    const block = s.slice(first, last);
    const result = remove ? block.replace(/^(?:\t| {1,2})/gm, '') : block.replace(/^/gm, '  ');
    if (result === block) return;
    const change = result.length - block.length;
    const caret = remove ? Math.max(first, a + change) : a + change;
    if (a === b) replace(first, last, result, caret);
    else replace(first, last, result, first, last + change);
  }

  function continueList(e, s, a) {
    if (a < s.length && s[a] !== '\n') return;
    const first = a ? s.lastIndexOf('\n', a - 1) + 1 : 0;
    const match = /^([ \t]*)([-+*]|(\d{1,9})[.)])[ \t]+(\[[ xX]\][ \t]+)?(.*)$/.exec(
      s.slice(first, a),
    );
    if (!match) return;
    const prefix = s.slice(0, first);
    if (/^---\n/.test(prefix) && !/^---[ \t]*$/m.test(prefix.slice(4))) return;
    if ((prefix.match(/^ {0,3}(?:```|~~~)/gm) || []).length % 2) return;
    e.preventDefault();
    const [, space, bullet, number, task, body] = match;
    if (!body.trim()) return replace(first, a, '');
    const next = number ? String(Number(number) + 1) + bullet.at(-1) : bullet;
    replace(a, a, '\n' + space + next + ' ' + (task ? '[ ] ' : ''));
  }

  // Escape then Tab lets a keyboard user leave the editor normally.
  let allowTab = false;
  editor.title = 'Ctrl / Cmd + B or I to format · Tab to indent · Escape then Tab to move focus';
  editor.addEventListener('keydown', (e) => {
    if (e.isComposing || e.altKey || e.defaultPrevented) return;
    if (e.key === 'Tab' && allowTab) {
      allowTab = false;
      return;
    }
    allowTab = e.key === 'Escape';
    const a = editor.selectionStart,
      b = editor.selectionEnd;
    if (e.metaKey || e.ctrlKey) {
      const key = e.key.toLowerCase();
      if (e.shiftKey || !['b', 'i'].includes(key)) return;
      e.preventDefault();
      wrap(key === 'b' ? '**' : '_', editor.value, a, b);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      indent(editor.value, a, b, e.shiftKey);
    } else if (e.key === 'Enter' && !e.shiftKey && a === b) continueList(e, editor.value, a);
  });
  return refresh;
})();
