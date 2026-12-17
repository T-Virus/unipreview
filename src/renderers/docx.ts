/** FR-2.1：docx 分页、标题/表格/列表/样式、图片、大纲、缩放、导出 HTML */
import { renderAsync } from 'docx-preview';
import { U, resetRoot, baseName, zoomTools, injectStyle } from '../shared/renderUtils';

interface BinaryPayload { kind: 'binary'; renderer: string; buffer: ArrayBuffer }

let scale = 1;
let outlineOpen = true;
let lastHtml = '';

function tools(): void {
  U.toolbar([
    ...zoomTools(() => scale, (v) => { scale = v; applyZoom(); }),
    { id: 'outline', label: '大纲', onAction: () => { outlineOpen = !outlineOpen; const o = document.getElementById('uprev-outline'); if (o) o.style.display = outlineOpen ? '' : 'none'; } },
    { id: 'html', label: '导出 HTML', onAction: () => U.exportFile('html', lastHtml, `${baseName()}.html`) },
  ]);
}

function applyZoom(): void {
  const doc = document.getElementById('uprev-docx-body');
  if (doc) doc.style.zoom = String(scale);
  U.setStatus(`缩放 ${Math.round(scale * 100)}%`);
}

function buildOutline(r: HTMLElement, body: HTMLElement): void {
  const outline = document.createElement('aside');
  outline.id = 'uprev-outline';
  const heads = Array.from(body.querySelectorAll('h1,h2,h3,h4,h5,h6,p'))
    .filter((h) => /heading|title|标题/i.test(h.className || '') || /^H[1-6]$/.test(h.tagName))
    .slice(0, 300) as HTMLElement[];
  for (const h of heads) {
    const level = /^H(\d)$/.exec(h.tagName)?.[1] || /(\d)/.exec(h.className)?.[1] || '2';
    const a = document.createElement('div');
    a.className = 'uprev-outline-item';
    a.style.paddingLeft = `${(Number(level) - 1) * 10}px`;
    a.textContent = (h.textContent || '').trim().slice(0, 80) || '(空标题)';
    a.addEventListener('click', () => h.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    outline.appendChild(a);
  }
  if (!heads.length) outline.appendChild(U.el('div', 'uprev-outline-item', '（未识别到标题样式）'));
  r.insertBefore(outline, body);
}

function render(buffer: ArrayBuffer): void {
  const r = resetRoot('uprev-docx');
  r.style.cssText = 'display:flex;overflow:hidden;';
  injectStyle(`.uprev-docx #uprev-outline{flex:0 0 200px;overflow:auto;border-right:1px solid var(--uprev-border);background:var(--uprev-panel);padding:6px}
  .uprev-outline-item{cursor:pointer;padding:2px 4px;font-size:0.9em;color:var(--uprev-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .uprev-outline-item:hover{color:var(--uprev-fg);background:var(--uprev-hover)}
  .uprev-docx-body{flex:1 1 auto;overflow:auto;padding:12px}
  .uprev-docx-body section{background:#fff;color:#000;margin:0 auto 12px;box-shadow:0 1px 6px rgba(0,0,0,.25)}
  .uprev-docx-body img{max-width:100%}`);

  const body = document.createElement('div');
  body.id = 'uprev-docx-body';
  body.className = 'uprev-docx-body';
  const styleBox = document.createElement('div');
  styleBox.id = 'uprev-docx-style';
  r.append(body, styleBox);

  void renderAsync(buffer, body, styleBox, {
    className: 'uprev-docx-doc',
    inWrapper: true,
    breakPages: true,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true,
    renderAltChunks: true,
    ignoreLastRenderedPageBreak: true,
    useBase64URL: true,
    debug: false,
  }).then(() => {
    buildOutline(r, body);
    applyZoom();
    tools();
    lastHtml = `<!DOCTYPE html><html><head><meta charset="utf-8">${styleBox.innerHTML}</head><body>${body.innerHTML}</body></html>`;
    U.setStatus(`${body.querySelectorAll('section').length || 1} 页 · ${body.querySelectorAll('table').length} 表格 · ${body.querySelectorAll('img').length} 图片`);
  }).catch((e: unknown) => {
    U.showError(`docx 渲染失败：${e instanceof Error ? e.message : String(e)}`);
  });
}

U.define({
  data: (payload) => {
    const p = payload as BinaryPayload;
    scale = 1;
    try { render(p.buffer); }
    catch (e) { U.showError(`docx 打开失败：${e instanceof Error ? e.message : String(e)}`); }
  },
  command: (cmd) => { if (cmd === 'export' && lastHtml) U.exportFile('html', lastHtml, `${baseName()}.html`); },
});
