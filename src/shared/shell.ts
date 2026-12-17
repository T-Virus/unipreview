/**
 * UniPreview Webview 统一 shell。
 *
 * 由 media/js/shell.js 先行加载，暴露全局 UniPreview API：
 *   - 消息收发、主题/配置联动、相对资源解析、按 type 动态加载 chunk
 *   - 统一工具条与错误/提示面板
 * 各 renderer 仅调用 UniPreview.define() 注册自己的渲染函数，
 * 不直接处理 postMessage，也不直接注入 <script>（CSP nonce 由 shell 统一持有）。
 */
import type { BootInfo, ExtToWebMsg, WebToExtMsg } from './protocol';

export interface ToolbarItem {
  id: string;
  label: string;
  title?: string;
  /** 'button' | 'select' | 'toggle' */
  kind?: 'button' | 'select' | 'toggle';
  options?: { value: string; label: string }[];
  value?: string;
  onAction: (value: string) => void;
}

interface HandlerSet {
  data?: (payload: unknown, meta: Record<string, unknown>) => void | Promise<void>;
  append?: (payload: unknown, meta: Record<string, unknown>) => void;
  theme?: (theme: BootInfo['theme'], fontFamily: string, fontSize: number) => void;
  config?: (config: Record<string, unknown>) => void;
  command?: (command: string, args: unknown) => void;
}

declare global {
  interface Window {
    UniPreview: UniPreviewApi;
    __UPREV_BOOT__: BootInfo;
  }
}

export interface UniPreviewApi {
  readonly boot: BootInfo;
  readonly config: Record<string, unknown>;
  readonly theme: BootInfo['theme'];
  define(h: HandlerSet): void;
  onData(fn: HandlerSet['data']): void;
  post(msg: WebToExtMsg): void;
  loadChunk(name: string): Promise<void>;
  resolveLocal(rel: string): string;
  asset(rel: string): string;
  css(name: string): string;
  toolbar(items: ToolbarItem[]): void;
  setStatus(text: string): void;
  notice(text: string, level?: 'info' | 'warn' | 'error'): void;
  showError(message: string): void;
  clearError(): void;
  exportFile(format: string, data: string, suggestedName: string, encoding?: 'utf8' | 'base64'): void;
  escapeHtml(s: string): string;
  debounce<T extends (...args: never[]) => void>(fn: T, ms: number): T;
  el(tag: string, cls?: string, text?: string): HTMLElement;
}

const boot = window.__UPREV_BOOT__;
const handlers: HandlerSet = {};
let lastData: { payload: unknown; meta: Record<string, unknown> } | undefined;
/**
 * renderer 通过 define() 注册 handler 之前，扩展宿主可能已经下发 data/append。
 * 真实 webview 中 shell.js 先执行并发出 ready，宿主随即推送数据，而 renderer.js
 * 作为下一个 <script src> 可能尚未执行——尤其小文件（.log）读取极快时必现竞态。
 * 这里把所有依赖 handler 的消息按序缓存，define() 后统一重放，避免 append 丢失导致空白。
 */
let handlersReady = false;
const pendingMsgs: ExtToWebMsg[] = [];
const chunkPromises = new Map<string, Promise<void>>();
let configValue: Record<string, unknown> = { ...boot.config };
let themeValue: BootInfo['theme'] = boot.theme;

function qs<T extends HTMLElement>(sel: string): T | null {
  return document.querySelector(sel) as T | null;
}

function applyTheme(theme: BootInfo['theme'], fontFamily: string, fontSize: number) {
  themeValue = theme;
  document.body.className = `uprev ${theme}`;
  document.documentElement.style.setProperty('--uprev-font', fontFamily);
  document.documentElement.style.setProperty('--uprev-font-size', `${fontSize}px`);
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

function el(tag: string, cls?: string, text?: string): HTMLElement {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function showError(message: string) {
  const box = qs<HTMLElement>('#uprev-error');
  if (!box) return;
  box.innerHTML = `<strong>预览失败</strong><pre>${escapeHtml(message)}</pre>`;
  box.style.display = 'block';
}

function clearError() {
  const box = qs<HTMLElement>('#uprev-error');
  if (box) box.style.display = 'none';
}

function notice(text: string, level: 'info' | 'warn' | 'error' = 'info') {
  const box = qs<HTMLElement>('#uprev-notice');
  if (!box) return;
  box.textContent = text;
  box.className = `uprev-notice uprev-${level}`;
  box.style.display = 'block';
  window.setTimeout(() => { box.style.display = 'none'; }, 5000);
}

function setStatus(text: string) {
  const s = qs<HTMLElement>('#uprev-status');
  if (s) s.textContent = text;
}

function toolbar(items: ToolbarItem[]) {
  const bar = qs<HTMLElement>('#uprev-toolbar');
  if (!bar) return;
  bar.innerHTML = '';
  for (const item of items) {
    if (item.kind === 'select') {
      const sel = el('select', 'uprev-select') as HTMLSelectElement;
      sel.title = item.title || item.label;
      for (const o of item.options || []) {
        const opt = el('option', '', o.label) as HTMLOptionElement;
        opt.value = o.value;
        sel.appendChild(opt);
      }
      if (item.value !== undefined) sel.value = item.value;
      sel.addEventListener('change', () => item.onAction(sel.value));
      bar.appendChild(sel);
    } else if (item.kind === 'toggle') {
      const lab = el('label', 'uprev-toggle');
      const cb = el('input') as HTMLInputElement;
      cb.type = 'checkbox';
      cb.checked = item.value === 'on';
      cb.addEventListener('change', () => item.onAction(cb.checked ? 'on' : 'off'));
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(` ${item.label}`));
      bar.appendChild(lab);
    } else {
      const b = el('button', 'uprev-btn', item.label) as HTMLButtonElement;
      b.title = item.title || item.label;
      b.dataset.id = item.id;
      b.addEventListener('click', () => item.onAction(item.value || ''));
      bar.appendChild(b);
    }
  }
}

let vscodeApi: { postMessage(m: unknown): void } | undefined;
function post(msg: WebToExtMsg) {
  if (!vscodeApi) {
    // @ts-expect-error acquireVsCodeApi 由 VS Code webview 宿主注入
    vscodeApi = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : undefined;
  }
  // 仅走宿主消息通道，webview 内不发起任何网络请求
  vscodeApi?.postMessage(msg);
}

function loadChunk(name: string): Promise<void> {
  const cached = chunkPromises.get(name);
  if (cached) return cached;
  const p = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.nonce = boot.nonce;
    s.src = `${boot.chunkRoot}/${name}.js`;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`chunk 加载失败: ${name}`));
    document.head.appendChild(s);
  });
  chunkPromises.set(name, p);
  return p;
}

