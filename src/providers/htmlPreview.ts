/**
 * HTML 增强预览（FR-3.2 / 文档 5.2）：
 * 同标签 Code <-> Preview、相对资源、控制台错误提示。
 * 用 sandbox="allow-scripts"（无 allow-same-origin）的 srcdoc iframe，
 * 相对资源在扩展侧改写成 asWebviewUri；connect-src 'none' 禁止外链请求。
 */
import * as vscode from 'vscode';
import * as path from 'node:path';
import type { WebviewHost } from '../shared/webview';
import { createTextProvider } from './textPreview';
import type { ExtContext } from './binaryPreview';

/** 相对资源 -> asWebviewUri（只允许文件所在目录内） */
function rewriteHtmlResources(html: string, host: WebviewHost): string {
  const dir = path.dirname(host.resource.fsPath);
  const toUri = (rel: string): string => {
    // 任意 scheme（含 vscode:/file:）、协议相对 URL 与片段锚点都原样保留，
    // 否则报告里的 vscode://file 跳转链接会被当成相对路径改写掉。
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(rel)) return rel;
    const clean = rel.split('#')[0].split('?')[0];
    const abs = path.resolve(dir, clean);
    if (!abs.startsWith(dir)) return rel; // 越界资源不加载
    return host.webview.asWebviewUri(vscode.Uri.file(abs)).toString() + (rel.includes('?') ? '?' + rel.split('?')[1] : '');
  };
  return html
    .replace(/(\b(?:src|href|poster)\s*=\s*")([^"]+)(")/gi, (_m, a: string, v: string, c: string) => `${a}${toUri(v)}${c}`)
    .replace(/(\b(?:src|href|poster)\s*=\s*')([^']+)(')/gi, (_m, a: string, v: string, c: string) => `${a}${toUri(v)}${c}`)
    .replace(/(url\(\s*['"]?)([^)'"]+)(['"]?\s*\))/gi, (_m, a: string, v: string, c: string) => `${a}${toUri(v)}${c}`);
}

/** 捕获 iframe 内控制台错误并回传父 webview */
const ERROR_BRIDGE = `
(function(){
  function send(msg){ try { parent.postMessage({ __uprevConsole: true, level: 'error', message: String(msg) }, '*'); } catch(e) {} }
  var oe = window.onerror;
  window.onerror = function(m, s, l, c, e){ send(m + (s ? ' @ ' + s + ':' + l : '')); if (oe) return oe.apply(this, arguments); };
  window.addEventListener('unhandledrejection', function(e){ send('Unhandled rejection: ' + (e.reason && e.reason.message || e.reason)); });
  var ce = console.error;
  console.error = function(){ send(Array.prototype.map.call(arguments, String).join(' ')); if (ce) ce.apply(console, arguments); };
})();`;

/**
 * 沙箱 iframe 没有 allow-same-origin，文档处于不透明源；Chromium 会把
 * <a href="#..."> 的片段导航当作跨源 frame 导航静默丢弃，目录点击毫无反应。
 * 在 iframe 内自行接管片段链接：只处理纯 # 锚点，且尊重页面自身的 preventDefault。
 */
const FRAGMENT_NAV = `
(function () {
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href.charAt(0) !== '#' || href.length < 2) return;
    var id = href.slice(1);
    try { id = decodeURIComponent(id); } catch (_) { /* 保留原始 id */ }
    var dest = document.getElementById(id) || document.getElementsByName(id)[0];
    if (!dest) return;
    e.preventDefault();
    try { history.replaceState(null, '', href); } catch (_) { /* 不透明源下忽略 */ }
    dest.scrollIntoView({ behavior: 'auto', block: 'start' });
  }, false);
})();`;

function injectBridge(html: string, nonce: string): string {
  const scripts = [
    `<script nonce="${nonce}">${ERROR_BRIDGE}</script>`,
    `<script nonce="${nonce}">${FRAGMENT_NAV}</script>`,
  ].join('');
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + scripts);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => m + '<head>' + scripts + '</head>');
  return scripts + html;
}

export function createHtmlProvider(ext: ExtContext): vscode.CustomTextEditorProvider {
  return createTextProvider('uPrev.html', ext, (text, host, nonce) => ({
    kind: 'html',
    renderer: 'html',
    srcdoc: injectBridge(rewriteHtmlResources(text, host), nonce),
    raw: text,
  }));
}
