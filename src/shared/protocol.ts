/**
 * 扩展宿主 <-> Webview 统一消息协议。
 * 本文件不得引用任何 Node / vscode 模块，会被两条构建通道同时打包。
 */

export type RendererType =
  | 'docx'
  | 'sheet'
  | 'pptx'
  | 'mmd'
  | 'drawio'
  | 'md'
  | 'svg'
  | 'json'
  | 'pdf'
  | 'image'
  | 'textlog'
  | 'html'
  | 'eps'
  | 'icon';

/** 格式矩阵「策略」列：补齐(default) / 增强(option) / 命令式(不注册 customEditor) */
export type Strategy = 'default' | 'option' | 'command';

export type ProviderKind = 'binary' | 'text' | 'html' | 'panel';

export interface FormatEntry {
  viewType: string;
  renderer: RendererType;
  strategy: Strategy;
  provider: ProviderKind;
  label: string;
  /** 二进制由扩展宿主解析成结构化数据后下发；文本由 TextDocument 下发 */
  binary?: boolean;
  /** 需要在 webview 中额外加载的 css 文件（media/css 下） */
  css?: string[];
  /** 额外需要的 worker/资源 */
  assets?: string[];
}

export interface BootInfo {
  type: RendererType;
  viewType: string;
  nonce: string;
  fileName: string;
  /** vscode.Uri 经 asWebviewUri 序列化后的字符串，供相对资源解析 */
  resourceUri: string;
  /** 文件所在目录的 asWebviewUri（带尾部 /），用于相对路径资源 */
  resourceDirUri: string;
  theme: 'vscode-dark' | 'vscode-light' | 'vscode-high-contrast' | 'vscode-high-contrast-light';
  fontFamily: string;
  fontSize: number;
  config: Record<string, unknown>;
  /** 当前 webview 可加载的 chunk 根目录（asWebviewUri） */
  chunkRoot: string;
  cssRoot: string;
  mediaRoot: string;
  vscodeVersion: string;
  /** 工作区记忆的三态 */
  previewMode: 'code' | 'split' | 'preview';
}

/** 扩展宿主 -> Webview */
export type ExtToWebMsg =
  | { kind: 'init'; boot: BootInfo }
  | { kind: 'data'; payload: unknown; meta?: Record<string, unknown> }
  | { kind: 'append'; payload: unknown; meta?: Record<string, unknown> }
  | { kind: 'theme'; theme: BootInfo['theme']; fontFamily: string; fontSize: number }
  | { kind: 'config'; config: Record<string, unknown> }
  | { kind: 'refresh'; payload?: unknown }
  | { kind: 'command'; command: string; args?: unknown }
  | { kind: 'error'; message: string };

/** Webview -> 扩展宿主 */
export type WebToExtMsg =
  | { kind: 'ready' }
  | { kind: 'log'; level: 'info' | 'warn' | 'error'; message: string }
  | { kind: 'export'; format: string; data: string; suggestedName: string; encoding?: 'utf8' | 'base64' }
  | { kind: 'openResource'; path: string }
  | { kind: 'openBuiltin' }
  | { kind: 'setMode'; mode: 'code' | 'split' | 'preview' }
  | { kind: 'requestRefresh' }
  | { kind: 'follow'; on: boolean }
  | { kind: 'notify'; message: string };

export const PROTOCOL_VERSION = 1;
