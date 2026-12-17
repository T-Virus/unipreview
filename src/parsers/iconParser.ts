/**
 * .icon 内容嗅探与解析（补齐组）
 *
 * `.icon` 在不同项目里可能是：Windows ICO/CUR 图标（含多尺寸目录）、
 * 单个位图（PNG/JPEG/GIF/WebP/BMP）、SVG 文本、JSON 图标集描述，甚至纯文本。
 * 全部在扩展宿主侧嗅探并转成 data: URI / 结构化数据，webview 零网络请求。
 */
export interface IconEntry {
  name: string;
  width: number;
  height: number;
  bits: number;
  uri: string;
  kind: 'png' | 'bmp' | 'svg' | 'text' | 'json';
  bytes?: number;
}
export interface IconData {
  kind: 'icon';
  format: 'ico' | 'cur' | 'png' | 'jpeg' | 'gif' | 'webp' | 'bmp' | 'svg' | 'json' | 'text';
  entries: IconEntry[];
  source?: string;
  json?: unknown;
  bytes: number;
  warnings: string[];
}

const u16 = (b: Buffer, o: number) => b.readUInt16LE(o);
const u32 = (b: Buffer, o: number) => b.readUInt32LE(o);
const b64 = (b: Buffer, mime: string) => `data:${mime};base64,${b.toString('base64')}`;

function isUtf8(b: Buffer): boolean {
  try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch { return false; }
}

function sniffImage(b: Buffer): IconData['format'] | undefined {
  if (b.length >= 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.toString('ascii', 0, 3) === 'GIF') return 'gif';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (b.toString('ascii', 0, 2) === 'BM') return 'bmp';
  return undefined;
}

// PNG IHDR 的宽高为大端序（区别于 ICO/BMP 的小端）
function pngSize(b: Buffer): [number, number] { return [b.readUInt32BE(16), b.readUInt32BE(20)]; }
function gifSize(b: Buffer): [number, number] { return [u16(b, 6), u16(b, 8)]; }
function bmpSize(b: Buffer): [number, number] { return [Math.abs(b.readInt32LE(18)), Math.abs(b.readInt32LE(22))]; }

function jpegSize(b: Buffer): [number, number] {
  let o = 2;
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) { o++; continue; }
    const marker = b[o + 1], len = b.readUInt16BE(o + 2);
    if ([0xc0, 0xc1, 0xc2, 0xc3].includes(marker)) return [b.readUInt16BE(o + 7), b.readUInt16BE(o + 5)];
    o += 2 + len;
  }
  return [0, 0];
}

/**
 * ICO 内嵌的 BMP 缺 BITMAPFILEHEADER 且 biHeight 为 2 倍（XOR + AND mask），
 * 这里补齐文件头并修正高度，使其可作为 data:image/bmp 正常显示。
 */
function icoBmpToBmp(data: Buffer): string | undefined {
  if (data.length < 40) return undefined;
  const biSize = u32(data, 0);
  const height = Math.abs(data.readInt32LE(8)) / 2;
  const bitCount = u16(data, 14);
  const clrUsed = u32(data, 32);
  const palette = bitCount <= 8 ? (clrUsed || (1 << bitCount)) * 4 : 0;
  const offset = 14 + biSize + palette;
  const out = Buffer.alloc(14 + data.length);
  out.write('BM', 0);
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(offset, 10);
  data.copy(out, 14);
  out.writeInt32LE(height, 14 + 8); // 修正 BITMAPINFOHEADER.biHeight
  out.writeUInt32LE(0, 14 + 20);    // biSizeImage 交由解码器计算
  return b64(out, 'image/bmp');
}

function parseIco(b: Buffer, format: 'ico' | 'cur'): IconData {
  const warnings: string[] = [];
  const count = u16(b, 4);
  const entries: IconEntry[] = [];
  for (let i = 0; i < Math.min(count, 64); i++) {
    const o = 6 + i * 16;
    if (o + 16 > b.length) break;
    const w = b[o] || 256, h = b[o + 1] || 256;
    const bits = u16(b, o + 6);
    const size = u32(b, o + 8);
    const off = u32(b, o + 12);
    if (off + size > b.length || size < 8) { warnings.push(`第 ${i + 1} 个图标条目越界，已跳过`); continue; }
    const img = b.subarray(off, off + size);
    const inner = sniffImage(img);
    let uri: string;
    let kind: IconEntry['kind'] = 'png';
    if (inner === 'png') { uri = b64(img, 'image/png'); }
    else {
      const fixed = icoBmpToBmp(img);
      if (!fixed) { warnings.push(`第 ${i + 1} 个图标数据无法还原`); continue; }
      uri = fixed; kind = 'bmp';
    }
    entries.push({ name: `${w}×${h} · ${bits}bpp`, width: w, height: h, bits, uri, kind, bytes: size });
  }
  if (!entries.length) warnings.push('ICO 目录为空或全部条目不可解析');
  return { kind: 'icon', format, entries, bytes: b.length, warnings };
}

