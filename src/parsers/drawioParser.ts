/**
 * Draw.io（.drawio/.dio）只读解析（FR-2.6）：
 * 不内嵌完整编辑器，只把 mxGraphModel 还原成轻量图元，交给 webview 画 SVG。
 * 支持未压缩 XML 与 compressed="true" 的 base64 + raw-deflate。
 */
import * as zlib from 'node:zlib';

export interface DrawioPoint { x: number; y: number }
export interface DrawioCell {
  id: string;
  value: string;
  style: Record<string, string>;
  vertex: boolean;
  edge: boolean;
  parent: string;
  source?: string;
  target?: string;
  x: number; y: number; w: number; h: number;
  points: DrawioPoint[];
}
export interface DrawioPage { name: string; cells: DrawioCell[] }
export interface DrawioData { kind: 'drawio'; pages: DrawioPage[]; compressed: boolean }

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([\w:-]+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) out[m[1]] = decodeEntities(m[2]);
  return out;
}

function parseStyle(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of s.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeEntities(part.slice(i + 1).trim());
  }
  return out;
}

function num(v: string | undefined, d = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function parseModel(xml: string): DrawioCell[] {
  const cells: DrawioCell[] = [];
  const cellRe = /<mxCell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/mxCell>)/g;
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(xml))) {
    const a = attrs(m[1]);
    const inner = m[2] || '';
    const g = /<mxGeometry\b([^>]*?)(?:\/>|>([\s\S]*?)<\/mxGeometry>)/.exec(inner);
    const ga = g ? attrs(g[1]) : {};
    const gi = g ? (g[2] || '') : '';
    const points: DrawioPoint[] = [];
    const pointRe = /<mxPoint\b([^>]*)\/?\s*>/g;
    let pm: RegExpExecArray | null;
    while ((pm = pointRe.exec(gi))) {
      const pa = attrs(pm[1]);
      points.push({ x: num(pa.x), y: num(pa.y) });
    }
    cells.push({
      id: a.id || '',
      value: a.value || '',
      style: parseStyle(a.style || ''),
      vertex: a.vertex === '1',
      edge: a.edge === '1',
      parent: a.parent || '',
      source: a.source,
      target: a.target,
      x: num(ga.x), y: num(ga.y), w: num(ga.width, 100), h: num(ga.height, 60),
      points,
    });
  }
  return cells;
}

function decompress(raw: string): string {
  const b64 = raw.replace(/\s+/g, '');
  const buf = Buffer.from(b64, 'base64');
  const encoded = buf.toString('utf8');
  let deflated: Buffer;
  try {
    deflated = Buffer.from(decodeURIComponent(encoded), 'binary');
  } catch {
    deflated = buf;
  }
  try {
    return zlib.inflateRawSync(deflated).toString('utf8');
  } catch {
    return zlib.inflateSync(deflated).toString('utf8');
  }
}

export function parseDrawio(text: string): DrawioData {
  const pages: DrawioPage[] = [];
  const compressed = /compressed\s*=\s*"true"/i.test(text);
  const diagramRe = /<diagram\b([^>]*)>([\s\S]*?)<\/diagram>/g;
  let m: RegExpExecArray | null;
  while ((m = diagramRe.exec(text))) {
    const a = attrs(m[1]);
    let body = m[2].trim();
    if (!body) continue;
    if (compressed || !body.includes('<mxGraphModel')) {
      try { body = decompress(body); } catch { /* 已解压或不可解压则按 XML 处理 */ }
    }
    body = decodeEntities(body);
    pages.push({ name: a.name || `Page ${pages.length + 1}`, cells: parseModel(body) });
  }
  if (!pages.length && text.includes('<mxGraphModel')) {
    pages.push({ name: 'Page 1', cells: parseModel(decodeEntities(text)) });
  }
  return { kind: 'drawio', pages, compressed };
}
