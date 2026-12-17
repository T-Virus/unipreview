/**
 * EPS 矢量预览（补齐组）：SVG 展示、缩放、图层切换、导出 SVG/PNG、
 * %%BeginPreview 位图降级、只读降级提示（文档 §8）。
 */
import { U, resetRoot, baseName, zoomTools, exportSvg, svgToPng, injectStyle } from '../shared/renderUtils';

interface EpsPreview { data: string; width: number; height: number; depth: number }
interface EpsData {
  kind: 'eps'; svg: string; bbox: [number, number, number, number];
  commands: number; unsupported: string[]; warnings: string[]; preview?: EpsPreview;
}

let data: EpsData | undefined;
let scale = 1;
let usePreview = false;
let svgText = '';

function tools(): void {
  const items = [
    ...zoomTools(() => scale, (v) => { scale = v; render(); }),
  ];
  if (data?.preview) {
    items.push({
      id: 'layer', label: usePreview ? '矢量' : '位图预览', kind: 'toggle' as const,
      value: usePreview ? 'on' : 'off', onAction: (v: string) => { usePreview = v === 'on'; render(); },
    });
  }
  items.push({ id: 'svg', label: '导出 SVG', onAction: () => exportSvg(svgText, baseName()) });
  items.push({ id: 'png', label: '导出 PNG', onAction: () => svgToPng(svgText, baseName()) });
  U.toolbar(items);
}

function render(): void {
  if (!data) return;
  svgText = data.svg;
  const r = resetRoot('uprev-eps');
  r.style.cssText = 'overflow:auto;padding:12px;';
  injectStyle('.uprev-eps svg,.uprev-eps img{background:#fff;border:1px solid var(--uprev-border);box-shadow:0 1px 6px rgba(0,0,0,.2)}');

  const box = document.createElement('div');
  box.style.cssText = 'display:inline-block;';
  if (usePreview && data.preview) {
    const img = document.createElement('img');
    img.src = `data:image/bmp;base64,${data.preview.data}`;
    img.alt = 'EPS 内嵌位图预览';
    img.style.cssText = `display:block;width:${data.preview.width * scale}px;image-rendering:pixelated;`;
    box.appendChild(img);
  } else {
    box.innerHTML = data.svg;
    const svg = box.querySelector('svg');
    if (svg) {
      svg.setAttribute('width', String(Number(svg.getAttribute('width')) * scale));
      svg.setAttribute('height', String(Number(svg.getAttribute('height')) * scale));
    }
  }
  r.appendChild(box);
  tools();

  const [x, y, w, h] = data.bbox;
  U.setStatus(`EPS · ${Math.round(w)}×${Math.round(h)} pt @(${Math.round(x)},${Math.round(y)}) · ${data.commands} 条绘图指令 · 缩放 ${Math.round(scale * 100)}%${usePreview ? ' · 内嵌位图预览' : ''}`);
  if (data.warnings.length) {
    U.notice(data.warnings.slice(0, 2).join(' ｜ '), data.commands === 0 ? 'warn' : 'info');
  }
}

U.define({
  data: (payload) => { data = payload as EpsData; scale = 1; usePreview = !!data.preview && data.commands === 0; render(); },
  command: (cmd) => { if (cmd === 'export') exportSvg(svgText, baseName()); },
  theme: () => { /* 矢量内容自带颜色，不随主题反色 */ },
});
