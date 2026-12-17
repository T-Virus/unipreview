/**
 * FR-3.7：命令式文本/日志增强视图
 * 虚拟滚动（50MB 不卡死）、ANSI + 日志级别高亮、编码识别、形态嗅探、follow。
 */
import { U, resetRoot, baseName, VirtualList, VirtualGrid, injectStyle } from '../shared/renderUtils';

interface Meta {
  kind: 'textlog'; ext: string; encoding: string; totalBytes: number;
  totalLines: number; isLog: boolean; sniff: 'table' | 'markdown' | 'text'; truncated: boolean;
}
interface Append { lines: string[]; index: number; total: number }

let meta: Meta | undefined;
let list: VirtualList<string> | undefined;
let follow = false;
let tableMode = false;
let grid: VirtualGrid | undefined;

const ANSI = /\x1b\[([0-9;]*)m/g;
const COLORS: Record<string, string> = {
  '30': '#000', '31': '#f14c4c', '32': '#23d18b', '33': '#f5f543', '34': '#3b8eea',
  '35': '#d670d6', '36': '#29b8db', '37': '#ccc', '90': '#888', '91': '#ff6b6b',
  '92': '#8ce99a', '93': '#ffe066', '94': '#74c0fc', '95': '#e599f7', '96': '#66d9e8', '97': '#fff',
};

function esc(s: string): string { return U.escapeHtml(s); }

/** ANSI SGR -> span（仅颜色/粗体，杜绝注入） */
function ansi(line: string): string {
  let out = '', last = 0, open = 0, m: RegExpExecArray | null;
  ANSI.lastIndex = 0;
  while ((m = ANSI.exec(line))) {
    out += esc(line.slice(last, m.index));
    last = ANSI.lastIndex;
    const codes = (m[1] || '0').split(';');
    for (const c of codes) {
      if (c === '0' || c === '') { while (open > 0) { out += '</span>'; open--; } }
      else if (COLORS[c]) { out += `<span style="color:${COLORS[c]}">`; open++; }
      else if (c === '1') { out += '<span style="font-weight:bold">'; open++; }
    }
  }
  out += esc(line.slice(last));
  while (open > 0) { out += '</span>'; open--; }
  return out;
}

function levelClass(line: string): string {
  if (/\b(FATAL|ERROR|ERR|EXCEPTION)\b/i.test(line)) return 'uprev-lv-error';
  if (/\b(WARN|WARNING)\b/i.test(line)) return 'uprev-lv-warn';
  if (/\b(INFO|NOTICE)\b/i.test(line)) return 'uprev-lv-info';
  if (/\b(DEBUG|TRACE|VERBOSE)\b/i.test(line)) return 'uprev-lv-debug';
  return '';
}

/**
 * 日志 token 级高亮（仅无 ANSI 的行）：时间戳 / IP / HTTP 方法 / 状态码 / 级别词 / 引号串。
 * 单次扫描 tokenize，其余片段统一转义，杜绝注入。用 CSS 变量跟随主题。
 */
const TOKEN_RE = /(\[[^\]]*\b\d{2}\/[A-Za-z]{3}\/\d{4}[^\]]*\])|(\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b)|(\b(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\b)|(\b[1-5]\d{2}\b)|(\b(?:FATAL|ERROR|ERR|EXCEPTION|WARN|WARNING|INFO|NOTICE|DEBUG|TRACE|VERBOSE)\b)|("[^"]*")/g;

function highlightTokens(line: string): string {
  let out = '', last = 0, m: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(line))) {
    out += esc(line.slice(last, m.index));
    const t = m[0];
    const cls = m[1] ? 'uprev-tok-time' : m[2] ? 'uprev-tok-ip' : m[3] ? 'uprev-tok-method'
      : m[4] ? 'uprev-tok-status' : m[5] ? 'uprev-tok-level' : 'uprev-tok-quote';
    out += `<span class="${cls}">${esc(t)}</span>`;
    last = TOKEN_RE.lastIndex;
  }
  out += esc(line.slice(last));
  return out;
}

function tools(): void {
  U.toolbar([
    { id: 'follow', label: 'Follow', kind: 'toggle', value: follow ? 'on' : 'off', onAction: (v) => { follow = v === 'on'; U.post({ kind: 'follow', on: follow }); list?.scrollToEnd(); } },
    { id: 'top', label: '顶部', onAction: () => list?.scrollToTop() },
    { id: 'bottom', label: '底部', onAction: () => list?.scrollToEnd() },
    ...(meta?.sniff !== 'text' ? [{
      id: 'sniff' as const, label: tableMode ? '原始文本' : `按${meta?.sniff === 'table' ? '表格' : 'Markdown'}查看`,
      onAction: () => { tableMode = !tableMode; render(); },
    }] : []),
    { id: 'txt', label: '导出 TXT', onAction: () => U.exportFile('txt', (list ? getLines() : []).join('\n'), `${baseName()}.txt`) },
  ]);
}

