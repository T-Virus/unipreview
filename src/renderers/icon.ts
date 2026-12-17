/**
 * .icon 图标资源预览（补齐组）：多尺寸目录、棋盘格、像素网格、
 * 缩放、尺寸/位深信息、SVG/JSON/纯文本源码、导出 PNG/SVG。
 */
import { U, resetRoot, baseName, zoomTools, svgToPng, injectStyle } from '../shared/renderUtils';

interface IconEntry { name: string; width: number; height: number; bits: number; uri: string; kind: 'png' | 'bmp' | 'svg' | 'text' | 'json'; bytes?: number }
interface IconData {
  kind: 'icon';
  format: 'ico' | 'cur' | 'png' | 'jpeg' | 'gif' | 'webp' | 'bmp' | 'svg' | 'json' | 'text';
  entries: IconEntry[]; source?: string; json?: unknown; bytes: number; warnings: string[];
}

let data: IconData | undefined;
let active = 0;
let scale = 1;
let checker = true;
let pixelGrid = false;
let showSource = false;

function isRaster(): boolean {
  return !!data && ['ico', 'cur', 'png', 'jpeg', 'gif', 'webp', 'bmp'].includes(data.format);
}

function tools(): void {
  const items = [
    ...zoomTools(() => scale, (v) => { scale = v; render(); }),
  ];
  if (data && data.entries.length > 1) {
    items.push({
      id: 'entry', label: '尺寸', kind: 'select' as const,
      options: data.entries.map((e, i) => ({ value: String(i), label: e.name })),
      value: String(active), onAction: (v: string) => { active = Number(v); scale = 1; render(); },
    });
  }
  if (isRaster()) {
    items.push({ id: 'checker', label: '棋盘格', kind: 'toggle' as const, value: checker ? 'on' : 'off', onAction: (v: string) => { checker = v === 'on'; render(); } });
    items.push({ id: 'grid', label: '像素网格', kind: 'toggle' as const, value: pixelGrid ? 'on' : 'off', onAction: (v: string) => { pixelGrid = v === 'on'; render(); } });
    items.push({ id: 'png', label: '导出 PNG', onAction: () => toPng() });
  }
  if (data?.source !== undefined) {
    items.push({ id: 'source', label: showSource ? '预览' : '源码', onAction: () => { showSource = !showSource; render(); } });
  }
  if (data?.format === 'svg') {
    items.push({ id: 'svg', label: '导出 SVG', onAction: () => U.exportFile('svg', data?.source || '', `${baseName()}.svg`) });
    items.push({ id: 'png', label: '转 PNG', onAction: () => svgToPng(data?.source || '', baseName()) });
  }
  U.toolbar(items);
}

function toPng(): void {
  const img = document.querySelector<HTMLImageElement>('#uprev-icon-img');
  if (!img) return;
  try {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d')?.drawImage(img, 0, 0);
    U.exportFile('png', c.toDataURL('image/png').split(',')[1] || '', `${baseName()}.png`, 'base64');
  } catch (e) { U.showError(`导出 PNG 失败：${String(e)}`); }
}

function renderSource(): void {
  const r = resetRoot('uprev-icon');
  r.style.cssText = 'overflow:auto;';
  const pre = document.createElement('pre');
  pre.className = 'uprev-code uprev-pad';
  pre.textContent = data?.source || '';
  r.appendChild(pre);
  tools();
  U.setStatus(`${data?.format.toUpperCase()} 源码 · ${(data?.source || '').length} 字符`);
}

function renderJson(r: HTMLElement): void {
  const list = document.createElement('div');
  list.style.cssText = 'flex:0 0 230px;overflow:auto;border-right:1px solid var(--uprev-border);background:var(--uprev-panel);padding:6px;';
  for (const e of (data?.entries || [])) {
    const d = U.el('div', 'uprev-icon-item', e.name);
    list.appendChild(d);
  }
  const pre = document.createElement('pre');
  pre.className = 'uprev-code';
  pre.style.cssText = 'flex:1 1 auto;overflow:auto;padding:10px;';
  pre.textContent = JSON.stringify(data?.json, null, 2);
  r.append(list, pre);
  U.setStatus(`JSON 图标集 · ${data?.entries.length || 0} 个条目`);
}

