/**
 * 编码嗅探（FR-2.3 / FR-3.7）：BOM + 字节特征，UTF-8 / UTF-16LE / GBK / ShiftJIS。
 * 在扩展宿主（Node）侧完成解码，webview 只收字符串，避免打包 Buffer polyfill。
 */
import * as iconv from 'iconv-lite';

export type Encoding = 'utf8' | 'utf16le' | 'utf16be' | 'gbk' | 'shiftjis';

export interface DecodeResult {
  text: string;
  encoding: Encoding;
  bom: boolean;
}

function looksUtf8(buf: Buffer): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return true;
  } catch { return false; }
}

/** ShiftJIS 平假名/片假名特征字节对占比 */
function shiftJisScore(buf: Buffer): number {
  let hits = 0;
  let pairs = 0;
  const n = Math.min(buf.length, 8192);
  for (let i = 0; i + 1 < n; i++) {
    const a = buf[i];
    if (a >= 0x81 && a <= 0x9f) {
      pairs++;
      const b = buf[i + 1];
      if (b >= 0x40 && b <= 0xfc) hits++;
    }
  }
  return pairs ? hits / pairs : 0;
}

export function sniffEncoding(buf: Buffer): Encoding {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return 'utf16le';
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return 'utf8';
  // UTF-16BE 的 BOM 是 FE FF（与 LE 的 FF FE 相反），必须单独识别，否则会按 LE 解出乱码
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return 'utf16be';
  // 大量 NUL -> UTF-16。ASCII 文本在 LE 下 NUL 位于奇数位，BE 下位于偶数位；
  // 据此区分字节序（无 BOM 时），否则 BE 会被错判成 LE 而解出乱码。
  const n = Math.min(buf.length, 4096);
  let zerosEven = 0, zerosOdd = 0;
  for (let i = 0; i < n; i++) if (buf[i] === 0) { if (i % 2 === 0) zerosEven++; else zerosOdd++; }
  if (zerosEven + zerosOdd > n * 0.25) return zerosEven > zerosOdd ? 'utf16be' : 'utf16le';
  if (looksUtf8(buf)) return 'utf8';
  return shiftJisScore(buf) > 0.55 ? 'shiftjis' : 'gbk';
}

export function decodeBytes(buf: Buffer, setting: string): DecodeResult {
  let encoding: Encoding;
  if (setting === 'auto') encoding = sniffEncoding(buf);
  else encoding = (setting === 'utf16le' || setting === 'utf16be' ? setting : setting === 'shiftjis' ? 'shiftjis' : setting === 'gbk' ? 'gbk' : 'utf8');

  let bom = false;
  let body = buf;
  if (encoding === 'utf8' && buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    body = buf.subarray(3); bom = true;
  } else if (encoding === 'utf16le' && buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    body = buf.subarray(2); bom = true;
  } else if (encoding === 'utf16be' && buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    body = buf.subarray(2); bom = true;
  }
  try {
    return { text: iconv.decode(body, encoding), encoding, bom };
  } catch {
    return { text: new TextDecoder('utf-8', { fatal: false }).decode(body), encoding: 'utf8', bom };
  }
}
