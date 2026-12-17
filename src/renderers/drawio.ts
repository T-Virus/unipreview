/**
 * FR-2.6：Draw.io 只读渲染（不内嵌完整编辑器）
 * mxGraphModel 图元 -> SVG：缩放、图层（页/顶点/连线/文本）、导出 PNG/SVG。
 */
import { U, resetRoot, baseName, zoomTools, exportSvg, svgToPng, injectStyle } from '../shared/renderUtils';

interface Point { x: number; y: number }
interface Cell {
  id: string; value: string; style: Record<string, string>; vertex: boolean; edge: boolean;
  parent: string; source?: string; target?: string;
  x: number; y: number; w: number; h: number; points: Point[];
}
interface Page { name: string; cells: Cell[] }
interface DrawioData { kind: 'drawio'; pages: Page[]; compressed: boolean }

let data: DrawioData | undefined;
let page = 0;
let scale = 1;
const layers = { vertex: true, edge: true, text: true };
let svgText = '';

const esc = (s: string) => U.escapeHtml(s);
const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

function plainText(html: string): string {
  return html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}

function color(v: string | undefined, d: string): string {
  if (!v || v === 'none' || v === 'default') return d;
  return /^#[0-9a-f]{3,8}$/i.test(v) ? v : d;
}

function shapeSvg(c: Cell): string {
  const s = c.style;
  const fill = color(s.fillColor, '#ffffff');
  const stroke = color(s.strokeColor, '#000000');
  const sw = num(s.strokeWidth, 1);
  const dash = s.dashed === '1' ? 'stroke-dasharray="6 4"' : '';
  const op = num(s.opacity, 100) / 100;
  const common = `fill="${fill}" stroke="${stroke}" stroke-width="${sw}" ${dash} opacity="${op}"`;
  const x = c.x, y = c.y, w = c.w, h = c.h;
  const shape = s.shape || (s.ellipse === '1' ? 'ellipse' : s.rhombus === '1' ? 'rhombus' : '');

  if (shape === 'ellipse' || s.ellipse === '1') {
    return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" ${common}/>`;
  }
  if (shape === 'rhombus') {
    return `<polygon points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}" ${common}/>`;
  }
  if (shape === 'triangle') {
    return `<polygon points="${x + w / 2},${y} ${x + w},${y + h} ${x},${y + h}" ${common}/>`;
  }
  if (shape === 'hexagon') {
    const o = w * 0.2;
    return `<polygon points="${x + o},${y} ${x + w - o},${y} ${x + w},${y + h / 2} ${x + w - o},${y + h} ${x + o},${y + h} ${x},${y + h / 2}" ${common}/>`;
  }
  if (shape === 'cylinder' || shape === 'cloud' || shape === 'actor' || shape === 'umlActor') {
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(12, h / 5)}" ${common}/>`;
  }
  const rx = s.rounded === '1' || s.rounded === undefined ? Math.min(8, h / 6, w / 6) : 0;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${common}/>`;
}

function textSvg(c: Cell): string {
  const txt = plainText(c.value);
  if (!txt) return '';
  const s = c.style;
  const fs = num(s.fontSize, 12);
  const fill = color(s.fontColor, '#000000');
  const bold = (num(s.fontStyle, 0) & 1) ? 'font-weight="bold"' : '';
  const italic = (num(s.fontStyle, 0) & 2) ? 'font-style="italic"' : '';
  const anchor = s.align === 'center' ? 'middle' : s.align === 'right' ? 'end' : 'start';
  const tx = s.align === 'center' ? c.x + c.w / 2 : s.align === 'right' ? c.x + c.w - 6 : c.x + 6;
  const lines = txt.split('\n').slice(0, 12);
  const startY = c.y + c.h / 2 - (lines.length - 1) * fs * 0.65 + fs * 0.35;
  const spans = lines.map((l, i) => `<tspan x="${tx}" y="${startY + i * fs * 1.3}">${esc(l)}</tspan>`).join('');
  return `<text fill="${fill}" font-size="${fs}" font-family="sans-serif" text-anchor="${anchor}" ${bold} ${italic}>${spans}</text>`;
}

function center(c: Cell | undefined): Point | undefined {
  return c ? { x: c.x + c.w / 2, y: c.y + c.h / 2 } : undefined;
}

function edgeSvg(c: Cell, map: Map<string, Cell>): string {
  const s = c.style;
  const stroke = color(s.strokeColor, '#000000');
  const sw = num(s.strokeWidth, 1);
  const dash = s.dashed === '1' ? 'stroke-dasharray="6 4"' : '';
  const src = center(map.get(c.source || ''));
  const dst = center(map.get(c.target || ''));
  const pts = c.points.map((p) => `${p.x},${p.y}`);
  let d: string;
  if (src && dst) {
    const p = [src, ...c.points, dst];
    d = `M ${p[0].x} ${p[0].y} ` + p.slice(1).map((q) => `L ${q.x} ${q.y}`).join(' ');
  } else if (pts.length >= 2) {
    d = `M ${pts[0].replace(',', ' ')} ` + pts.slice(1).map((q) => `L ${q.replace(',', ' ')}`).join(' ');
  } else return '';
  const endArrow = s.endArrow !== 'none' && s.endArrow !== 'none;';
  const marker = endArrow ? 'marker-end="url(#uprev-arrow)"' : '';
  let out = `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" ${dash} ${marker}/>`;
  if (layers.text && c.value) {
    const mid = src && dst ? { x: (src.x + dst.x) / 2, y: (src.y + dst.y) / 2 } : c.points[0];
    if (mid) out += `<rect x="${mid.x - 40}" y="${mid.y - 9}" width="80" height="18" fill="var(--uprev-bg, #fff)" opacity="0.85"/><text x="${mid.x}" y="${mid.y + 4}" font-size="11" text-anchor="middle" fill="${color(s.fontColor, '#000')}" font-family="sans-serif">${esc(plainText(c.value).slice(0, 24))}</text>`;
  }
  return out;
}