function renderRaster(): void {
  const r = resetRoot('uprev-icon');
  r.style.cssText = 'display:flex;overflow:hidden;';
  const list = document.createElement('aside');
  list.style.cssText = 'flex:0 0 190px;overflow:auto;border-right:1px solid var(--uprev-border);background:var(--uprev-panel);padding:6px;';
  (data?.entries || []).forEach((e, i) => {
    const item = document.createElement('div');
    item.className = 'uprev-icon-item';
    if (i === active) item.style.background = 'var(--uprev-hover)';
    const thumb = document.createElement('img');
    thumb.src = e.uri;
    thumb.style.cssText = 'width:24px;height:24px;object-fit:contain;vertical-align:middle;margin-right:6px;';
    item.appendChild(thumb);
    item.appendChild(document.createTextNode(e.name));
    item.addEventListener('click', () => { active = i; scale = 1; render(); });
    list.appendChild(item);
  });

  const stage = document.createElement('div');
  stage.style.cssText = 'flex:1 1 auto;overflow:auto;display:flex;align-items:center;justify-content:center;padding:14px;';
  const box = document.createElement('div');
  box.style.cssText = 'position:relative;display:inline-block;border:1px solid var(--uprev-border);';
  if (checker) box.style.background = 'repeating-conic-gradient(#9a9a9a 0% 25%, #e0e0e0 0% 50%) 50% / 16px 16px';
  const img = document.createElement('img');
  img.id = 'uprev-icon-img';
  const cur = data?.entries[active];
  img.src = cur?.uri || '';
  img.alt = cur?.name || U.boot.fileName;
  img.style.cssText = `display:block;image-rendering:${scale >= 4 ? 'pixelated' : 'auto'};zoom:${scale};`;
  img.onerror = () => U.showError('图标数据解码失败（ICO 内嵌 BMP 可能含不支持的位深）');
  box.appendChild(img);
  if (pixelGrid && cur) {
    const g = document.createElement('div');
    g.style.cssText = `position:absolute;inset:0;pointer-events:none;zoom:${scale};background-image:linear-gradient(to right,rgba(255,0,0,.3) 1px,transparent 1px),linear-gradient(to bottom,rgba(255,0,0,.3) 1px,transparent 1px);background-size:1px 1px;`;
    box.appendChild(g);
  }
  stage.appendChild(box);
  r.append(list, stage);
  tools();
  U.setStatus(`${data?.format.toUpperCase()} · ${cur?.name || ''} · ${cur?.bits ? cur.bits + 'bpp · ' : ''}${cur?.bytes ? (cur.bytes / 1024).toFixed(1) + ' KB · ' : ''}${data?.entries.length || 0} 个尺寸 · 缩放 ${Math.round(scale * 100)}%`);
}

function renderSvg(): void {
  const r = resetRoot('uprev-icon');
  r.style.cssText = 'overflow:auto;padding:12px;';
  const box = document.createElement('div');
  box.style.cssText = `display:inline-block;border:1px solid var(--uprev-border);background:#fff;zoom:${scale};`;
  box.innerHTML = data?.source || '';
  const svg = box.querySelector('svg');
  if (svg) { svg.style.maxWidth = 'none'; }
  r.appendChild(box);
  tools();
  U.setStatus(`SVG 图标 · ${data?.entries[0]?.name || ''} · 缩放 ${Math.round(scale * 100)}%`);
}

function render(): void {
  if (!data) return;
  injectStyle('.uprev-icon-item{cursor:pointer;padding:3px 5px;font-size:.88em;color:var(--uprev-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.uprev-icon-item:hover{color:var(--uprev-fg);background:var(--uprev-hover)}');
  if (showSource) { renderSource(); return; }
  if (isRaster()) { renderRaster(); return; }
  const r = resetRoot('uprev-icon');
  r.style.cssText = 'display:flex;overflow:hidden;';
  if (data.format === 'svg') { renderSvg(); return; }
  if (data.format === 'json') { renderJson(r); tools(); return; }
  renderSource();
  if (data.warnings.length) U.notice(data.warnings.join(' ｜ '), 'warn');
}

U.define({
  data: (payload) => {
    data = payload as IconData;
    active = 0; scale = 1; showSource = false;
    render();
    if (data.warnings.length) U.notice(data.warnings.slice(0, 2).join(' ｜ '), 'warn');
  },
  command: (cmd) => { if (cmd === 'export') { if (isRaster()) toPng(); else if (data?.source) U.exportFile(data.format === 'json' ? 'json' : 'txt', data.source, `${baseName()}.${data.format === 'json' ? 'json' : 'txt'}`); } },
});