function resolveLocal(rel: string): string {
  if (/^(https?:|data:|blob:|vscode-webview:|vscode-resource:)/i.test(rel)) return rel;
  const clean = rel.replace(/^\.\//, '').replace(/^\//, '');
  return boot.resourceDirUri + clean.split('/').map(encodeURIComponent).join('/');
}

function debounce<T extends (...args: never[]) => void>(fn: T, ms: number): T {
  let t: number | undefined;
  return ((...args: never[]) => {
    if (t !== undefined) window.clearTimeout(t);
    t = window.setTimeout(() => fn(...args), ms);
  }) as T;
}

/** 依赖 renderer handler 的消息类型；未就绪时先缓存，就绪后按序重放 */
function needsHandler(msg: ExtToWebMsg): boolean {
  return msg.kind === 'data' || msg.kind === 'append' || msg.kind === 'theme'
    || msg.kind === 'config' || msg.kind === 'command' || msg.kind === 'refresh';
}

function dispatch(msg: ExtToWebMsg) {
  if (!handlersReady && needsHandler(msg)) {
    pendingMsgs.push(msg);
    return;
  }
  switch (msg.kind) {
    case 'init': {
      Object.assign(configValue, msg.boot.config);
      applyTheme(msg.boot.theme, msg.boot.fontFamily, msg.boot.fontSize);
      break;
    }
    case 'data': {
      lastData = { payload: msg.payload, meta: msg.meta || {} };
      clearError();
      void handlers.data?.(lastData.payload, lastData.meta);
      break;
    }
    case 'append': {
      handlers.append?.(msg.payload, msg.meta || {});
      break;
    }
    case 'theme':
      applyTheme(msg.theme, msg.fontFamily, msg.fontSize);
      handlers.theme?.(msg.theme, msg.fontFamily, msg.fontSize);
      break;
    case 'config':
      Object.assign(configValue, msg.config);
      handlers.config?.(configValue);
      break;
    case 'refresh':
      if (msg.payload !== undefined) {
        lastData = { payload: msg.payload, meta: {} };
        void handlers.data?.(lastData.payload, lastData.meta);
      } else {
        post({ kind: 'requestRefresh' });
      }
      break;
    case 'command':
      if (msg.command === 'notice') notice(String(msg.args ?? ''));
      else if (msg.command === 'export') post({ kind: 'notify', message: '请从工具条选择导出格式' });
      else handlers.command?.(msg.command, msg.args);
      break;
    case 'error':
      showError(msg.message);
      break;
  }
}

const api: UniPreviewApi = {
  boot,
  get config() { return configValue; },
  get theme() { return themeValue; },
  define(h: HandlerSet) {
    Object.assign(handlers, h);
    handlersReady = true;
    // 按到达顺序重放 define 之前缓存的消息：data 先建表，append 再追加，顺序不可乱
    const queued = pendingMsgs.splice(0);
    for (const m of queued) dispatch(m);
  },
  onData(fn) { handlers.data = fn; },
  post,
  loadChunk,
  resolveLocal,
  asset(rel: string) { return `${boot.mediaRoot}/${rel}`; },
  css(name: string) { return `${boot.cssRoot}/${name}`; },
  toolbar,
  setStatus,
  notice,
  showError,
  clearError,
  exportFile(format, data, suggestedName, encoding) {
    post({ kind: 'export', format, data, suggestedName, encoding });
  },
  escapeHtml,
  debounce,
  el,
};

window.UniPreview = api;
applyTheme(boot.theme, boot.fontFamily, boot.fontSize);
window.addEventListener('message', (e: MessageEvent<ExtToWebMsg>) => {
  if (e.data && typeof e.data === 'object' && 'kind' in e.data) dispatch(e.data);
});
// 让扩展宿主知道 webview 已就绪，再下发 data
post({ kind: 'ready' });
