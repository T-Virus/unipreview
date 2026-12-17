/**
 * 统一 Webview shell 构建：模板、CSP、BootInfo、消息下发。
 * NFR：CSP default-src 'none'；资源全部走 asWebviewUri；禁外链 http；零网络请求。
 */
import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { BootInfo, ExtToWebMsg, FormatEntry } from './protocol';

export interface WebviewHost {
  webview: vscode.Webview;
  resource: vscode.Uri;
  entry: FormatEntry;
  extensionUri: vscode.Uri;
  context: vscode.ExtensionContext;
}

export function makeNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}

export function readConfig(): Record<string, unknown> {
  const c = vscode.workspace.getConfiguration();
  return {
    'uPrev.pdf.fallback': c.get<boolean>('uPrev.pdf.fallback', true),
    'uPrev.md.mermaid': c.get<boolean>('uPrev.md.mermaid', true),
    'uPrev.sheet.maxRows': c.get<number>('uPrev.sheet.maxRows', 5000),
    'uPrev.text.encoding': c.get<string>('uPrev.text.encoding', 'auto'),
    'uPrev.md.remoteImages': c.get<boolean>('uPrev.md.remoteImages', false),
    'uPrev.text.maxBytes': c.get<number>('uPrev.text.maxBytes', 52428800),
  };
}

export function themeKind(): BootInfo['theme'] {
  switch (vscode.window.activeColorTheme.kind) {
    case vscode.ColorThemeKind.Light: return 'vscode-light';
    case vscode.ColorThemeKind.HighContrast: return 'vscode-high-contrast';
    case vscode.ColorThemeKind.HighContrastLight: return 'vscode-high-contrast-light';
    default: return 'vscode-dark';
  }
}

export function editorFont(): { fontFamily: string; fontSize: number } {
  const c = vscode.workspace.getConfiguration('editor');
  return {
    fontFamily: c.get<string>('fontFamily', 'var(--vscode-editor-font-family, sans-serif)'),
    fontSize: c.get<number>('fontSize', 13),
  };
}

export function previewMode(ctx: vscode.ExtensionContext): 'code' | 'split' | 'preview' {
  const remembered = ctx.workspaceState.get<'code' | 'split' | 'preview'>('uPrev.previewMode');
  return remembered || vscode.workspace.getConfiguration().get<'code' | 'split' | 'preview'>('uPrev.previewMode', 'preview');
}

function csp(webview: vscode.Webview, nonceValue: string, renderer: FormatEntry['renderer']): string {
  const src = webview.cspSource;
  const base = [
    "default-src 'none'",
    `img-src ${src} data: blob:`,
    `style-src ${src} 'unsafe-inline'`,
    `font-src ${src} data:`,
    `worker-src ${src} blob:`,
    `connect-src 'none'`,
  ];
  if (renderer === 'html') {
    // HTML 增强视图是用户主动切换的沙箱 iframe：
    // sandbox="allow-scripts"（无 allow-same-origin），脚本可运行但继承
    // connect-src 'none'，仍禁止一切外链与网络请求。
    base.push(`script-src 'nonce-${nonceValue}' ${src} 'unsafe-inline'`);
    // 'self' 允许 about:srcdoc；其余只允许插件资源，外链一律不通
    base.push(`frame-src 'self' ${src} blob: data:`);
    base.push(`child-src 'self' ${src} blob:`);
  } else {
    base.push(`script-src 'nonce-${nonceValue}'`);
  }
  return base.join('; ');
}

export function buildBoot(host: WebviewHost, nonceValue: string): BootInfo {
  const { webview, resource, entry, extensionUri, context } = host;
  const font = editorFont();
  const dir = vscode.Uri.file(path.dirname(resource.fsPath));
  const dirUri = webview.asWebviewUri(dir).toString().replace(/\/$/, '') + '/';
  return {
    type: entry.renderer,
    viewType: entry.viewType,
    nonce: nonceValue,
    fileName: path.basename(resource.fsPath),
    resourceUri: webview.asWebviewUri(resource).toString(),
    resourceDirUri: dirUri,
    theme: themeKind(),
    fontFamily: font.fontFamily,
    fontSize: font.fontSize,
    config: readConfig(),
    chunkRoot: webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media/js')).toString().replace(/\/$/, ''),
    cssRoot: webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media/css')).toString().replace(/\/$/, ''),
    mediaRoot: webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media')).toString().replace(/\/$/, ''),
    vscodeVersion: vscode.version,
    previewMode: previewMode(context),
  };
}

/** 生成统一 shell HTML（模板来自 src/webview.html -> media/shell.html） */
export function buildHtml(host: WebviewHost, nonceValue: string): string {
  const { webview, entry, extensionUri } = host;
  const templatePath = path.join(extensionUri.fsPath, 'media/shell.html');
  let tpl = fs.readFileSync(templatePath, 'utf8');
  const boot = buildBoot(host, nonceValue);
  const uri = (p: string) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, p)).toString();

  const styles = (entry.css || [])
    .map((name) => `<link rel="stylesheet" href="${uri(`media/css/${name}`)}">`)
    .join('\n');

  tpl = tpl
    .replace('{{CSP}}', csp(webview, nonceValue, entry.renderer))
    .replace('{{CSS_SHELL}}', uri('media/css/shell.css'))
    .replace('{{STYLES}}', styles)
    .replace('{{BOOT}}', JSON.stringify(boot).replace(/</g, '\\u003c'))
    .replace('{{SHELL}}', uri('media/js/shell.js'))
    .replace('{{RENDERER}}', uri(`media/js/${entry.renderer}.js`))
    .replace(/{{NONCE}}/g, nonceValue);

  // 模板中的 boot 脚本带 nonce，需保证 nonce 出现在 script-src 之前已确定
  return tpl;
}

export function post(host: WebviewHost, msg: ExtToWebMsg): void {
  void host.webview.postMessage(msg);
}

/** webview 资源（worker、字体等）转成可访问 uri */
export function assetUri(host: WebviewHost, rel: string): string {
  return host.webview.asWebviewUri(vscode.Uri.joinPath(host.extensionUri, 'media', rel)).toString();
}
