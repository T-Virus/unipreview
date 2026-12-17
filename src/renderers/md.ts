/**
 * FR-3.1：Markdown 增强 — Mermaid / KaTeX / TOC / 滚动同步 / 导出 HTML·PDF / 相对路径图片
 * 安全：marked -> DOMPurify.sanitize；远程图默认关（NFR 离线 / 零网络请求）。
 */
import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import katex from 'katex';
import { U, resetRoot, baseName, injectStyle } from '../shared/renderUtils';

interface TextPayload { kind: string; renderer: string; text: string; ext: string }

let raw = '';
let renderedHtml = '';
let tocOpen = true;
let lastHtml = '';
const mathStore: Array<{ tex: string; display: boolean }> = [];

const marked = new Marked({ gfm: true, breaks: false });
// marked 12 的 renderer 为位置参数签名：code(code, infostring, escaped)、image(href, title, text)
marked.use({
  renderer: {
    image(href: string, title: string | null, text: string) {
      const src = href || '';
      const titleAttr = title ? ` title="${U.escapeHtml(title)}"` : '';
      if (/^https?:/i.test(src)) {
        const allow = U.config['uPrev.md.remoteImages'] === true;
        return allow
          ? `<img src="${U.escapeHtml(src)}" alt="${U.escapeHtml(text)}"${titleAttr}>`
          : `<span class="uprev-blocked">[已阻断远程图片 ${U.escapeHtml(src)}]</span>`;
      }
      return `<img src="${U.escapeHtml(U.resolveLocal(src))}" alt="${U.escapeHtml(text)}"${titleAttr}>`;
    },
    code(code: string, infostring: string | undefined) {
      const lang = (infostring || '').split(/\s/)[0];
      if (lang === 'mermaid' && U.config['uPrev.md.mermaid'] !== false) {
        return `<div class="uprev-mermaid" data-code="${U.escapeHtml(code)}">Mermaid 加载中…</div>`;
      }
      const hl = window.UniPreviewHighlight;
      const body = hl && lang ? hl.highlight(code, lang) : U.escapeHtml(code);
      return `<pre><code class="hljs language-${U.escapeHtml(lang)}">${body}</code></pre>`;
    },
  },
} as never);

/** 数学公式先占位，marked 之后再替换成 KaTeX HTML，避免被转义 */
function protectMath(src: string): string {
  mathStore.length = 0;
  let out = src.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex: string) => {
    mathStore.push({ tex, display: true });
    return `\n\nUPREVMATHBLOCK${mathStore.length - 1}END\n\n`;
  });
  out = out.replace(/(^|[^$])\$([^$\n]+?)\$/g, (_m, pre: string, tex: string) => {
    mathStore.push({ tex, display: false });
    return `${pre}UPREVMATHBLOCK${mathStore.length - 1}END`;
  });
  return out;
}

function restoreMath(html: string): string {
  return html.replace(/UPREVMATHBLOCK(\d+)END/g, (_m, i: string) => {
    const m = mathStore[Number(i)];
    if (!m) return '';
    try { return katex.renderToString(m.tex, { throwOnError: false, displayMode: m.display }); }
    catch { return U.escapeHtml(m.tex); }
  });
}

function buildHtml(): string {
  const body = marked.parse(protectMath(raw)) as string;
  return DOMPurify.sanitize(restoreMath(body), {
    ADD_ATTR: ['target', 'data-code'],
    ADD_TAGS: ['svg', 'path', 'g', 'span'],
  });
}

function tools(): void {
  U.toolbar([
    { id: 'toc', label: 'TOC', title: '目录大纲', onAction: () => { tocOpen = !tocOpen; const t = document.getElementById('uprev-toc'); if (t) t.style.display = tocOpen ? '' : 'none'; } },
    { id: 'html', label: '导出 HTML', onAction: () => U.exportFile('html', exportStandalone(), `${baseName()}.html`) },
    { id: 'pdf', label: '打印 / PDF', onAction: () => { U.notice('已调用打印，请在系统打印对话框中选择「另存为 PDF」'); window.print(); } },
  ]);
}

function exportStandalone(): string {
  // 必须基于当前 renderedHtml 现算现用：若用 lastHtml 做缓存并在函数内短路，
  // 切换到第二份文档时导出仍是第一份的旧内容。render() 里统一刷新 lastHtml。
  const hlCss = window.UniPreviewHighlight?.themeCss() || '';
  lastHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${U.css('katex.css')}"><style>body{font-family:sans-serif;max-width:900px;margin:24px auto;padding:0 16px;color:#24292e}img{max-width:100%}pre{background:#f6f8fa;padding:10px;overflow:auto;border-radius:4px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}${hlCss}</style></head><body>${renderedHtml}</body></html>`;
  return lastHtml;
}

