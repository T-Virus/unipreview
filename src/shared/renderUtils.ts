/** renderer 共享工具（每个 chunk 各自 bundle 一小份，避免跨 chunk 运行时依赖） */
import type { UniPreviewApi, ToolbarItem } from './shell';

export const U: UniPreviewApi = window.UniPreview;

export function root(): HTMLElement {
  return document.getElementById('uprev-root') as HTMLElement;
}

export function resetRoot(cls = ''): HTMLElement {
  const r = root();
  r.innerHTML = '';
  r.className = `uprev-root ${cls}`;
  return r;
}

export function zoomTools(
  getScale: () => number,
  setScale: (v: number) => void,
  extra: ToolbarItem[] = [],
): ToolbarItem[] {
  return [
    { id: 'zoom-out', label: '−', title: '缩小', onAction: () => setScale(Math.max(0.1, getScale() - 0.1)) },
    { id: 'zoom-in', label: '+', title: '放大', onAction: () => setScale(Math.min(8, getScale() + 0.1)) },
    { id: 'zoom-fit', label: '适应', title: '适应窗口', onAction: () => setScale(1) },
    ...extra,
  ];
}

/** SVG 字符串 -> 导出（SVG / PNG） */
export function exportSvg(svg: string, baseName: string): void {
  U.exportFile('svg', svg, `${baseName}.svg`);
}

export function svgToPng(svg: string, baseName: string, scale = 2): void {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    const vb = svg.match(/viewBox="[^"]*\s+([\d.]+)\s+([\d.]+)"/);
    const w = Number(vb?.[1]) || img.width || 800;
    const h = Number(vb?.[2]) || img.height || 600;
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      U.exportFile('png', canvas.toDataURL('image/png').split(',')[1] || '', `${baseName}.png`, 'base64');
    }
    URL.revokeObjectURL(url);
  };
  img.onerror = () => { URL.revokeObjectURL(url); U.showError('SVG 转 PNG 失败'); };
  img.src = url;
}

/** 简易虚拟列表：只渲染可见区间 */
export class VirtualList<T> {
  private lines: T[] = [];
  private rowHeight = 20;
  private scroller: HTMLElement;
  private spacer: HTMLElement;
  private layer: HTMLElement;
  private renderRow: (item: T, index: number) => HTMLElement;
  private onCount?: (n: number) => void;

  constructor(opts: {
    container: HTMLElement;
    rowHeight?: number;
    renderRow: (item: T, index: number) => HTMLElement;
    onCount?: (n: number) => void;
  }) {
    this.rowHeight = opts.rowHeight || 20;
    this.renderRow = opts.renderRow;
    this.onCount = opts.onCount;
    this.scroller = document.createElement('div');
    this.scroller.className = 'uprev-vlist';
    this.scroller.style.cssText = 'height:100%;overflow:auto;position:relative;';
    this.spacer = document.createElement('div');
    // width 必须撑满容器：layer 用 left:0;right:0 相对 spacer 定位，
    // 若 spacer 只有 1px，每行会被 overflow:hidden 裁到只剩第一个字符（行号/正文都看不见）
    this.spacer.style.cssText = 'position:relative;width:100%;';
    this.layer = document.createElement('div');
    this.layer.style.cssText = 'position:absolute;top:0;left:0;right:0;';
    this.spacer.appendChild(this.layer);
    this.scroller.appendChild(this.spacer);
    opts.container.appendChild(this.scroller);
    this.scroller.addEventListener('scroll', () => this.paint());
  }

  // 必须拷贝：调用方常持有同一数组并自行 push/append，直接持有引用会导致行数翻倍
  set(items: T[]): void { this.lines = items.slice(); this.spacer.style.height = `${this.lines.length * this.rowHeight}px`; this.onCount?.(this.lines.length); this.paint(); }
  append(items: T[]): void { this.lines.push(...items); this.spacer.style.height = `${this.lines.length * this.rowHeight}px`; this.onCount?.(this.lines.length); this.paint(); }
  get length(): number { return this.lines.length; }
  scrollToEnd(): void { this.scroller.scrollTop = this.lines.length * this.rowHeight; }
  scrollToTop(): void { this.scroller.scrollTop = 0; }
  refresh(): void { this.paint(); }

  private paint(): void {
    const start = Math.max(0, Math.floor(this.scroller.scrollTop / this.rowHeight) - 5);
    const visible = Math.ceil(this.scroller.clientHeight / this.rowHeight) + 10;
    const end = Math.min(this.lines.length, start + visible);
    this.layer.style.transform = `translateY(${start * this.rowHeight}px)`;
    const frag = document.createDocumentFragment();
    for (let i = start; i < end; i++) frag.appendChild(this.renderRow(this.lines[i], i));
    this.layer.innerHTML = '';
    this.layer.appendChild(frag);
  }
}

