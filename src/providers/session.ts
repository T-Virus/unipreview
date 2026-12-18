/**
 * 统一预览会话：所有 provider 共用的通用能力（FR-4）
 *  - 主题联动（明暗/字体/字号）
 *  - 文件监听保存自动刷新（防抖 300ms）
 *  - 配置变更下发
 *  - 导出（HTML/PDF/SVG/PNG/...）
 *  - 零网络请求 / 资源走 asWebviewUri
 */
import * as vscode from 'vscode';
import * as path from 'node:path';
import type { ExtToWebMsg, WebToExtMsg } from '../shared/protocol';
import { buildBoot, buildHtml, editorFont, makeNonce, post, readConfig, themeKind } from '../shared/webview';
import type { WebviewHost } from '../shared/webview';

export interface Session {
  readonly host: WebviewHost;
  /** 本次 webview 的 CSP nonce；srcdoc iframe 内的脚本需带它才能执行 */
  readonly nonce: string;
  send(msg: ExtToWebMsg): void;
  /** 300ms 防抖刷新 */
  refresh(): void;
  load(): Promise<void>;
  dispose(): void;
  addDisposable(d: vscode.Disposable): void;
}

const pendingSessions = new Set<Session>();
/** 供 uPrev.export 命令转发给当前活动预览 */
export function broadcastCommand(command: string, args?: unknown): void {
  for (const s of pendingSessions) s.send({ kind: 'command', command, args });
}

export function createSession(
  host: WebviewHost,
  loadFn: (session: Session) => Promise<void>,
  onMessage?: (msg: WebToExtMsg, session: Session) => boolean | void,
): Session {
  const { webview, resource, extensionUri, context } = host;
  const nonceValue = makeNonce();
  const disposables: vscode.Disposable[] = [];
  let ready = false;
  const queue: ExtToWebMsg[] = [];
  let refreshTimer: NodeJS.Timeout | undefined;

  webview.options = {
    enableScripts: true,
    // 相对资源（md/html 图片、css、js）限定在插件 media 与文件所在目录
    localResourceRoots: [
      vscode.Uri.joinPath(extensionUri, 'media'),
      vscode.Uri.file(path.dirname(resource.fsPath)),
    ],
  };
  webview.html = buildHtml(host, nonceValue);

  const send = (msg: ExtToWebMsg) => {
    if (!ready) { queue.push(msg); return; }
    post(host, msg);
  };

  const load = async () => {
    try {
      await loadFn(session);
    } catch (err) {
      send({ kind: 'error', message: err instanceof Error ? `${err.message}\n${err.stack || ''}` : String(err) });
    }
  };

  const refresh = () => {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void load(), 300);
  };

  const handleExport = async (msg: Extract<WebToExtMsg, { kind: 'export' }>) => {
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(path.join(path.dirname(resource.fsPath), msg.suggestedName)),
      saveLabel: '导出',
    });
    if (!target) return;
    const bytes = msg.encoding === 'base64'
      ? Buffer.from(msg.data, 'base64')
      : Buffer.from(msg.data, 'utf8');
    await vscode.workspace.fs.writeFile(target, bytes);
    void vscode.window.showInformationMessage(`UniPreview: 已导出 ${path.basename(target.fsPath)}`);
  };

  disposables.push(
    webview.onDidReceiveMessage((msg: WebToExtMsg) => {
      if (!msg || typeof msg !== 'object' || !('kind' in msg)) return;
      if (msg.kind === 'ready') {
        ready = true;
        send({ kind: 'init', boot: buildBoot(host, nonceValue) });
        for (const m of queue.splice(0)) post(host, m);
        void load();
        return;
      }
      if (onMessage?.(msg, session)) return;
      switch (msg.kind) {
        case 'export': void handleExport(msg); break;
        case 'openResource': {
          const p = path.resolve(path.dirname(resource.fsPath), msg.path);
          void vscode.commands.executeCommand('vscode.open', vscode.Uri.file(p));
          break;
        }
        case 'openBuiltin':
          void vscode.commands.executeCommand('vscode.openWith', resource, 'default');
          break;
        case 'setMode':
          void context.workspaceState.update('uPrev.previewMode', msg.mode);
          break;
        case 'requestRefresh': refresh(); break;
        case 'notify': void vscode.window.showInformationMessage(`UniPreview: ${msg.message}`); break;
        case 'log':
          if (msg.level === 'error') console.error('[UniPreview]', msg.message);
          else if (msg.level === 'warn') console.warn('[UniPreview]', msg.message);
          break;
      }
    }),
  );

  // 主题 / 字体 / 字号联动
  disposables.push(vscode.window.onDidChangeActiveColorTheme(() => {
    const f = editorFont();
    send({ kind: 'theme', theme: themeKind(), fontFamily: f.fontFamily, fontSize: f.fontSize });
  }));
  disposables.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('uPrev') || e.affectsConfiguration('editor.font')) {
      send({ kind: 'config', config: readConfig() });
      const f = editorFont();
      send({ kind: 'theme', theme: themeKind(), fontFamily: f.fontFamily, fontSize: f.fontSize });
      refresh();
    }
  }));

  // 单文件监听：保存自动刷新（防抖 300ms）
  try {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(path.dirname(resource.fsPath), path.basename(resource.fsPath)),
    );
    watcher.onDidChange(() => refresh(), null, disposables);
    watcher.onDidCreate(() => refresh(), null, disposables);
    watcher.onDidDelete(() => send({ kind: 'error', message: '源文件已被删除' }), null, disposables);
    disposables.push(watcher);
  } catch { /* 非工作区文件：由 provider 自身的文档事件兜底 */ }

  const session: Session = {
    host,
    nonce: nonceValue,
    send,
    refresh,
    load,
    dispose() {
      if (refreshTimer) clearTimeout(refreshTimer);
      for (const d of disposables) d.dispose();
      pendingSessions.delete(session);
    },
    addDisposable(d) { disposables.push(d); },
  };
  pendingSessions.add(session);
  return session;
}

/** 供 provider 在面板关闭时调用 */
export function attachDispose(session: Session, panel: { onDidDispose: vscode.Event<void> }): void {
  panel.onDidDispose(() => session.dispose());
}
