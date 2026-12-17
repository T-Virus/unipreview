/**
 * 文本 / 日志命令式预览的数据准备（FR-3.7）：
 *  - 编码识别（复用 encoding.ts 嗅探）
 *  - 大文件分块（每片 2000 行），配合 webview 虚拟滚动，50MB 不卡死
 *  - 嗅探内容形态（表格 / Markdown / 纯文本）
 */
import * as vscode from 'vscode';
import { decodeBytes } from './encoding';

export interface TextLogMeta {
  kind: 'textlog';
  ext: string;
  encoding: string;
  totalBytes: number;
  totalLines: number;
  isLog: boolean;
  sniff: 'table' | 'markdown' | 'text';
  truncated: boolean;
}

export const CHUNK_LINES = 2000;

export interface TextLogPayload {
  meta: TextLogMeta;
  chunks: string[][];
}

function sniffShape(lines: string[]): TextLogMeta['sniff'] {
  const sample = lines.filter((l) => l.trim()).slice(0, 30);
  if (!sample.length) return 'text';
  if (/^\s*#{1,6}\s|^\s*[-*]\s|^\s*```|^\s*>\s/.test(sample.slice(0, 10).join('\n'))) return 'markdown';
  const sep = [',', '\t', ';', '|'].find((d) => {
    const counts = sample.slice(0, 10).map((l) => l.split(d).length);
    return counts.length > 2 && counts.every((c) => c === counts[0]) && counts[0] > 1;
  });
  return sep ? 'table' : 'text';
}

export function prepareTextLog(buf: Buffer, fileName: string): TextLogPayload {
  const setting = vscode.workspace.getConfiguration().get<string>('uPrev.text.encoding', 'auto');
  const maxBytes = vscode.workspace.getConfiguration().get<number>('uPrev.text.maxBytes', 52428800);
  const ext = (fileName.split('.').pop() || 'txt').toLowerCase();
  let body = buf;
  let truncated = false;
  if (buf.length > maxBytes) { body = buf.subarray(0, maxBytes); truncated = true; }

  const decoded = decodeBytes(body, setting);
  const all = decoded.text.split(/\r?\n/);
  if (all.length > 1 && all[all.length - 1] === '') all.pop();
  const chunks: string[][] = [];
  for (let i = 0; i < all.length; i += CHUNK_LINES) chunks.push(all.slice(i, i + CHUNK_LINES));

  return {
    meta: {
      kind: 'textlog', ext, encoding: decoded.encoding,
      totalBytes: buf.length, totalLines: all.length,
      isLog: ext === 'log', sniff: sniffShape(all), truncated,
    },
    chunks,
  };
}
