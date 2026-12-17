/**
 * 图片元数据（FR-3.4）：尺寸 + 基础 EXIF，纯字节解析，不引入第三方库。
 */
export interface ImageMeta {
  kind: 'image';
  format: string;
  width: number;
  height: number;
  bytes: number;
  exif: Record<string, string>;
}

const u16le = (b: Buffer, o: number) => b.readUInt16LE(o);
const u16be = (b: Buffer, o: number) => b.readUInt16BE(o);
const u32le = (b: Buffer, o: number) => b.readUInt32LE(o);
const u32be = (b: Buffer, o: number) => b.readUInt32BE(o);

function jpegSize(b: Buffer): { width: number; height: number } | undefined {
  let o = 2;
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) { o++; continue; }
    const marker = b[o + 1];
    if (marker === 0xd8 || marker === 0xd9) { o += 2; continue; }
    const len = u16be(b, o + 2);
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      return { height: u16be(b, o + 5), width: u16be(b, o + 7) };
    }
    o += 2 + len;
  }
  return undefined;
}

/** 读取 JPEG APP1/Exif 的常见标签（TIFF IFD0） */
function readExif(b: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let o = 2;
  while (o + 4 < b.length) {
    if (b[o] !== 0xff) { o++; continue; }
    const marker = b[o + 1];
    const len = u16be(b, o + 2);
    if (marker === 0xe1 && b.toString('ascii', o + 4, o + 8) === 'Exif') {
      const tiff = o + 10;
      if (tiff + 8 > b.length) break;
      const le = b.toString('ascii', tiff, tiff + 2) === 'II';
      const u16 = le ? u16le : u16be;
      const u32 = le ? u32le : u32be;
      const ifd = tiff + u32(b, tiff + 4);
      if (ifd + 2 > b.length) break;
      const count = Math.min(u16(b, ifd), 200);
      const names: Record<number, string> = {
        0x010f: 'Make', 0x0110: 'Model', 0x0112: 'Orientation',
        0x0131: 'Software', 0x0132: 'DateTime', 0x8298: 'Copyright',
        0x011a: 'XResolution', 0x011b: 'YResolution', 0x0128: 'ResolutionUnit',
        0x8827: 'ISOSpeedRatings', 0x829a: 'ExposureTime', 0x829d: 'FNumber',
        0x920a: 'FocalLength',
      };
      for (let i = 0; i < count; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 12 > b.length) break;
        const tag = u16(b, e);
        const name = names[tag];
        if (!name) continue;
        const type = u16(b, e + 2);
        const cnt = u32(b, e + 4);
        const vo = cnt * (type === 3 ? 2 : type === 4 || type === 5 || type === 10 ? 4 : 1) <= 4
          ? e + 8 : tiff + u32(b, e + 8);
        if (vo + 4 > b.length) continue;
        let v: string;
        if (type === 2) v = b.toString('ascii', vo, Math.min(vo + cnt, b.length)).replace(/\0+$/, '');
        else if (type === 3) v = String(u16(b, vo));
        else if (type === 4) v = String(u32(b, vo));
        else if (type === 5) {
          const num = u32(b, vo), den = u32(b, vo + 4);
          v = den ? String(num / den) : String(num);
        } else v = String(u16(b, vo));
        out[name] = v;
      }
      break;
    }
    if (marker === 0xda) break;
    o += 2 + len;
  }
  return out;
}

export function parseImageMeta(buf: Buffer, fileName: string): ImageMeta {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  let format = ext.toUpperCase();
  let width = 0, height = 0;
  const exif: Record<string, string> = {};

  if (buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    format = 'PNG'; width = u32be(buf, 16); height = u32be(buf, 20);
  } else if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    format = 'JPEG';
    const s = jpegSize(buf);
    if (s) { width = s.width; height = s.height; }
    Object.assign(exif, readExif(buf));
  } else if (buf.toString('ascii', 0, 3) === 'GIF') {
    format = 'GIF'; width = u16le(buf, 6); height = u16le(buf, 8);
  } else if (buf.toString('ascii', 0, 2) === 'BM') {
    format = 'BMP'; width = u32le(buf, 18); height = Math.abs(buf.readInt32LE(22));
  } else if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    format = 'WEBP';
    const fourcc = buf.toString('ascii', 12, 16);
    if (fourcc === 'VP8X') { width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)); height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)); }
    else if (fourcc === 'VP8 ') { width = u16le(buf, 26) & 0x3fff; height = u16le(buf, 28) & 0x3fff; }
    else if (fourcc === 'VP8L') {
      const bits = u32le(buf, 21);
      width = (bits & 0x3fff) + 1; height = ((bits >> 14) & 0x3fff) + 1;
    }
  } else if (buf.length >= 6 && buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) {
    format = 'ICO';
    const n = u16le(buf, 4);
    if (n > 0 && buf.length >= 22) { width = buf[6] || 256; height = buf[7] || 256; }
  }

  return { kind: 'image', format, width, height, bytes: buf.length, exif };
}