function buildSvg(): string {
  const cells = data?.pages[page]?.cells || [];
  const map = new Map<string, Cell>();
  for (const c of cells) if (c.vertex) map.set(c.id, c);
  const all: Point[] = [];
  for (const c of cells) {
    if (c.vertex) { all.push({ x: c.x, y: c.y }, { x: c.x + c.w, y: c.y + c.h }); }
    else all.push(...c.points);
  }
  let minX = 0, minY = 0, maxX = 800, maxY = 600;
  if (all.length) {
    minX = Math.min(...all.map((p) => p.x)); minY = Math.min(...all.map((p) => p.y));
    maxX = Math.max(...all.map((p) => p.x)); maxY = Math.max(...all.map((p) => p.y));
  }
  const pad = 40;
  const w = Math.max(200, maxX - minX + pad * 2);
  const h = Math.max(150, maxY - minY + pad * 2);
  const vb = `${minX - pad} ${minY - pad} ${w} ${h}`;

  let body = `<defs><marker id="uprev-arrow" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L0,6 L9,3 z" fill="#000"/></marker></defs>`;
  body += '<g id="layer-vertex">';
  if (layers.vertex) for (const c of cells) if (c.vertex && c.parent !== '0') body += shapeSvg(c);
  body += '</g><g id="layer-edge">';
  if (layers.edge) for (const c of cells) if (c.edge) body += edgeSvg(c, map);
  body += '</g><g id="layer-text">';
  if (layers.text) for (const c of cells) if (c.vertex && c.parent !== '0') body += textSvg(c);
  body += '</g>';
  svgText = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${w * scale}" height="${h * scale}">${body}</svg>`;
  U.setStatus(`页 ${page + 1}/${data?.pages.length || 1} · ${cells.filter((c) => c.vertex).length} 图元 · ${cells.filter((c) => c.edge).length} 连线 · 缩放 ${Math.round(scale * 100)}%`);
  return svgText;
}

function tools(): void {
  U.toolbar([
    ...zoomTools(() => scale, (v) => { scale = v; render(); }),
    {
      id: 'page', label: '页', kind: 'select',
      options: (data?.pages || []).map((p, i) => ({ value: String(i), label: p.name })),
      value: String(page), onAction: (v) => { page = Number(v); render(); },
    },
    { id: 'l-vertex', label: '图形层', kind: 'toggle', value: layers.vertex ? 'on' : 'off', onAction: (v) => { layers.vertex = v === 'on'; render(); } },
    { id: 'l-edge', label: '连线层', kind: 'toggle', value: layers.edge ? 'on' : 'off', onAction: (v) => { layers.edge = v === 'on'; render(); } },
    { id: 'l-text', label: '文本层', kind: 'toggle', value: layers.text ? 'on' : 'off', onAction: (v) => { layers.text = v === 'on'; render(); } },
    { id: 'svg', label: '导出 SVG', onAction: () => exportSvg(svgText, baseName()) },
    { id: 'png', label: '导出 PNG', onAction: () => svgToPng(svgText, baseName()) },
  ]);
}

function render(): void {
  const r = resetRoot('uprev-drawio');
  r.style.overflow = 'auto';
  injectStyle('.uprev-drawio{background:var(--uprev-bg);padding:12px}.uprev-drawio svg{background:#fff;border:1px solid var(--uprev-border)}');
  const box = document.createElement('div');
  box.innerHTML = buildSvg();
  r.appendChild(box);
  tools();
}

U.define({
  data: (payload) => {
    data = payload as DrawioData;
    page = 0; scale = 1;
    if (!data.pages.length) { U.showError('未找到可渲染的 diagram 节点'); return; }
    render();
    if (data.compressed) U.notice('已解压 compressed drawio 图（只读渲染，不含动画与编辑器）');
  },
  command: (cmd) => {
    if (cmd === 'export') exportSvg(svgText, baseName());
  },
  theme: () => render(),
});
