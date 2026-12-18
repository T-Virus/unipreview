/**
 * UniPreview 激活入口：注册、命令、快捷键上下文、统一预览三态。
 *
 * 核心原则（需求文档 §0）：
 *   内置已有 -> 增强优先，不抢默认（priority: option 或命令式）
 *   内置没有 -> 从零支持，直接接管（priority: default）
 */
import * as vscode from 'vscode';
import { customEditorViewTypes, getByViewType, getFormat, isSupported, reopenCandidates } from './registry';
import { createBinaryProvider } from './providers/binaryPreview';
import { createTextProvider } from './providers/textPreview';
import { createHtmlProvider } from './providers/htmlPreview';
import { inspectImage, openTextPreview } from './providers/textCmdPreview';
import { broadcastCommand } from './providers/session';
import type { FormatEntry } from './shared/protocol';
import { previewMode } from './shared/webview';
import { versionGte } from './shared/util';

let statusBar: vscode.StatusBarItem;

export function activate(context: vscode.ExtensionContext): void {
  const ext = { extensionUri: context.extensionUri, context };

  // ---- 注册 customEditors（严格对应 package.json contributes.customEditors）----
  for (const viewType of customEditorViewTypes()) {
    const entry = getByViewType(viewType);
    if (!entry) continue;
    let provider: vscode.CustomReadonlyEditorProvider | vscode.CustomTextEditorProvider;
    if (entry.provider === 'binary') provider = createBinaryProvider(viewType, ext);
    else if (entry.provider === 'html') provider = createHtmlProvider(ext);
    else provider = createTextProvider(viewType, ext);
    context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: false,
    }));
  }

  // ---- 命令 ----
  context.subscriptions.push(
    vscode.commands.registerCommand('uPrev.toggle', (uri?: vscode.Uri) => togglePreview(context, uri)),
    vscode.commands.registerCommand('uPrev.openPreview', (uri?: vscode.Uri) => openPreview(context, uri)),
    vscode.commands.registerCommand('uPrev.openTextPreview', (uri?: vscode.Uri) => {
      const target = uri || currentUri();
      if (target) openTextPreview(target, ext);
      else void vscode.window.showInformationMessage('UniPreview: 请先选中 .txt / .log 文件');
    }),
    vscode.commands.registerCommand('uPrev.inspectImage', (uri?: vscode.Uri) => {
      const target = uri || currentUri();
      if (target) inspectImage(target, ext);
      else void vscode.window.showInformationMessage('UniPreview: 请先选中图片文件');
    }),
    vscode.commands.registerCommand('uPrev.export', () => broadcastCommand('export')),
  );

  // ---- Ctrl+Shift+V 上下文：收紧到受支持资源，避免全局抢内置 Markdown 预览 ----
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = 'uPrev.toggle';
  context.subscriptions.push(statusBar);
  const syncContext = () => {
    const uri = currentUri();
    const supported = !!uri && isSupported(uri);
    void vscode.commands.executeCommand('setContext', 'uPrev.supported', supported);
    if (supported && uri) {
      const entry = getFormat(uri)!;
      statusBar.text = `$(eye) UniPreview: ${modeLabel(previewMode(context))}`;
      statusBar.tooltip = `${entry.label} · 点击切换 Code / Split / Preview`;
      statusBar.show();
    } else {
      statusBar.hide();
    }
  };
  syncContext();
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(syncContext));
  context.subscriptions.push(vscode.window.tabGroups.onDidChangeTabs(syncContext));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('uPrev')) syncContext();
  }));

  // ---- PDF 版本检测（FR-3.6）----
  const hasBuiltinPdf = versionGte(vscode.version, '1.149.0');
  const fallback = vscode.workspace.getConfiguration().get<boolean>('uPrev.pdf.fallback', true);
  if (!hasBuiltinPdf && fallback) {
    console.log(`[UniPreview] VS Code ${vscode.version} < 1.149，已启用 pdf.js 兜底（uPrev.pdf, priority: option）`);
  }
  console.log(`[UniPreview] activated, ${customEditorViewTypes().length} customEditors registered`);
}