function buildToc(r: HTMLElement): void {
  const toc = document.createElement('aside');
  toc.id = 'uprev-toc';
  const content = document.getElementById('uprev-md-content');
  if (!content) return;
  const heads = Array.from(content.querySelectorAll('h1,h2,h3,h4,h5,h6')) as HTMLElement[];
  heads.forEach((h, i) => {
    h.id = `uprev-h-${i}`;
    const a = document.createElement('div');
    a.className = 'uprev-toc-item';
    a.dataset.target = h.id;
    a.style.paddingLeft = `${(Number(h.tagName[1]) - 1) * 10}px`;
    a.textContent = (h.textContent || '').slice(0, 70);
    a.addEventListener('click', () => h.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    toc.appendChild(a);
  });
  r.insertBefore(toc, r.firstChild);
  // 滚动同步：高亮当前可见标题
  const scroller = document.getElementById('uprev-md-content');
  scroller?.addEventListener('scroll', U.debounce(() => {
    const top = scroller.getBoundingClientRect().top;
    let active = heads[0];
    for (const h of heads) if (h.getBoundingClientRect().top - top < 40) active = h;
    toc.querySelectorAll('.uprev-toc-item').forEach((n) => n.classList.toggle('active', (n as HTMLElement).dataset.target === active?.id));
  }, 80) as () => void);
}

async function renderMermaidBlocks(): Promise<void> {
  const blocks = Array.from(document.querySelectorAll<HTMLElement>('.uprev-mermaid'));
  if (!blocks.length) return;
  try {
    await U.loadChunk('mmd');
    for (const b of blocks) {
      try { await window.UniPreviewMmd?.renderInto(b, b.dataset.code || ''); }
      catch (e) { b.textContent = `Mermaid 渲染失败：${e instanceof Error ? e.message : String(e)}`; }
    }
  } catch (e) { U.notice(`Mermaid chunk 加载失败：${String(e)}`, 'warn'); }
}

async function render(): Promise<void> {
  // 代码块高亮依赖共享 chunk；失败时降级为纯转义文本，不影响正文渲染
  if (!window.UniPreviewHighlight) {
    try { await U.loadChunk('highlight'); } catch { /* 降级：无高亮 */ }
  }
  const r = resetRoot('uprev-md');
  r.style.cssText = 'display:flex;overflow:hidden;';
  injectStyle(`.uprev-md #uprev-toc{flex:0 0 210px;overflow:auto;border-right:1px solid var(--uprev-border);background:var(--uprev-panel);padding:6px}
  .uprev-toc-item{cursor:pointer;padding:2px 4px;font-size:0.88em;color:var(--uprev-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .uprev-toc-item:hover,.uprev-toc-item.active{color:var(--uprev-accent);background:var(--uprev-hover)}
  .uprev-md-content{flex:1 1 auto;overflow:auto;padding:16px 26px;line-height:1.65}
  .uprev-md-content img{max-width:100%}.uprev-md-content pre{background:var(--uprev-panel);padding:10px;overflow:auto;border:1px solid var(--uprev-border);border-radius:4px}
  .uprev-md-content code{font-family:var(--vscode-editor-font-family,monospace)}
  .uprev-md-content blockquote{border-left:3px solid var(--uprev-border);margin:8px 0;padding:2px 12px;color:var(--uprev-muted)}
  .uprev-md-content table{border-collapse:collapse}.uprev-md-content td,.uprev-md-content th{border:1px solid var(--uprev-border);padding:4px 8px}
  .uprev-blocked{color:#d7ba7d;font-size:.9em;border:1px dashed var(--uprev-border);padding:0 4px}
  .uprev-mermaid{border:1px dashed var(--uprev-border);padding:10px;margin:10px 0;text-align:center}`);

  renderedHtml = buildHtml();
  lastHtml = exportStandalone();
  const content = document.createElement('article');
  content.id = 'uprev-md-content';
  content.className = 'uprev-md-content';
  content.innerHTML = renderedHtml;
  r.appendChild(content);
  buildToc(r);
  tools();
  await renderMermaidBlocks();
  U.setStatus(`Markdown · ${content.querySelectorAll('h1,h2,h3,h4,h5,h6').length} 标题 · ${content.querySelectorAll('img').length} 图片 · 远程图默认阻断`);
}

U.define({
  data: (payload) => { raw = (payload as TextPayload).text; void render(); },
  theme: () => { /* CSS 变量联动；mermaid 图由下次刷新按主题重渲染 */ },
  config: () => { if (raw) void render(); },
  command: (cmd) => { if (cmd === 'export') U.exportFile('html', exportStandalone(), `${baseName()}.html`); },
});
