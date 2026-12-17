/**
 * CustomReadonlyEditorProvider（文档 5.2：二进制只读）
 * 覆盖补齐组 docx / xlsx / pptx / drawio，以及增强组 pdf 兜底。
 * 二进制解析全部在扩展宿主侧完成，webview 只收结构化数据或 ArrayBuffer。
 */
import * as vscode from 'vscode';
import type { FormatEntry } from '../shared/protocol';
import type { WebviewHost } from '../shared/webview';
import { assetUri, readConfig } from '../shared/webview';
import { toArrayBuffer, versionGte } from '../shared/util';
import { getByViewType } from '../registry';
import { parseWorkbook } from '../parsers/sheetParser';
import { parseDrawio } from '../parsers/drawioParser';
import { parseEps } from '../parsers/epsParser';
import { parseIcon } from '../parsers/iconParser';
import { attachDispose, createSession } from './session';

export interface ExtContext {
  extensionUri: vscode.Uri;
  context: vscode.ExtensionContext;
}

export function createBinaryProvider(viewType: string, ext: ExtContext): vscode.CustomReadonlyEditorProvider {
  const entry = getByViewType(viewType) as FormatEntry;
  return {
    openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
      return { uri, dispose() { /* 无状态 */ } };
    },
    resolveCustomEditor(document: vscode.CustomDocument, panel: vscode.WebviewPanel): void {
      const host: WebviewHost = {
        webview: panel.webview,
        resource: document.uri,
        entry,
        extensionUri: ext.extensionUri,
        context: ext.context,
      };
      const session = createSession(host, async (s) => {
        const buf = await vscode.workspace.fs.readFile(document.uri);
        const cfg = readConfig();

        switch (entry.renderer) {
          case 'sheet': {
            const data = parseWorkbook(Buffer.from(buf), document.uri.fsPath);
            s.send({ kind: 'data', payload: data });
            if (data.truncated) {
              s.send({ kind: 'command', command: 'notice', args: `行数超过 ${data.maxRows}，已截断显示` });
            }
            break;
          }
          case 'drawio': {
            const data = parseDrawio(Buffer.from(buf).toString('utf8'));
            s.send({ kind: 'data', payload: data });
            break;
          }
          case 'eps': {
            const data = parseEps(Buffer.from(buf));
            s.send({ kind: 'data', payload: data });
            break;
          }
          case 'icon': {
            const data = parseIcon(Buffer.from(buf), document.uri.fsPath);
            s.send({ kind: 'data', payload: data });
            break;
          }
          case 'docx':
          case 'pptx': {
            s.send({ kind: 'data', payload: { kind: 'binary', renderer: entry.renderer, buffer: toArrayBuffer(buf) } });
            break;
          }
          case 'pdf': {
            // FR-3.6：≥1.149 让内置；<1.149 用 pdf.js 兜底
            const hasBuiltin = versionGte(vscode.version, '1.149.0');
            const fallback = cfg['uPrev.pdf.fallback'] !== false;
            if (hasBuiltin && fallback) {
              s.send({
                kind: 'data',
                payload: {
                  kind: 'pdf-builtin', version: vscode.version,
                  message: `VS Code ${vscode.version} 已内置 PDF 预览，UniPreview 不抢默认。可点击下方按钮用内置打开；如需本插件渲染请关闭 uPrev.pdf.fallback 后重新打开。`,
                },
              });
            } else {
              s.send({
                kind: 'data',
                payload: {
                  kind: 'pdf', buffer: toArrayBuffer(buf),
                  workerUri: assetUri(host, 'js/pdf.worker.js'),
                },
              });
            }
            break;
          }
          default:
            s.send({ kind: 'error', message: `不支持的二进制渲染器：${entry.renderer}` });
        }
      });
      attachDispose(session, panel);
    },
  };
}
