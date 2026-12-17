/** FR-2.4：幻灯片列表、键盘 ←→ 导航、缩放、缩略图（list 模式） */
import { init } from 'pptx-preview';
import { U, resetRoot, zoomTools, injectStyle } from '../shared/renderUtils';

interface BinaryPayload { kind: 'binary'; renderer: string; buffer: ArrayBuffer }

type Previewer = ReturnType<typeof init>;

let buffer: ArrayBuffer | undefined;
let previewer: Previewer | undefined;
let index = 0;
let scale = 1;
let mode: 'slide' | 'list' = 'slide';
let hostEl: HTMLElement;

function tools(): void {
  const count = previewer?.slideCount || 0;
  U.toolbar([
    { id: 'prev', label: '← 上一页', onAction: () => go(index - 1) },
    { id: 'next', label: '下一页 →', onAction: () => go(index + 1) },
    {
      id: 'slides', label: '幻灯片', kind: 'select',
      options: Array.from({ length: count }, (_, i) => ({ value: String(i), label: `第 ${i + 1} / ${count} 页` })),
      value: String(index), onAction: (v) => go(Number(v)),
    },
    { id: 'mode', label: '缩略图', kind: 'toggle', value: mode === 'list' ? 'on' : 'off', onAction: (v) => { mode = v === 'on' ? 'list' : 'slide'; void mount(); } },
    ...zoomTools(() => scale, (v) => { scale = v; applyZoom(); }),
  ]);
}

function applyZoom(): void {
  if (hostEl) hostEl.style.zoom = String(scale);
  U.setStatus(`${mode === 'list' ? '缩略图' : '单页'} · 第 ${index + 1}/${previewer?.slideCount || 0} 页 · 缩放 ${Math.round(scale * 100)}%`);
}

function go(i: number): void {
  if (!previewer || mode === 'list') return;
  const c = previewer.slideCount;
  index = Math.max(0, Math.min(c - 1, i));
  previewer.renderSingleSlide(index);
  tools();
  applyZoom();
}

async function mount(): Promise<void> {
  if (!buffer) return;
  const r = resetRoot('uprev-pptx');
  r.style.cssText = 'overflow:auto;padding:12px;';
  injectStyle(`.uprev-pptx-host{transform-origin:top center;margin:0 auto}
  .uprev-pptx-host .pptx-preview-wrapper,.uprev-pptx-host .pptx-slide{background:#fff;color:#000;margin:0 auto 10px;box-shadow:0 1px 6px rgba(0,0,0,.25)}`);
  hostEl = document.createElement('div');
  hostEl.id = 'uprev-pptx-host';
  hostEl.className = 'uprev-pptx-host';
  r.appendChild(hostEl);
  previewer?.destroy?.();
  previewer = init(hostEl, { mode, width: 960, height: 540 });
  try {
    await previewer.preview(buffer);
    tools();
    applyZoom();
    if (previewer.slideCount > 0 && mode === 'slide') previewer.renderSingleSlide(Math.min(index, previewer.slideCount - 1));
    U.setStatus(`${previewer.slideCount} 页 · ${mode === 'list' ? '缩略图列表' : '单页'} · 只读降级（不含动画/SmartArt 像素级还原）`);
  } catch (e) {
    U.showError(`pptx 渲染失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') { e.preventDefault(); go(index - 1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); go(index + 1); }
});

U.define({
  data: (payload) => {
    buffer = (payload as BinaryPayload).buffer;
    index = 0; scale = 1; mode = 'slide';
    void mount();
  },
  command: (cmd) => { if (cmd === 'next') go(index + 1); else if (cmd === 'prev') go(index - 1); },
});
