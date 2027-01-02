// Tiny DOM helpers. Text always goes in as a text node, so names and memos can never run as HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === 'value' || k === 'checked' || k === 'disabled') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(3).filter(c => c !== null && c !== undefined && c !== false));
  return el;
}
const ICONS = {
  undo: 'M7 4 3 8l4 4M3 8h8a5 5 0 0 1 0 10H8', redo: 'm13 4 4 4-4 4M17 8H9a5 5 0 0 0 0 10h3', plus: 'M10 4v12M4 10h12', minus: 'M4 10h12',
  close: 'm5 5 10 10M15 5 5 15', list: 'M3 5h14M3 10h14M3 15h14', refresh: 'M16 10a6 6 0 1 1-2-4.5M16 3v4h-4', more: 'M4 10h.01M10 10h.01M16 10h.01',
  search: 'M9 14A5 5 0 1 0 9 4a5 5 0 0 0 0 10ZM13 13l4 4', fit: 'M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4', sliders: 'M3 6h8M15 6h2M3 14h2M9 14h8M13 4v4M7 12v4',
  cursor: 'm5 3 10 7-5 1-2 5Z', box: 'M3 3h3M9 3h3M15 3h2v2M17 9v2M17 15v2h-2M11 17H9M5 17H3v-2M3 11V9M3 5V3', save: 'M4 3h9l3 3v11H4ZM7 3v4h5V3M7 17v-5h6v5',
  arrow: 'M4 16 16 4M9 4h7v7', line: 'M4 16 16 4', free: 'M3 14c3-8 5 4 8-2s3-6 6-5', area: 'm4 8 6-4 7 5-3 7H6Z', text: 'M4 5h12M10 5v11', photo: 'M3 5h14v11H3ZM3 13l4-4 4 4 2-2 4 3M13.5 8h.01', castle: 'M4 17V9h12v8ZM2 9l3-4h10l3 4ZM7 5V3h6v2M9 17v-4h2v4', trash: 'M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11'
};
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

let toastTimer = 0;
export function toast(text, kind = '') {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, kind === 'bad' ? 5200 : 2800);
}

/** Modal dialog. Resolves with the id of the pressed button, or null when dismissed. */
export function dialog({ title, body = [], buttons, wide = false, onOpen }) {
  return new Promise(resolve => {
    let result = null;
    const close = id => { result = id; el.close(); };
    const el = h('dialog', { class: `dialog${wide ? ' wide' : ''}`, 'aria-label': title },
      h('div', { class: 'dialog-head' }, h('h2', {}, title), h('button', { type: 'button', class: 'icon-btn', 'aria-label': '閉じる', onclick: () => close(null) }, icon('close'))),
      h('div', { class: 'dialog-body' }, [].concat(body).map(b => typeof b === 'string' ? h('p', {}, b) : b)),
      buttons?.length ? h('div', { class: 'dialog-buttons' }, buttons.map(b => h('button', { type: 'button', class: `btn ${b.kind ?? ''}`, 'data-id': b.id, onclick: () => close(b.id) }, b.label))) : null);
    el.addEventListener('close', () => { el.remove(); resolve(result); });
    el.addEventListener('click', e => { if (e.target === el) close(null); });
    document.body.append(el);
    el.showModal();
    onOpen?.(el, close);
  });
}
export async function ask({ title, label, value = '', max = 60, ok = '決定' }) {
  const input = h('input', { type: 'text', class: 'field', maxlength: max, value, id: 'ask-input' });
  const id = await dialog({
    title, body: [h('label', { class: 'stack', for: 'ask-input' }, label, input)],
    buttons: [{ id: 'cancel', label: 'やめる' }, { id: 'ok', label: ok, kind: 'primary' }],
    onOpen: (el, close) => {
      input.focus();
      input.select();
      input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); close('ok'); } });
    }
  });
  return id === 'ok' ? input.value.trim() : null;
}
export function download(blob, name) {
  const url = URL.createObjectURL(blob), a = h('a', { href: url, download: name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
export function pickFile(accept) {
  return new Promise(resolve => {
    const input = h('input', { type: 'file', accept });
    input.addEventListener('change', () => resolve(input.files[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
const DATE = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export const formatDate = ms => DATE.format(new Date(ms));
/** The first picture among files that were pasted or dropped. */
export const imageIn = data => [...(data?.files ?? [])].find(f => /^image\//.test(f.type)) ?? null;
