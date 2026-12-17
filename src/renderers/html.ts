/** FR-3.2：HTML 同标签 Code <-> Preview、相对资源、控制台错误提示 */
import { U, resetRoot, baseName } from '../shared/renderUtils';

interface HtmlPayload { kind: 'html'; renderer: string; srcdoc: string; raw: string }

let payload: HtmlPayload | undefined;
let showSource = false;
const errors: string[] = [];

function tools(): void {
  U.toolbar([
    { id: 'mode', label: showSource ? '预览' : '源码', onAction: () => { showSource = !showSource; U.post({ kind: 'setMode', mode: showSource ? 'code' : 'preview' }); render(); } },
    { id: 'builtin', label: '用内置浏览器', onAction: () => U.post({ kind: 'openBuiltin' }) },
    { id: 'refresh', label: '刷新', onAction: () => U.post({ kind: 'requestRefresh' }) },
    { id: 'errors', label: `控制台(${errors.length})`, onAction: () => showErrors() },
    { id: 'html', label: '导出 HTML', onAction: () => U.exportFile('html', payload?.raw || '', `${baseName()}.html`) },
  ]);
}

function showErrors(): void {
  if (!errors.length) { U.notice('未捕获到控制台错误'); return; }
  U.notice(errors.slice(-3).join(' | '), 'warn');
}

window.addEventListener('message', (e: MessageEvent) => {
  const d = e.data as { __uprevConsole?: boolean; level?: string; message?: string };
  if (d?.__uprevConsole) {
    errors.push(d.message || 'unknown error');
    if (errors.length > 50) errors.shift();
    tools();
    U.notice(`控制台错误：${(d.message || '').slice(0, 160)}`, 'warn');
  }
});

function render(): void {
  if (!payload) return;
  const r = resetRoot('uprev-html');
  r.style.cssText = 'overflow:hidden;';
  if (showSource) {
    const pre = document.createElement('pre');
    pre.className = 'uprev-code uprev-pad';
    pre.style.cssText = 'height:100%;overflow:auto;';
    const hl = window.UniPreviewHighlight;
    pre.innerHTML = hl ? `<code class="hljs">${hl.highlight(payload.raw, 'html')}</code>` : U.escapeHtml(payload.raw);
    r.appendChild(pre);
  } else {
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-scripts');
    f.srcdoc = payload.srcdoc;
    f.title = U.boot.fileName;
    f.style.cssText = 'width:100%;height:100%;border:0;background:#fff;';
    r.appendChild(f);
  }
  tools();
  U.setStatus(`${showSource ? 'Code' : 'Preview'} · sandbox iframe（allow-scripts，无 allow-same-origin）· 相对资源已走 asWebviewUri`);
}

U.define({
  data: async (p) => {
    payload = p as HtmlPayload;
    if (!window.UniPreviewHighlight) { try { await U.loadChunk('highlight'); } catch { /* 降级 */ } }
    render();
  },
  command: (cmd) => { if (cmd === 'export') U.exportFile('html', payload?.raw || '', `${baseName()}.html`); },
});
