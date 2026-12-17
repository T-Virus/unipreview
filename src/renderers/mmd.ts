/**
 * FR-2.5：Mermaid 实时预览、导出 SVG/PNG、主题跟随。
 * 同时作为可复用 chunk：md 增强视图通过 UniPreview.loadChunk('mmd') 加载后
 * 调用 window.UniPreviewMmd.renderInto()，避免 mermaid 被打进 md chunk。
 */
import mermaid from 'mermaid';
import { U, resetRoot, baseName, zoomTools, exportSvg, svgToPng } from '../shared/renderUtils';

declare global {
  interface Window { UniPreviewMmd?: { renderInto: (el: HTMLElement, code: string) => Promise<string>; theme: () => string } }
}

interface TextPayload { kind: string; renderer: string; text: string; ext: string }

let code = '';
let scale = 1;
let svgText = '';
let target: HTMLElement;

function mermaidTheme(): string {
  const t = U.theme;
  if (t === 'vscode-high-contrast' || t === 'vscode-dark') return 'dark';
  if (t === 'vscode-high-contrast-light') return 'base';
  return 'default';
}

function initialize(): void {
  mermaid.initialize({
    startOnLoad: false,
    theme: mermaidTheme() as 'dark' | 'default' | 'base',
    securityLevel: 'strict',
    fontFamily: 'sans-serif',
    flowchart: { useMaxWidth: true },
  });
}

async function renderInto(el: HTMLElement, src: string): Promise<string> {
  initialize();
  const id = `uprev-mmd-${Math.random().toString(36).slice(2)}`;
  const { svg, bindFunctions } = await mermaid.render(id, src);
  el.innerHTML = svg;
  bindFunctions?.(el);
  const s = el.querySelector('svg');
  if (s) { s.removeAttribute('style'); s.setAttribute('width', '100%'); s.setAttribute('height', '100%'); }
  return svg;
}

window.UniPreviewMmd = { renderInto, theme: mermaidTheme };

// 仅在自身作为主 renderer 时注册 data handler；被 loadChunk 复用时不得覆盖 md 的 handler
if (U.boot.type === 'mmd') {
  function tools(): void {
    U.toolbar([
      ...zoomTools(() => scale, (v) => { scale = v; if (target) target.style.zoom = String(scale); }),
      { id: 'svg', label: '导出 SVG', onAction: () => exportSvg(svgText, baseName()) },
      { id: 'png', label: '导出 PNG', onAction: () => svgToPng(svgText, baseName()) },
    ]);
  }

  async function render(): Promise<void> {
    const r = resetRoot('uprev-mmd');
    r.style.cssText = 'overflow:auto;padding:12px;display:flex;align-items:center;justify-content:center;';
    target = document.createElement('div');
    target.style.cssText = 'max-width:100%;max-height:100%;';
    r.appendChild(target);
    try {
      svgText = await renderInto(target, code);
      tools();
      if (target) target.style.zoom = String(scale);
      U.setStatus(`Mermaid · ${mermaidTheme()} 主题 · 导出 SVG/PNG 可用`);
    } catch (e) {
      U.showError(`Mermaid 语法错误：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  U.define({
    data: (payload) => { code = (payload as TextPayload).text; void render(); },
    theme: () => { if (code) void render(); },
    command: (cmd) => { if (cmd === 'export') exportSvg(svgText, baseName()); },
  });
}
