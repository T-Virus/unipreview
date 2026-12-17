/**
 * 扩展名 -> 策略映射（需求文档 §2 格式矩阵的唯一实现依据）
 *
 * 核心原则：
 *   内置已有 -> 增强优先，不抢默认（priority: option 或命令式）
 *   内置没有 -> 从零支持，直接接管（priority: default）
 */
import type { FormatEntry, RendererType, Strategy } from './shared/protocol';

const E = (
  viewType: string,
  renderer: RendererType,
  strategy: Strategy,
  provider: FormatEntry['provider'],
  label: string,
  extra: Partial<Pick<FormatEntry, 'binary' | 'css' | 'assets'>> = {},
): FormatEntry => ({ viewType, renderer, strategy, provider, label, ...extra });

/** 补齐组：打开即进预览，不弹「Reopen With」 */
const FILL = {
  docx: E('uPrev.docx', 'docx', 'default', 'binary', 'Word 文档', { binary: true }),
  sheet: E('uPrev.sheet', 'sheet', 'default', 'binary', '表格', { binary: true }),
  pptx: E('uPrev.pptx', 'pptx', 'default', 'binary', '演示文稿', { binary: true }),
  mmd: E('uPrev.mmd', 'mmd', 'default', 'text', 'Mermaid 图'),
  drawio: E('uPrev.drawio', 'drawio', 'default', 'binary', 'Draw.io 图', { binary: true }),
  eps: E('uPrev.eps', 'eps', 'default', 'binary', 'EPS 矢量图', { binary: true }),
  icon: E('uPrev.icon', 'icon', 'default', 'binary', '图标资源', { binary: true }),
};

/** 增强组：默认仍走内置，用户主动切到本插件 */
const ENHANCE = {
  md: E('uPrev.md', 'md', 'option', 'text', 'Markdown 增强', { css: ['katex.css'] }),
  html: E('uPrev.html', 'html', 'option', 'html', 'HTML 沙箱预览'),
  svg: E('uPrev.svg', 'svg', 'option', 'text', 'SVG 增强'),
  json: E('uPrev.json', 'json', 'option', 'text', 'JSON / YAML 树'),
  pdf: E('uPrev.pdf', 'pdf', 'option', 'binary', 'PDF 兜底', {
    binary: true,
    assets: ['pdf.worker.js'],
  }),
};

/** 命令式：不注册 customEditor，不抢默认 */
const COMMAND: Record<string, FormatEntry> = {
  image: E('uPrev.inspectImage', 'image', 'command', 'panel', '图片检查器', { binary: true }),
  textlog: E('uPrev.openTextPreview', 'textlog', 'command', 'panel', '文本 / 日志增强视图'),
};

/** 扩展名（小写、含点） -> FormatEntry */
const BY_EXT = new Map<string, FormatEntry>([
  // 补齐组
  ['.docx', FILL.docx],
  ['.xlsx', FILL.sheet],
  ['.xlsm', FILL.sheet],
  ['.csv', FILL.sheet],
  ['.tsv', FILL.sheet],
  ['.pptx', FILL.pptx],
  ['.mermaid', FILL.mmd],
  ['.mmd', FILL.mmd],
  ['.drawio', FILL.drawio],
  ['.dio', FILL.drawio],
  ['.eps', FILL.eps],
  ['.epsf', FILL.eps],
  ['.epsi', FILL.eps],
  ['.icon', FILL.icon],
  // 增强组
  ['.md', ENHANCE.md],
  ['.markdown', ENHANCE.md],
  ['.html', ENHANCE.html],
  ['.htm', ENHANCE.html],
  ['.svg', ENHANCE.svg],
  ['.json', ENHANCE.json],
  ['.jsonc', ENHANCE.json],
  ['.jsonl', ENHANCE.json],
  ['.yaml', ENHANCE.json],
  ['.yml', ENHANCE.json],
  ['.pdf', ENHANCE.pdf],
  // 图片（命令式，仅做右键增强，不注册 customEditor）
  ...['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico'].map((x) => [x, COMMAND.image] as const),
  // 文本 / 日志（命令式）
  ['.txt', COMMAND.textlog],
  ['.log', COMMAND.textlog],
]);

/** viewType -> FormatEntry */
const BY_VIEWTYPE = new Map<string, FormatEntry>();
for (const entry of new Set(BY_EXT.values())) {
  BY_VIEWTYPE.set(entry.viewType, entry);
}
for (const entry of Object.values(COMMAND)) {
  BY_VIEWTYPE.set(entry.viewType, entry);
}

export function getFormat(uri: { path: string }): FormatEntry | undefined {
  const path = uri.path.toLowerCase();
  const dot = path.lastIndexOf('.');
  if (dot < 0) return undefined;
  return BY_EXT.get(path.slice(dot));
}

export function getByViewType(viewType: string): FormatEntry | undefined {
  return BY_VIEWTYPE.get(viewType);
}

export function getRenderer(viewType: string): RendererType | undefined {
  return BY_VIEWTYPE.get(viewType)?.renderer;
}

/** Ctrl+Shift+V / 状态栏是否可用的判断依据 */
export function isSupported(uri: { path: string }): boolean {
  return !!getFormat(uri);
}

/** 「Reopen With…」可选的目标（option 组 + 补齐组） */
export function reopenCandidates(uri: { path: string }): FormatEntry | undefined {
  const f = getFormat(uri);
  if (!f) return undefined;
  return f.strategy === 'command' ? undefined : f;
}

export const FORMAT_ENTRIES = { FILL, ENHANCE, COMMAND };

/** 全部注册的 customEditor viewType（用于激活时批量注册） */
export function customEditorViewTypes(): string[] {
  return [...new Set([...Object.values(FILL), ...Object.values(ENHANCE)].map((e) => e.viewType))];
}
