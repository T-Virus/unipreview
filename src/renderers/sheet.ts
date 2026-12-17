/** FR-2.2 / FR-2.3：多 Sheet 标签、虚拟滚动、公式栏、冻结表头、分隔符/编码识别 */
import { U, resetRoot, baseName, colName, VirtualGrid } from '../shared/renderUtils';

interface Sheet { name: string; rows: string[][]; allRows?: string[][]; colCount: number; rowCount: number; truncated: boolean; formulas?: Record<string, string> }
interface Workbook { kind: 'sheet'; sheets: Sheet[]; source: 'workbook' | 'delimited'; delimiter?: string; encoding?: string; totalRows: number; maxRows: number; truncated: boolean }

let data: Workbook | undefined;
let active = 0;
let grid: VirtualGrid | undefined;
let formulaBar: HTMLElement;

function tools(): void {
  const items = [
    {
      id: 'sheet', label: 'Sheet', kind: 'select' as const,
      options: (data?.sheets || []).map((s, i) => ({ value: String(i), label: s.name })),
      value: String(active),
      onAction: (v: string) => { active = Number(v); render(); },
    },
    { id: 'top', label: '回到顶部', onAction: () => grid?.scrollToTop() },
    { id: 'csv', label: '导出 CSV', onAction: () => exportCsv() },
  ];
  U.toolbar(items);
}

function exportCsv(): void {
  const s = data?.sheets[active];
  if (!s) return;
  const q = (v: string) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  // 导出必须用全量行：s.rows 是渲染截断后的子集，直接导出会悄悄丢数据
  const source = s.allRows || s.rows;
  const text = source.map((r) => r.map(q).join(',')).join('\n');
  U.exportFile('csv', text, `${baseName()}${s.name ? '-' + s.name : ''}.csv`);
}

function render(): void {
  const s = data?.sheets[active];
  if (!s) return;
  const r = resetRoot('uprev-sheet');
  r.style.overflow = 'hidden';
  r.style.display = 'flex';
  r.style.flexDirection = 'column';
  formulaBar = document.createElement('div');
  formulaBar.style.cssText = 'flex:0 0 auto;padding:3px 8px;border-bottom:1px solid var(--uprev-border);font-family:monospace;font-size:0.9em;color:var(--uprev-muted);display:flex;gap:8px;';
  r.appendChild(formulaBar);
  const box = document.createElement('div');
  box.style.cssText = 'flex:1 1 auto;min-height:0;';
  r.appendChild(box);

  grid = new VirtualGrid(box, (row, col, value) => {
    const addr = `${colName(col)}${row + 1}`;
    const formula = s.formulas?.[addr];
    formulaBar.textContent = `${addr}  ${formula ? 'ƒx ' + formula : value}`;
  });
  grid.set(s.rows, Math.max(s.colCount, 1));
  formulaBar.textContent = `就绪`;

  const info = [
    `${s.rowCount} 行 × ${s.colCount} 列`,
    data?.source === 'delimited' ? `分隔符 ${data.delimiter === '\t' ? 'TAB' : data.delimiter}` : `${data?.sheets.length} 个 Sheet`,
    data?.encoding ? `编码 ${data.encoding.toUpperCase()}` : '',
    s.truncated ? `已截断（上限 ${data?.maxRows} 行）` : '',
  ].filter(Boolean).join(' · ');
  U.setStatus(info);
  tools();
  if (s.truncated) U.notice(`表格超过 ${data?.maxRows} 行，已截断显示；可在设置中调整 uPrev.sheet.maxRows`, 'warn');
}

U.define({
  data: (payload) => {
    data = payload as Workbook;
    active = 0;
    render();
  },
  theme: () => { /* CSS 变量自动联动 */ },
  command: (cmd) => { if (cmd === 'export') exportCsv(); },
});
