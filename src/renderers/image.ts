/** FR-3.4：图片增强（不抢默认）— 透明棋盘格、像素网格、尺寸/EXIF、缩放、转 PNG */
import { U, resetRoot, baseName, zoomTools } from '../shared/renderUtils';

interface ImagePayload {
  kind: 'image'; format: string; width: number; height: number;
  bytes: number; exif: Record<string, string>; uri: string;
}

let meta: ImagePayload | undefined;
let scale = 1;
let checker = true;
let pixelGrid = false;
let info = true;

function tools(): void {
  U.toolbar([
    ...zoomTools(() => scale, (v) => { scale = v; render(); }),
    { id: 'checker', label: '透明棋盘格', kind: 'toggle', value: checker ? 'on' : 'off', onAction: (v) => { checker = v === 'on'; render(); } },
    { id: 'grid', label: '像素网格', kind: 'toggle', value: pixelGrid ? 'on' : 'off', onAction: (v) => { pixelGrid = v === 'on'; render(); } },
    { id: 'info', label: '尺寸/EXIF', kind: 'toggle', value: info ? 'on' : 'off', onAction: (v) => { info = v === 'on'; render(); } },
    { id: 'fit', label: '适应窗口', onAction: () => {
      const r = rootEl();
      if (r && meta?.width) scale = Math.max(0.05, Math.min(4, (r.clientWidth - 40) / meta.width));
      render();
    } },
    { id: 'png', label: '转 PNG', onAction: () => toPng() },
  ]);
}

function rootEl(): HTMLElement | null { return document.getElementById('uprev-root'); }

function toPng(): void {
  const img = document.querySelector<HTMLImageElement>('#uprev-image');
  if (!img) return;
  try {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d')?.drawImage(img, 0, 0);
    U.exportFile('png', c.toDataURL('image/png').split(',')[1] || '', `${baseName()}.png`, 'base64');
  } catch (e) { U.showError(`转 PNG 失败：${String(e)}`); }
}

function render(): void {
  if (!meta) return;
  const r = resetRoot('uprev-image');
  r.style.cssText = 'display:flex;overflow:hidden;';

  const stage = document.createElement('div');
  stage.style.cssText = 'flex:1 1 auto;overflow:auto;display:flex;align-items:center;justify-content:center;padding:12px;';
  const box = document.createElement('div');
  box.style.cssText = 'position:relative;display:inline-block;';
  if (checker) box.style.background = 'repeating-conic-gradient(#9a9a9a 0% 25%, #e0e0e0 0% 50%) 50% / 16px 16px';
  box.style.border = '1px solid var(--uprev-border)';

  const img = document.createElement('img');
  img.id = 'uprev-image';
  img.src = meta.uri;
  img.alt = U.boot.fileName;
  img.style.cssText = `display:block;image-rendering:auto;zoom:${scale};`;
  img.onerror = () => U.showError('图片资源加载失败');
  box.appendChild(img);

  if (pixelGrid) {
    const grid = document.createElement('div');
    grid.style.cssText = `position:absolute;inset:0;pointer-events:none;zoom:${scale};background-image:linear-gradient(to right,rgba(255,0,0,.35) 1px,transparent 1px),linear-gradient(to bottom,rgba(255,0,0,.35) 1px,transparent 1px);background-size:1px 1px;`;
    box.appendChild(grid);
  }
  stage.appendChild(box);
  r.appendChild(stage);

  if (info) {
    const panel = document.createElement('aside');
    panel.style.cssText = 'flex:0 0 230px;overflow:auto;border-left:1px solid var(--uprev-border);background:var(--uprev-panel);padding:8px;';
    const rows: Array<[string, string]> = [
      ['格式', meta.format], ['尺寸', `${meta.width} × ${meta.height}`],
      ['体积', `${(meta.bytes / 1024).toFixed(1)} KB`], ['缩放', `${Math.round(scale * 100)}%`],
      ...Object.entries(meta.exif),
    ];
    for (const [k, v] of rows) {
      const d = document.createElement('div');
      d.style.cssText = 'display:flex;justify-content:space-between;gap:8px;padding:2px 0;border-bottom:1px solid var(--uprev-border);font-size:.88em;';
      const a = U.el('span', '', k); a.style.color = 'var(--uprev-muted)';
      const b = U.el('span', '', v); b.style.cssText = 'word-break:break-all;text-align:right;';
      d.append(a, b); panel.appendChild(d);
    }
    if (!Object.keys(meta.exif).length) {
      const d = U.el('div', '', '（无 EXIF 信息）');
      d.style.cssText = 'color:var(--uprev-muted);font-size:.85em;margin-top:8px;';
      panel.appendChild(d);
    }
    r.appendChild(panel);
  }
  tools();
  U.setStatus(`${meta.format} · ${meta.width}×${meta.height} · ${(meta.bytes / 1024).toFixed(1)} KB · 缩放 ${Math.round(scale * 100)}%`);
}

U.define({
  data: (payload) => { meta = payload as ImagePayload; scale = 1; render(); },
  command: (cmd) => { if (cmd === 'export') toPng(); },
});