function modeLabel(mode: 'code' | 'split' | 'preview'): string {
  return mode === 'code' ? 'Code' : mode === 'split' ? 'Split' : 'Preview';
}

/** 兼容 TextEditor / CustomEditor 标签页取当前资源 */
function currentUri(): vscode.Uri | undefined {
  const ae = vscode.window.activeTextEditor;
  if (ae) return ae.document.uri;
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
  const input = tab?.input as unknown as { uri?: vscode.Uri } | undefined;
  return input?.uri;
}

/**
 * FR-1 统一预览入口：Code / Split / Preview 三态循环，记忆到工作区。
 *  - 补齐组（default）：preview 走本插件 viewType
 *  - 增强组（option）：默认 code（内置），用户主动切到本插件
 *  - 命令式：不注册 customEditor，直接开 WebViewPanel
 */
async function togglePreview(context: vscode.ExtensionContext, uri?: vscode.Uri): Promise<void> {
  const target = uri || currentUri();
  if (!target) {
    void vscode.window.showInformationMessage('UniPreview: 请先打开受支持的文件');
    return;
  }
  const format = getFormat(target);
  if (!format) return;

  const order: Array<'code' | 'split' | 'preview'> = ['code', 'split', 'preview'];
  const current = previewMode(context);
  const next = order[(order.indexOf(current) + 1) % order.length];
  await applyMode(context, target, format, next);
}

/**
 * 右键快捷入口：直接进入 UniPreview 预览，不再循环三态。
 * 无论当前处于 Code / Split / Preview 哪种模式，一次点击即回到预览。
 */
async function openPreview(context: vscode.ExtensionContext, uri?: vscode.Uri): Promise<void> {
  const target = uri || currentUri();
  if (!target) {
    void vscode.window.showInformationMessage('UniPreview: 请先打开或选中受支持的文件');
    return;
  }
  const format = getFormat(target);
  if (!format) return;
  await applyMode(context, target, format, 'preview');
}

/** 统一落地三态：命令式格式开面板，其余用 vscode.openWith 切换编辑器 */
async function applyMode(
  context: vscode.ExtensionContext,
  target: vscode.Uri,
  format: FormatEntry,
  mode: 'code' | 'split' | 'preview',
): Promise<void> {
  if (format.strategy === 'command') {
    openCommandPreview(context, target, format);
    return;
  }
  const candidate = reopenCandidates(target);
  if (!candidate) return;

  await context.workspaceState.update('uPrev.previewMode', mode);
  switch (mode) {
    case 'code':
      await vscode.commands.executeCommand('vscode.openWith', target, 'default');
      break;
    case 'split':
      // 原组保留内置 Code，旁边新开一组承载本插件预览
      await vscode.commands.executeCommand('vscode.openWith', target, candidate.viewType, {
        viewColumn: vscode.ViewColumn.Beside, preview: false,
      });
      break;
    case 'preview':
      await vscode.commands.executeCommand('vscode.openWith', target, candidate.viewType, { preview: false });
      break;
  }
  reflectMode(mode);
}

/** txt/log 与图片等命令式格式：不注册 customEditor，直接开 WebViewPanel */
function openCommandPreview(context: vscode.ExtensionContext, target: vscode.Uri, format: FormatEntry): void {
  const ext = { extensionUri: context.extensionUri, context };
  if (format.renderer === 'image') inspectImage(target, ext);
  else openTextPreview(target, ext);
}

function reflectMode(mode: 'code' | 'split' | 'preview'): void {
  statusBar.text = `$(eye) UniPreview: ${modeLabel(mode)}`;
  void vscode.commands.executeCommand('setContext', 'uPrev.previewMode', mode);
}

export function deactivate(): void { /* 全部 disposable 由 context.subscriptions 托管 */ }
