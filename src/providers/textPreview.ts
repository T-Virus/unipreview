/**
 * CustomTextEditorProvider（文档 5.2：文本类可保存）
 * 覆盖 md / svg / json(yaml,yml,jsonc) / mermaid(mmd) / html。
 * 增强组一律 priority: option，不抢内置默认编辑器。
 */
import * as vscode from 'vscode';
import * as path from 'node:path';
import type { FormatEntry } from '../shared/protocol';
import type { WebviewHost } from '../shared/webview';
import { getByViewType } from '../registry';
import { attachDispose, createSession } from './session';
import type { ExtContext } from './binaryPreview';

export type TextTransform = (text: string, host: WebviewHost, nonce: string) => unknown;

export function createTextProvider(
  viewType: string,
  ext: ExtContext,
  transform?: TextTransform,
): vscode.CustomTextEditorProvider {
  const entry = getByViewType(viewType) as FormatEntry;
  return {
    resolveCustomTextEditor(
      document: vscode.TextDocument,
      panel: vscode.WebviewPanel,
      _token: vscode.CancellationToken,
    ): void {
      const host: WebviewHost = {
        webview: panel.webview,
        resource: document.uri,
        entry,
        extensionUri: ext.extensionUri,
        context: ext.context,
      };
      const session = createSession(host, async (s) => {
        const text = document.getText();
        const extName = path.extname(document.uri.fsPath).toLowerCase();
        const payload = transform
          ? transform(text, host, session.nonce)
          : { kind: 'text', renderer: entry.renderer, text, ext: extName };
        s.send({ kind: 'data', payload, meta: { uri: document.uri.toString() } });
      });

      // CustomTextEditor 的编辑发生在内存文档中，文件 watcher 感知不到
      session.addDisposable(vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document === document) session.refresh();
      }));
      session.addDisposable(vscode.workspace.onDidSaveTextDocument((d) => {
        if (d === document) session.refresh();
      }));
      attachDispose(session, panel);
    },
  };
}
