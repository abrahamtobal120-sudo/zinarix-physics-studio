// Zinarix Physics Studio — utilidades de interfaz (c) 2026 Zinarix, MIT
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}

export function fmt(v, digits = 3) {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  if (typeof v !== 'number') return String(v);
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '−∞';
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(Math.max(1, digits - 1)).replace('e', '·10^').replace('+', '');
  return v.toFixed(a >= 100 ? Math.max(0, digits - 2) : a >= 10 ? Math.max(1, digits - 1) : digits);
}

export function toast(msg, kind = '') {
  const t = el('div', { class: 'toast ' + kind }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .4s'; }, 3800);
  setTimeout(() => t.remove(), 4300);
}

let modalCloseCb = null;
export function openModal(title, body, onClose) {
  document.getElementById('modal-title').textContent = title;
  const b = document.getElementById('modal-body');
  b.innerHTML = '';
  if (typeof body === 'string') b.innerHTML = body; else b.append(body);
  document.getElementById('modal').classList.remove('hidden');
  modalCloseCb = onClose || null;
}
export function closeModal() {
  document.getElementById('modal').classList.add('hidden');
  if (modalCloseCb) { const cb = modalCloseCb; modalCloseCb = null; cb(); }
}
export const modalOpen = () => !document.getElementById('modal').classList.contains('hidden');

/** Construye un control de propiedad a partir de una descripción declarativa. */
export function buildControl(p, onChange) {
  const wrap = el('div', { class: 'prop', 'data-key': p.key || '' });
  if (p.type === 'button') {
    const b = el('button', { class: 'prop-btn' + (p.accent ? ' accent' : '') + (p.danger ? ' danger' : ''), 'data-param-button': p.key, title: p.title || '' }, p.label);
    b.addEventListener('click', () => p.onClick && p.onClick());
    wrap.append(b);
    return wrap;
  }
  if (p.type === 'buttons') {
    const g = el('div', { class: 'btn-grid' });
    for (const bt of p.buttons) {
      const b = el('button', { class: 'prop-btn' + (bt.danger ? ' danger' : '') + (bt.accent ? ' accent' : ''), 'data-param-button': bt.key || bt.label, title: bt.title || '' }, bt.label);
      b.addEventListener('click', () => bt.onClick());
      g.append(b);
    }
    wrap.append(g);
    return wrap;
  }
  if (p.type === 'note') { wrap.append(el('div', { class: 'prop-note', html: p.html || '' }, p.text || '')); return wrap; }
  if (p.type === 'sep') { wrap.append(el('div', { class: 'prop-sep' })); return wrap; }
  const valOut = el('span', { class: 'val' });
  const label = el('label', {}, p.label);
  const row = el('div', { class: 'prop-row' }, label);
  const show = (v) => { valOut.textContent = p.format ? p.format(v) : (typeof v === 'number' ? fmt(v, p.digits ?? 3) + (p.unit ? ' ' + p.unit : '') : String(v)); };
  let input;
  if (p.type === 'select') {
    input = el('select', {});
    for (const o of p.options) input.append(el('option', { value: o.value }, o.label));
    input.value = String(p.value);
    input.addEventListener('change', () => { const v = typeof p.value === 'number' ? Number(input.value) : input.value; p.value = v; onChange(p, v); });
    wrap.append(el('label', {}, p.label), input);
    return wrap;
  }
  if (p.type === 'toggle') {
    input = el('input', { type: 'checkbox' });
    input.checked = !!p.value;
    input.addEventListener('change', () => { p.value = input.checked; onChange(p, input.checked); });
    row.append(input);
    wrap.append(row);
    return wrap;
  }
  if (p.type === 'color') {
    input = el('input', { type: 'color', value: p.value });
    input.addEventListener('input', () => { p.value = input.value; onChange(p, input.value); });
    row.append(input); wrap.append(row);
    return wrap;
  }
  // rango (por defecto); escala logarítmica opcional
  const log = !!p.log;
  const toSlider = (v) => log ? Math.log10(Math.max(v, 1e-30)) : v;
  const fromSlider = (s) => log ? Math.pow(10, s) : s;
  input = el('input', { type: 'range', min: toSlider(p.min), max: toSlider(p.max), step: log ? 0.01 : (p.step || 0.01) });
  input.value = toSlider(p.value);
  input.addEventListener('input', () => { const v = fromSlider(Number(input.value)); p.value = v; show(v); onChange(p, v); });
  show(p.value);
  row.append(valOut);
  wrap.append(row, input);
  wrap._set = (v) => { p.value = v; input.value = toSlider(v); show(v); };
  return wrap;
}

export function download(name, data, mime = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
}

export function blobToBase64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}

export function mdToHtml(md) {
  // Conversor Markdown mínimo para la documentación integrada
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lines = md.split(/\r?\n/);
  let html = '', inCode = false, inList = false, table = [];
  const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank">$1</a>');
  const flushTable = () => {
    if (!table.length) return;
    const rows = table.filter(r => !/^\s*\|?\s*:?-+/.test(r));
    html += '<table>' + rows.map((r, i) => '<tr>' + r.replace(/^\||\|$/g, '').split('|').map(c => i === 0 ? `<th>${inline(c.trim())}</th>` : `<td>${inline(c.trim())}</td>`).join('') + '</tr>').join('') + '</table>';
    table = [];
  };
  for (const line of lines) {
    if (line.startsWith('```')) { flushTable(); html += inCode ? '</pre>' : '<pre>'; inCode = !inCode; continue; }
    if (inCode) { html += esc(line) + '\n'; continue; }
    if (/^\s*\|/.test(line)) { table.push(line.trim()); continue; } else flushTable();
    if (/^\s*[-*] /.test(line)) { if (!inList) { html += '<ul>'; inList = true; } html += '<li>' + inline(line.replace(/^\s*[-*] /, '')) + '</li>'; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    const h = line.match(/^(#{1,4})\s+(.*)/);
    if (h) { const lv = Math.min(3, h[1].length + 1); html += `<h${lv}>${inline(h[2])}</h${lv}>`; continue; }
    if (line.trim()) html += '<p>' + inline(line) + '</p>';
  }
  flushTable(); if (inList) html += '</ul>'; if (inCode) html += '</pre>';
  return html;
}
