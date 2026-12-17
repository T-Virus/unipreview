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
    if (/^(https?:|data:|blob:|#|mailto:|javascript:)/i.test(rel)) return rel;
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
const ERROR_BRIDGE = `<script>
(function(){
  function send(msg){ try { parent.postMessage({ __uprevConsole: true, level: 'error', message: String(msg) }, '*'); } catch(e) {} }
  var oe = window.onerror;
  window.onerror = function(m, s, l, c, e){ send(m + (s ? ' @ ' + s + ':' + l : '')); if (oe) return oe.apply(this, arguments); };
  window.addEventListener('unhandledrejection', function(e){ send('Unhandled rejection: ' + (e.reason && e.reason.message || e.reason)); });
  var ce = console.error;
  console.error = function(){ send(Array.prototype.map.call(arguments, String).join(' ')); if (ce) ce.apply(console, arguments); };
})();
</script>`;

function injectBridge(html: string): string {
  const bridge = ERROR_BRIDGE;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + bridge);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => m + '<head>' + bridge + '</head>');
  return bridge + html;
}

export function createHtmlProvider(ext: ExtContext): vscode.CustomTextEditorProvider {
  return createTextProvider('uPrev.html', ext, (text, host) => ({
    kind: 'html',
    renderer: 'html',
    srcdoc: injectBridge(rewriteHtmlResources(text, host)),
    raw: text,
  }));
}
