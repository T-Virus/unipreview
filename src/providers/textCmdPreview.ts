/**
 * 命令式 WebViewPanel（文档 5.2：txt/log 不注册 customEditor）
 *  - uPrev.openTextPreview：虚拟滚动 + 日志级别/ANSI 高亮 + 编码识别 + 形态嗅探 + follow
 *  - uPrev.inspectImage：透明棋盘格 / 像素网格 / 尺寸 / EXIF（图片增强「不抢」）
 */
import * as vscode from 'vscode';
import * as path from 'node:path';
import type { WebviewHost } from '../shared/webview';
import { FORMAT_ENTRIES } from '../registry';
import { prepareTextLog } from '../parsers/textlog';
import { decodeBytes } from '../parsers/encoding';
import { parseImageMeta } from '../parsers/imageMeta';
import { attachDispose, createSession } from './session';
import type { ExtContext } from './binaryPreview';

interface PanelOptions {
  viewType: string;
  title: string;
  entry: typeof FORMAT_ENTRIES.COMMAND.textlog;
}

function createPanel(uri: vscode.Uri, ext: ExtContext, opts: PanelOptions) {
  const panel = vscode.window.createWebviewPanel(
    opts.viewType,
    opts.title,
    { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
    { enableScripts: true, retainContextWhenHidden: true },
  );
  const host: WebviewHost = {
    webview: panel.webview,
    resource: uri,
    entry: opts.entry,
    extensionUri: ext.extensionUri,
    context: ext.context,
  };
  return { panel, host };
}

export function openTextPreview(uri: vscode.Uri, ext: ExtContext): void {
  const { panel, host } = createPanel(uri, ext, {
    viewType: 'uPrev.textLogPanel',
    title: `UniPreview: ${path.basename(uri.fsPath)}`,
    entry: FORMAT_ENTRIES.COMMAND.textlog,
  });

  let followTimer: NodeJS.Timeout | undefined;
  let lastBytes = 0;
  let followEncoding = 'auto';
  const stopFollow = () => { if (followTimer) clearInterval(followTimer); followTimer = undefined; };

  const session = createSession(host, async (s) => {
    const buf = await vscode.workspace.fs.readFile(uri);
    lastBytes = buf.length;
    const { meta, chunks } = prepareTextLog(Buffer.from(buf), uri.fsPath);
    // follow 追加必须用与初始加载一致的编码，否则 GBK/ShiftJIS 日志新增行会乱码
    followEncoding = meta.encoding;
    s.send({ kind: 'data', payload: meta });
    for (let i = 0; i < chunks.length; i++) {
      s.send({ kind: 'append', payload: { lines: chunks[i], index: i, total: chunks.length } });
    }
    if (meta.truncated) {
      s.send({ kind: 'command', command: 'notice', args: `文件约 ${(meta.totalBytes / 1048576).toFixed(1)}MB，超过保护阈值，已流式分块显示前 ${meta.totalLines} 行` });
    }
  }, (msg, s) => {
    if (msg.kind !== 'follow') return false;
    stopFollow();
    if (msg.on) {
      followTimer = setInterval(async () => {
        try {
          const stat = await vscode.workspace.fs.stat(uri);
          if (stat.size <= lastBytes) return;
          const buf = await vscode.workspace.fs.readFile(uri);
          const added = decodeBytes(Buffer.from(buf).subarray(lastBytes), followEncoding).text;
          lastBytes = buf.length;
          const lines = added.split(/\r?\n/).filter((l) => l.length > 0);
          if (lines.length) s.send({ kind: 'append', payload: { lines, index: -1, total: -1 } });
        } catch { stopFollow(); }
      }, 1000);
      s.send({ kind: 'command', command: 'followState', args: 'on' });
    } else {
      s.send({ kind: 'command', command: 'followState', args: 'off' });
    }
    return true;
  });
  session.addDisposable({ dispose: stopFollow });
  attachDispose(session, panel);
}

export function inspectImage(uri: vscode.Uri, ext: ExtContext): void {
  const { panel, host } = createPanel(uri, ext, {
    viewType: 'uPrev.imagePanel',
    title: `UniPreview: ${path.basename(uri.fsPath)}`,
    entry: FORMAT_ENTRIES.COMMAND.image,
  });
  const session = createSession(host, async (s) => {
    const buf = await vscode.workspace.fs.readFile(uri);
    const meta = parseImageMeta(Buffer.from(buf), uri.fsPath);
    s.send({ kind: 'data', payload: { ...meta, uri: host.webview.asWebviewUri(uri).toString() } });
  });
  attachDispose(session, panel);
}