function getLines(): string[] {
  // VirtualList 内部数组通过重新读取 DOM 不可行，这里维护一份引用
  return allLines;
}
let allLines: string[] = [];

function renderRow(line: string, i: number): HTMLElement {
  const d = document.createElement('div');
  d.style.cssText = 'height:20px;line-height:20px;white-space:pre;overflow:hidden;text-overflow:ellipsis;font-family:var(--vscode-editor-font-family,monospace);padding:0 8px;';
  d.className = levelClass(line);
  const no = document.createElement('span');
  no.style.cssText = 'display:inline-block;width:64px;color:var(--uprev-muted);user-select:none;';
  no.textContent = String(i + 1);
  const body = document.createElement('span');
  // 有 ANSI 转义时走 ANSI 解析；无转义时做 token 级语法高亮
  body.innerHTML = ANSI.test(line) ? ansi(line) : highlightTokens(line);
  ANSI.lastIndex = 0;
  d.append(no, body);
  return d;
}

function renderTable(): void {
  const r = resetRoot('uprev-textlog');
  r.style.cssText = 'display:flex;flex-direction:column;overflow:hidden;';
  const sep = [',', '\t', ';', '|'].find((d) => {
    const c = allLines.slice(0, 10).map((l) => l.split(d).length);
    return c.length > 2 && c.every((x) => x === c[0]) && c[0] > 1;
  }) || ',';
  // 表格视图必须覆盖全部行：VirtualGrid 只渲染可见行，全量拆分不会造成 DOM 爆炸；
  // 之前 slice(0,5000) 硬截断会让 21054 行日志只显示前 5000 行，与状态栏总数矛盾。
  const rows = allLines.map((l) => l.split(sep));
  const box = document.createElement('div');
  box.style.cssText = 'flex:1 1 auto;min-height:0;';
  r.appendChild(box);
  grid = new VirtualGrid(box);
  grid.set(rows, Math.max(...rows.slice(0, 50).map((x) => x.length), 1));
  updateStatus(allLines.length);
}

function render(): void {
  if (!meta) return;
  injectStyle(`.uprev-lv-error .uprev-tok-level,.uprev-lv-error{color:var(--hl-deletion,#f14c4c)}
  .uprev-lv-warn .uprev-tok-level,.uprev-lv-warn{color:#f5c451}
  .uprev-lv-info .uprev-tok-level,.uprev-lv-info{color:var(--hl-keyword,#569cd6)}
  .uprev-lv-debug{color:var(--uprev-muted)}
  .uprev-tok-time{color:var(--hl-comment,#6a9955)}
  .uprev-tok-ip{color:var(--hl-number,#b5cea8)}
  .uprev-tok-method{color:var(--hl-type,#4ec9b0);font-weight:600}
  .uprev-tok-status{color:var(--hl-string,#ce9178)}
  .uprev-tok-level{font-weight:600}
  .uprev-tok-quote{color:var(--hl-variable,#9cdcfe)}`);
  if (tableMode) { renderTable(); tools(); return; }
  const r = resetRoot('uprev-textlog');
  r.style.cssText = 'overflow:hidden;';
  list = new VirtualList<string>({ container: r, rowHeight: 20, renderRow, onCount: (n) => updateStatus(n) });
  list.set(allLines);
  tools();
  updateStatus(allLines.length);
  if (follow) list.scrollToEnd();
}

function updateStatus(n: number): void {
  // follow 追加后实际行数可能超过初始 totalLines，用 max 避免显示成 "6/3 行"
  const total = Math.max(n, meta?.totalLines || 0);
  U.setStatus(`${meta?.ext.toUpperCase()} · ${meta?.encoding.toUpperCase()} · ${n}/${total} 行 · ${((meta?.totalBytes || 0) / 1048576).toFixed(2)} MB · 虚拟滚动${meta?.isLog ? ' · 日志级别/ANSI 高亮' : ''}`);
}

U.define({
  data: (payload) => {
    meta = payload as Meta;
    allLines = [];
    grid = undefined; list = undefined; tableMode = false;
    render();
    if (meta.sniff !== 'text') U.notice(`嗅探内容形态：${meta.sniff === 'table' ? '表格' : 'Markdown'}，可在工具条切换视图`);
  },
  append: (payload) => {
    const a = payload as Append;
    allLines.push(...a.lines);
    list?.append(a.lines);
    if (follow) list?.scrollToEnd();
    updateStatus(allLines.length);
  },
  command: (cmd, args) => {
    if (cmd === 'followState') { follow = args === 'on'; tools(); }
    else if (cmd === 'export') U.exportFile('txt', allLines.join('\n'), `${baseName()}.txt`);
  },
  theme: () => { /* CSS 变量联动 */ },
});