/** 虚拟表格：表头冻结 + 行列虚拟化（FR-2.2） */
export class VirtualGrid {
  private rows: string[][] = [];
  private colCount = 0;
  private rowH = 24;
  private colW: number[] = [];
  private wrap: HTMLElement;
  private scroller: HTMLElement;
  private spacer: HTMLElement;
  private layer: HTMLElement;
  private head: HTMLElement;
  private onSelect?: (row: number, col: number, value: string) => void;

  constructor(container: HTMLElement, onSelect?: (row: number, col: number, value: string) => void) {
    this.onSelect = onSelect;
    this.wrap = document.createElement('div');
    this.wrap.style.cssText = 'height:100%;display:flex;flex-direction:column;overflow:hidden;';
    this.head = document.createElement('div');
    this.head.style.cssText = 'flex:0 0 auto;overflow:hidden;border-bottom:1px solid var(--uprev-border);background:var(--uprev-panel);';
    this.scroller = document.createElement('div');
    this.scroller.style.cssText = 'flex:1 1 auto;overflow:auto;position:relative;';
    this.spacer = document.createElement('div');
    this.spacer.style.cssText = 'position:relative;width:1px;';
    this.layer = document.createElement('div');
    this.layer.style.cssText = 'position:absolute;top:0;left:0;';
    this.spacer.appendChild(this.layer);
    this.scroller.appendChild(this.spacer);
    this.wrap.append(this.head, this.scroller);
    container.appendChild(this.wrap);
    this.scroller.addEventListener('scroll', () => { this.head.scrollLeft = this.scroller.scrollLeft; this.paint(); });
  }

  scrollToTop(): void { this.scroller.scrollTop = 0; this.head.scrollLeft = 0; this.paint(); }
  scrollToEnd(): void { this.scroller.scrollTop = this.rows.length * this.rowH; this.paint(); }

  set(rows: string[][], colCount: number): void {
    this.rows = rows; this.colCount = colCount;
    this.colW = [];
    for (let c = 0; c < colCount; c++) {
      let w = 0;
      for (let r = 0; r < Math.min(rows.length, 60); r++) w = Math.max(w, (rows[r][c] || '').length);
      this.colW[c] = Math.max(72, Math.min(320, w * 8 + 24));
    }
    const totalW = this.colW.reduce((a, b) => a + b, 0) + 48;
    this.spacer.style.height = `${rows.length * this.rowH}px`;
    this.spacer.style.width = `${totalW}px`;
    this.head.style.width = '100%';
    this.renderHead();
    this.paint();
  }

  private renderHead(): void {
    const inner = document.createElement('div');
    inner.style.cssText = `display:flex;width:${this.colW.reduce((a, b) => a + b, 0) + 48}px;`;
    const corner = document.createElement('div');
    corner.style.cssText = `flex:0 0 48px;border-right:1px solid var(--uprev-border);padding:3px 6px;font-weight:600;`;
    corner.textContent = '#';
    inner.appendChild(corner);
    for (let c = 0; c < this.colCount; c++) {
      const d = document.createElement('div');
      d.style.cssText = `flex:0 0 ${this.colW[c]}px;border-right:1px solid var(--uprev-border);padding:3px 6px;font-weight:600;overflow:hidden;text-overflow:ellipsis;`;
      d.textContent = colName(c);
      inner.appendChild(d);
    }
    this.head.innerHTML = '';
    this.head.appendChild(inner);
  }

  private paint(): void {
    const start = Math.max(0, Math.floor(this.scroller.scrollTop / this.rowH) - 4);
    const visible = Math.ceil(this.scroller.clientHeight / this.rowH) + 8;
    const end = Math.min(this.rows.length, start + visible);
    this.layer.style.transform = `translateY(${start * this.rowH}px)`;
    const frag = document.createDocumentFragment();
    for (let r = start; r < end; r++) {
      const line = document.createElement('div');
      line.style.cssText = `display:flex;height:${this.rowH}px;line-height:${this.rowH}px;border-bottom:1px solid var(--uprev-border);width:${this.colW.reduce((a, b) => a + b, 0) + 48}px;`;
      const idx = document.createElement('div');
      idx.style.cssText = 'flex:0 0 48px;border-right:1px solid var(--uprev-border);padding:0 6px;color:var(--uprev-muted);';
      idx.textContent = String(r + 1);
      line.appendChild(idx);
      for (let c = 0; c < this.colCount; c++) {
        const cell = document.createElement('div');
        const v = this.rows[r][c] || '';
        cell.style.cssText = `flex:0 0 ${this.colW[c]}px;border-right:1px solid var(--uprev-border);padding:0 6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;`;
        cell.textContent = v;
        cell.title = v;
        cell.addEventListener('click', () => this.onSelect?.(r, c, v));
        line.appendChild(cell);
      }
      frag.appendChild(line);
    }
    this.layer.innerHTML = '';
    this.layer.appendChild(frag);
  }
}

export function colName(n: number): string {
  let s = '';
  n += 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

export function baseName(): string {
  return U.boot.fileName.replace(/\.[^.]+$/, '');
}

export function injectStyle(css: string): void {
  const s = document.createElement('style');
  s.textContent = css;
  document.head.appendChild(s);
}
