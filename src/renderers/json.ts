/** FR-3.5：JSON/JSONC/YAML 树形折叠、JSON→表格、JSONL 表格化 */
import yaml from 'js-yaml';
import { U, resetRoot, baseName, injectStyle } from '../shared/renderUtils';

type Json = unknown;
interface TextPayload { kind: string; renderer: string; text: string; ext: string }

let value: Json;
let rawText = '';
let rawExt = '';
let view: 'tree' | 'table' | 'source' = 'tree';

/** 去掉 JSONC 注释（字符串内不误伤） */
function stripJsonc(s: string): string {
  let out = '', inStr = false, quote = '', esc = false, i = 0;
  while (i < s.length) {
    const c = s[i], n = s[i + 1];
    if (inStr) {
      out += c;
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === quote) inStr = false;
      i++; continue;
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++; i += 2; continue; }
    out += c; i++;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function parse(text: string, e: string): Json {
  if (e === '.yaml' || e === '.yml') return yaml.load(text) as Json;
  if (e === '.jsonl') return text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
  return JSON.parse(stripJsonc(text));
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function node(key: string, v: Json, depth: number): HTMLElement {
  const li = document.createElement('div');
  li.className = 'uprev-tnode';
  li.style.marginLeft = `${depth * 14}px`;
  const line = document.createElement('div');
  line.className = 'uprev-tline';
  const container = Array.isArray(v) || isObject(v);
  const entries: Array<[string, Json]> = Array.isArray(v)
    ? v.map((x, i) => [String(i), x])
    : isObject(v) ? Object.entries(v as Record<string, Json>) : [];

  if (container) {
    const toggle = document.createElement('span');
    toggle.className = 'uprev-ttoggle';
    toggle.textContent = '▾';
    const childBox = document.createElement('div');
    toggle.addEventListener('click', () => {
      const hidden = childBox.style.display === 'none';
      childBox.style.display = hidden ? '' : 'none';
      toggle.textContent = hidden ? '▾' : '▸';
    });
    line.appendChild(toggle);
    li.appendChild(line);
    li.appendChild(childBox);
    const keySpan = document.createElement('span');
    keySpan.className = 'uprev-tkey';
    keySpan.textContent = key;
    line.appendChild(keySpan);
    const meta = document.createElement('span');
    meta.className = 'uprev-tmeta';
    meta.textContent = Array.isArray(v) ? `[ ${entries.length} ]` : `{ ${entries.length} }`;
    line.appendChild(meta);
    for (const [k, x] of entries.slice(0, 2000)) childBox.appendChild(node(k, x, depth + 1));
  } else {
    line.appendChild(document.createTextNode('  '));
    const k = document.createElement('span');
    k.className = 'uprev-tkey'; k.textContent = key ? `${key}: ` : '';
    line.appendChild(k);
    const vEl = document.createElement('span');
    vEl.className = `uprev-tval uprev-tval-${v === null ? 'null' : typeof v}`;
    vEl.textContent = typeof v === 'string' ? `"${v}"` : String(v);
    line.appendChild(vEl);
    li.appendChild(line);
  }
  return li;
}

function renderTree(r: HTMLElement): void {
  r.appendChild(node('', value, 0));
}

function toTable(v: Json, rowLimit = 5000): { head: string[]; rows: string[][] } | undefined {
  const arr = Array.isArray(v) ? v : isObject(v) ? Object.entries(v).map(([k, x]) => ({ key: k, value: x })) : undefined;
  if (!arr || !arr.length) return undefined;
  const head = [...new Set(arr.flatMap((x) => isObject(x) ? Object.keys(x as object) : ['value']))].slice(0, 100);
  // 渲染时限 5000 行；导出时传 Infinity 用全量，避免导出悄悄丢数据
  const rows = arr.slice(0, rowLimit).map((x) => head.map((h) => {
    const cell = isObject(x) ? (x as Record<string, unknown>)[h] : x;
    return cell === undefined || cell === null ? '' : typeof cell === 'object' ? JSON.stringify(cell) : String(cell);
  }));
  return { head, rows };
}

function renderTable(r: HTMLElement): void {
  const t = toTable(value);
  if (!t) { r.innerHTML = '<div class="uprev-center">当前数据不能表格化（需为对象数组或对象）</div>'; return; }
  const table = document.createElement('table');
  table.className = 'uprev-table';
  const thead = document.createElement('thead');
  const tr = document.createElement('tr');
  for (const h of t.head) { const th = document.createElement('th'); th.textContent = h; tr.appendChild(th); }
  thead.appendChild(tr); table.appendChild(thead);
  const tb = document.createElement('tbody');
  for (const row of t.rows) {
    const line = document.createElement('tr');
    for (const c of row) { const td = document.createElement('td'); td.textContent = c; td.title = c; line.appendChild(td); }
    tb.appendChild(line);
  }
  table.appendChild(tb);
  r.appendChild(table);
  U.setStatus(`${t.rows.length} 行 × ${t.head.length} 列（表格视图上限 5000 行）`);
}

function tools(): void {
  U.toolbar([
    { id: 'view', label: '视图', kind: 'select', options: [{ value: 'tree', label: '树形' }, { value: 'table', label: '表格' }, { value: 'source', label: '源码' }], value: view, onAction: (v) => { view = v as 'tree' | 'table' | 'source'; render(); } },
    { id: 'expand', label: '全部展开', onAction: () => { document.querySelectorAll<HTMLElement>('.uprev-tnode > div:nth-child(2)').forEach((d) => d.style.display = ''); } },
    { id: 'collapse', label: '全部折叠', onAction: () => { document.querySelectorAll<HTMLElement>('.uprev-tnode > div:nth-child(2)').forEach((d) => d.style.display = 'none'); } },
    { id: 'json', label: '导出 JSON', onAction: () => U.exportFile('json', JSON.stringify(value, null, 2), `${baseName()}.json`) },
    { id: 'csv', label: '导出 CSV', onAction: () => {
      const t = toTable(value, Infinity); // 导出必须全量，不受渲染上限影响
      if (!t) { U.notice('当前数据不能导出为 CSV', 'warn'); return; }
      const q = (s: string) => /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      U.exportFile('csv', [t.head.map(q).join(','), ...t.rows.map((r) => r.map(q).join(','))].join('\n'), `${baseName()}.csv`);
    } },
  ]);
}

function renderSource(r: HTMLElement): void {
  const pre = document.createElement('pre');
  pre.className = 'uprev-code';
  pre.style.cssText = 'padding:14px 18px;margin:0;';
  const hl = window.UniPreviewHighlight;
  const lang = rawExt === '.yaml' || rawExt === '.yml' ? 'yaml' : 'json';
  pre.innerHTML = hl ? `<code class="hljs">${hl.highlight(rawText, lang)}</code>` : U.escapeHtml(rawText);
  r.appendChild(pre);
  U.setStatus(`源码 · ${rawExt.toUpperCase()} · 语法高亮`);
}

function render(): void {
  const r = resetRoot('uprev-json uprev-pad');
  r.style.overflow = 'auto';
  injectStyle(`.uprev-tline{font-family:var(--vscode-editor-font-family,monospace);line-height:1.5;white-space:pre-wrap;word-break:break-all}
  .uprev-ttoggle{cursor:pointer;color:var(--uprev-muted);margin-right:4px;user-select:none}
  .uprev-tkey{color:var(--hl-variable,#9cdcfe)}
  .uprev-tmeta,.uprev-tval-null{color:var(--uprev-muted)}
  .uprev-tval-string{color:var(--hl-string,#ce9178)}.uprev-tval-number{color:var(--hl-number,#b5cea8)}.uprev-tval-boolean{color:var(--hl-keyword,#569cd6)}`);
  if (view === 'tree') renderTree(r);
  else if (view === 'table') renderTable(r);
  else renderSource(r);
  tools();
}

U.define({
  data: async (payload) => {
    const p = payload as TextPayload;
    rawText = p.text; rawExt = p.ext;
    if (!window.UniPreviewHighlight) { try { await U.loadChunk('highlight'); } catch { /* 降级 */ } }
    try { value = parse(p.text, p.ext); }
    catch (e) { U.showError(`解析失败（${p.ext}）：${e instanceof Error ? e.message : String(e)}`); return; }
    render();
    if (p.ext === '.jsonl') U.notice('JSONL 已按行解析，可切换「表格」或「源码」视图');
  },
  command: (cmd) => { if (cmd === 'export') U.exportFile('json', JSON.stringify(value, null, 2), `${baseName()}.json`); },
});
