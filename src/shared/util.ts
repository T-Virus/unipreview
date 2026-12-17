/** 通用小工具（扩展宿主侧） */
import * as vscode from 'vscode';

export function versionGte(current: string, target: string): boolean {
  const a = current.split('.').map((s) => parseInt(s, 10) || 0);
  const b = target.split('.').map((s) => parseInt(s, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return true;
}

/** Node Buffer -> 可被结构化克隆传给 webview 的 ArrayBuffer */
export function toArrayBuffer(buf: Uint8Array): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

export function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** 大文件保护提示（FR-4） */
export function oversizeNotice(fileName: string, bytes: number, limitMB = 40): string | undefined {
  return bytes > limitMB * 1024 * 1024
    ? `${fileName} 约 ${humanBytes(bytes)}，超过 ${limitMB}MB，已启用分块/虚拟渲染保护`
    : undefined;
}

export function isWorkspaceFile(uri: vscode.Uri): boolean {
  return vscode.workspace.getWorkspaceFolder(uri) !== undefined;
}
