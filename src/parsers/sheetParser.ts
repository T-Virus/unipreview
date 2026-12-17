/**
 * 表格解析（FR-2.2 / FR-2.3）：xlsx/xlsm 走 SheetJS，csv/tsv 走分隔符自动识别 + 编码嗅探。
 * 二进制解析全部在扩展宿主侧完成，webview 只收结构化行数据 -> 虚拟表格渲染。
 */
import * as vscode from 'vscode';
import * as XLSX from 'xlsx';
import { decodeBytes } from './encoding';

export interface SheetData {
  name: string;
  rows: string[][];
  colCount: number;
  rowCount: number;
  truncated: boolean;
  /** 全量规范化行：仅用于导出，渲染仍用截断的 rows，避免 webview 渲染爆炸 */
  allRows?: string[][];
  /** 公式栏用的首行公式（仅 xlsx） */
  formulas?: Record<string, string>;
}

export interface WorkbookData {
  kind: 'sheet';
  sheets: SheetData[];
  source: 'workbook' | 'delimited';
  delimiter?: string;
  encoding?: string;
  totalRows: number;
  maxRows: number;
  truncated: boolean;
}

const maxRows = () => vscode.workspace.getConfiguration().get<number>('uPrev.sheet.maxRows', 5000);
const encodingSetting = () => vscode.workspace.getConfiguration().get<string>('uPrev.text.encoding', 'auto');

/** CSV 行解析（支持引号包裹、转义引号、字段内换行） */
function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/\r\n?/g, '\n');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') {
      quoted = true;
    } else if (c === delimiter) {
      row.push(field); field = '';
    } else if (c === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 20).join('\n');
  const candidates = ['\t', ',', ';', '|'];
  let best = ',';
  let bestScore = -1;
  for (const d of candidates) {
    const lines = sample.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (!lines.length) continue;
    const counts = lines.map((l) => {
      let n = 0, quoted = false;
      for (const c of l) { if (c === '"') quoted = !quoted; else if (c === d && !quoted) n++; }
      return n;
    });
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    const variance = counts.reduce((a, b) => a + (b - avg) ** 2, 0) / counts.length;
    // 列数多且各行一致者优先
    const score = avg - variance * 2;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

function normalize(rows: string[][], limit: number): SheetData {
  const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const normalizeRow = (r: string[]) => {
    const out = r.slice(0, colCount).map((c) => String(c ?? ''));
    while (out.length < colCount) out.push('');
    return out;
  };
  const sliced = rows.slice(0, limit);
  const norm = sliced.map(normalizeRow);
  const truncated = rows.length > limit;
  // 仅在被截断时附带全量行供导出；未截断时 allRows 省略以省传输
  const allRows = truncated ? rows.map(normalizeRow) : undefined;
  return {
    name: '',
    rows: norm,
    colCount,
    rowCount: rows.length,
    truncated,
    allRows,
  };
}

export function parseWorkbook(buf: Buffer, fileName: string): WorkbookData {
  const limit = maxRows();
  const ext = fileName.toLowerCase().split('.').pop() || '';
  if (ext === 'csv' || ext === 'tsv') {
    const decoded = decodeBytes(buf, encodingSetting());
    const delimiter = ext === 'tsv' ? '\t' : detectDelimiter(decoded.text);
    const rows = parseDelimited(decoded.text, delimiter);
    const sheet = normalize(rows, limit);
    sheet.name = fileName;
    return {
      kind: 'sheet', sheets: [sheet], source: 'delimited', delimiter,
      encoding: decoded.encoding, totalRows: rows.length, maxRows: limit,
      truncated: sheet.truncated,
    };
  }

  const wb = XLSX.read(buf, { type: 'buffer', cellFormula: true, cellStyles: false, cellHTML: false });
  const sheets: SheetData[] = wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const all = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, defval: '', raw: false, blankrows: false });
    const s = normalize(all as string[][], limit);
    s.name = name;
    // 公式栏：收集首 200 个含公式的单元格地址
    const formulas: Record<string, string> = {};
    for (const key of Object.keys(ws)) {
      if (key[0] === '!') continue;
      const cell = ws[key] as XLSX.CellObject;
      if (cell?.f) {
        formulas[key] = `=${cell.f}`;
        if (Object.keys(formulas).length >= 200) break;
      }
    }
    s.formulas = formulas;
    return s;
  });
  const totalRows = sheets.reduce((a, s) => a + (s.truncated ? maxRows() + 1 : s.rowCount), 0);
  return {
    kind: 'sheet', sheets, source: 'workbook', totalRows, maxRows: limit,
    truncated: sheets.some((s) => s.truncated),
  };
}
