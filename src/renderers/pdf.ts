/**
 * FR-3.6：PDF 版本检测兜底
 *  - ≥1.149：让内置（webview 显示提示 + 「用内置打开」按钮，绝不抢默认）
 *  - <1.149：pdf.js 兜底，>200 页分页保护、缩放、逐页导航
 */
import * as pdfjsLib from 'pdfjs-dist';
import { U, resetRoot } from '../shared/renderUtils';

interface PdfPayload { kind: 'pdf'; buffer: ArrayBuffer; workerUri: string }
interface BuiltinPayload { kind: 'pdf-builtin'; version: string; message: string }

let pdf: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> | undefined;
let pageNo = 1;
let scale = 1;
let rendering = false;

function builtinView(p: BuiltinPayload): void {
  const r = resetRoot('uprev-pdf uprev-pad');
  const box = document.createElement('div');
  box.style.cssText = 'max-width:640px;margin:40px auto;line-height:1.7;';
  box.innerHTML = `<h3>PDF 内置预览可用</h3><p>${U.escapeHtml(p.message)}</p>`;
  const b = document.createElement('button');
  b.className = 'uprev-btn';
  b.textContent = '用 VS Code 内置预览打开';
  b.addEventListener('click', () => U.post({ kind: 'openBuiltin' }));
  box.appendChild(b);
  r.appendChild(box);
  U.toolbar([{ id: 'builtin', label: '用内置打开', onAction: () => U.post({ kind: 'openBuiltin' }) }]);
  U.setStatus(`VS Code ${p.version} ≥ 1.149 · 内置 PDF 优先`);
}

function tools(): void {
  const doc = pdf;
  if (!doc) return;
  U.toolbar([
    { id: 'prev', label: '←', title: '上一页', onAction: () => go(pageNo - 1) },
    { id: 'next', label: '→', title: '下一页', onAction: () => go(pageNo + 1) },
    {
      id: 'page', label: '页', kind: 'select',
      options: Array.from({ length: doc.numPages }, (_, i) => ({ value: String(i + 1), label: `${i + 1} / ${doc.numPages}` })),
      value: String(pageNo), onAction: (v) => go(Number(v)),
    },
    { id: 'zo', label: '−', onAction: () => { scale = Math.max(0.25, scale - 0.25); void renderPage(); } },
    { id: 'zi', label: '+', onAction: () => { scale = Math.min(4, scale + 0.25); void renderPage(); } },
    { id: 'fit', label: '适应', onAction: () => { scale = 1; void renderPage(); } },
  ]);
}

async function go(n: number): Promise<void> {
  if (!pdf) return;
  pageNo = Math.max(1, Math.min(pdf.numPages, n));
  tools();
  await renderPage();
}

async function renderPage(): Promise<void> {
  if (!pdf || rendering) return;
  rendering = true;
  try {
    const page = await pdf.getPage(pageNo);
    const viewport = page.getViewport({ scale });
    const canvas = document.getElementById('uprev-pdf-canvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.cssText = 'display:block;margin:12px auto;background:#fff;box-shadow:0 1px 6px rgba(0,0,0,.3);';
    const ctx = canvas.getContext('2d');
    if (ctx) await page.render({ canvasContext: ctx, viewport }).promise;
    U.setStatus(`${pageNo} / ${pdf.numPages} 页 · 缩放 ${Math.round(scale * 100)}%${pdf.numPages > 200 ? ' · 大文件分页保护已启用' : ''}`);
  } catch (e) {
    U.showError(`PDF 第 ${pageNo} 页渲染失败：${e instanceof Error ? e.message : String(e)}`);
  } finally { rendering = false; }
}

async function pdfView(p: PdfPayload): Promise<void> {
  pdfjsLib.GlobalWorkerOptions.workerSrc = p.workerUri;
  const r = resetRoot('uprev-pdf');
  r.style.cssText = 'overflow:auto;';
  const canvas = document.createElement('canvas');
  canvas.id = 'uprev-pdf-canvas';
  r.appendChild(canvas);
  try {
    pdf = await pdfjsLib.getDocument({ data: new Uint8Array(p.buffer), useSystemFonts: true }).promise;
    pageNo = 1; scale = 1;
    tools();
    await renderPage();
    if (pdf.numPages > 200) U.notice(`PDF 共 ${pdf.numPages} 页（>200），已启用逐页渲染保护，不会一次性载入全部页面`, 'warn');
  } catch (e) {
    U.showError(`PDF 打开失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

U.define({
  data: (payload) => {
    const p = payload as PdfPayload | BuiltinPayload;
    if (p.kind === 'pdf-builtin') builtinView(p);
    else void pdfView(p);
  },
  command: (cmd, args) => { if (cmd === 'next') void go(pageNo + 1); else if (cmd === 'prev') void go(pageNo - 1); else if (cmd === 'page') void go(Number(args)); },
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') void go(pageNo - 1);
  else if (e.key === 'ArrowRight') void go(pageNo + 1);
});