function cleanSvg(src: string): string {
  // CSP 已阻断脚本执行，这里再做基础清洗，避免外链与内联事件
  return src
    .replace(/<\?xml[^>]*\?>/gi, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son\w+\s*=\s*["'][^"']*["']/gi, '')
    .replace(/(href|src)\s*=\s*["']https?:[^"']*["']/gi, '$1=""');
}

function singleImage(b: Buffer, format: NonNullable<ReturnType<typeof sniffImage>>): IconData {
  const [w, h] = format === 'png' ? pngSize(b)
    : format === 'gif' ? gifSize(b)
    : format === 'bmp' ? bmpSize(b)
    : format === 'jpeg' ? jpegSize(b)
    : [0, 0];
  const mime: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
  return {
    kind: 'icon', format,
    entries: [{ name: w && h ? `${w}×${h}` : '图片', width: w, height: h, bits: 0, uri: b64(b, mime[format]), kind: format === 'bmp' ? 'bmp' : 'png', bytes: b.length }],
    bytes: b.length, warnings: [],
  };
}

export function parseIcon(buf: Buffer, fileName: string): IconData {
  const b = Buffer.from(buf);
  // 1) ICO / CUR 目录
  if (b.length >= 6 && b[0] === 0 && b[1] === 0 && (b[2] === 1 || b[2] === 2) && b[3] === 0) {
    return parseIco(b, b[2] === 1 ? 'ico' : 'cur');
  }
  // 2) 单个位图
  const imgFormat = sniffImage(b);
  if (imgFormat) return singleImage(b, imgFormat);

  // 3) 文本：SVG / JSON / 纯文本
  const text = (isUtf8(b) ? b.toString('utf8') : b.toString('latin1')).replace(/^\uFEFF/, '');
  const trimmed = text.trim();
  if (/<svg[\s>]/i.test(trimmed)) {
    const vb = /viewBox\s*=\s*["']([^"']+)["']/i.exec(trimmed);
    const parts = vb?.[1].trim().split(/[\s,]+/).map(Number) || [];
    const w = Number(/<svg[^>]*\bwidth\s*=\s*["']?([\d.]+)/i.exec(trimmed)?.[1]) || parts[2] || 0;
    const h = Number(/<svg[^>]*\bheight\s*=\s*["']?([\d.]+)/i.exec(trimmed)?.[1]) || parts[3] || 0;
    return {
      kind: 'icon', format: 'svg',
      entries: [{ name: w && h ? `${w}×${h}` : 'SVG', width: w, height: h, bits: 0, uri: '', kind: 'svg' }],
      source: cleanSvg(trimmed), bytes: b.length, warnings: [],
    };
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const json: unknown = JSON.parse(trimmed);
      const names: IconEntry[] = [];
      const list = Array.isArray(json) ? json : (json as Record<string, unknown>)?.icons || (json as Record<string, unknown>)?.glyphs;
      if (Array.isArray(list)) {
        for (const it of list.slice(0, 500)) {
          const o = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
          names.push({ name: String(o.name || o.id || o.title || `icon-${names.length}`), width: 0, height: 0, bits: 0, uri: '', kind: 'json' });
        }
      } else if (json && typeof json === 'object') {
        for (const k of Object.keys(json as object).slice(0, 500)) {
          names.push({ name: k, width: 0, height: 0, bits: 0, uri: '', kind: 'json' });
        }
      }
      return { kind: 'icon', format: 'json', entries: names, source: trimmed, json, bytes: b.length, warnings: names.length ? [] : ['JSON 中未找到图标条目'] };
    } catch { /* 落到纯文本 */ }
  }
  return { kind: 'icon', format: 'text', entries: [], source: text, bytes: b.length, warnings: ['未识别为已知图标格式，按纯文本展示源码'] };
}
