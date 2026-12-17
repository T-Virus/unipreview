/** FR-3.3：SVG 源码 / 预览切换、缩放、转 PNG（资源走 asWebviewUri） */
import { U, resetRoot, baseName, zoomTools, svgToPng } from '../shared/renderUtils';

interface TextPayload { kind: string; renderer: string; text: string; ext: string }

let text = '';
let showSource = false;
let scale = 1;
let useDataUri = false;

function src(): string {
  // 需求文档指定 img(asWebviewUri)；源码未保存时可切到 data: 即时预览
  return useDataUri
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`
    : U.boot.resourceUri;
}

function tools(): void {
  U.toolbar([
    { id: 'mode', label: showSource ? '预览' : '源码', onAction: () => { showSource = !showSource; render(); } },
    { id: 'origin', label: '即时预览', kind: 'toggle', value: useDataUri ? 'on' : 'off', onAction: (v) => { useDataUri = v === 'on'; render(); } },
    ...zoomTools(() => scale, (v) => { scale = v; render(); }),
    { id: 'png', label: '转 PNG', onAction: () => {
      const cleaned = text.replace(/<\?xml[^>]*\?>/g, '').replace(/<!DOCTYPE[^>]*>/g, '');
      svgToPng(cleaned, baseName());
    } },
    { id: 'svg', label: '导出 SVG', onAction: () => U.exportFile('svg', text, `${baseName()}.svg`) },
  ]);
}

function render(): void {
  const r = resetRoot('uprev-svg');
  r.style.cssText = 'overflow:auto;padding:12px;';
  if (showSource) {
    const pre = document.createElement('pre');
    pre.className = 'uprev-code uprev-pad';
    const hl = window.UniPreviewHighlight;
    pre.innerHTML = hl ? `<code class="hljs">${hl.highlight(text, 'xml')}</code>` : U.escapeHtml(text);
    r.appendChild(pre);
  } else {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:inline-block;background:repeating-conic-gradient(#bbb 0% 25%, #fff 0% 50%) 50% / 16px 16px;border:1px solid var(--uprev-border);';
    const img = document.createElement('img');
    img.alt = U.boot.fileName;
    img.src = src();
    img.style.cssText = `display:block;transform-origin:top left;zoom:${scale};`;
    img.onerror = () => U.showError('SVG 加载失败，可勾选「即时预览」使用文档源码渲染');
    wrap.appendChild(img);
    r.appendChild(wrap);
  }
  tools();

  // 尺寸信息
  const m = /<svg[^>]*\bwidth="([\d.]+)(px)?"[^>]*\bheight="([\d.]+)(px)?"/.exec(text)
    || /<svg[^>]*\bviewBox="[^"]*\s+([\d.]+)\s+([\d.]+)"/.exec(text);
  U.setStatus(`${showSource ? '源码' : '预览'} · ${m ? `${m[1]} × ${m[3] || m[2]}` : '尺寸自动'} · 缩放 ${Math.round(scale * 100)}% · ${(text.length / 1024).toFixed(1)} KB`);
}

U.define({
  data: async (payload) => {
    text = (payload as TextPayload).text;
    if (!window.UniPreviewHighlight) { try { await U.loadChunk('highlight'); } catch { /* 降级 */ } }
    render();
  },
  command: (cmd) => { if (cmd === 'export') U.exportFile('svg', text, `${baseName()}.svg`); },
});
