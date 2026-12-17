/**
 * UniPreview 双通道构建
 *
 *  通道 A：扩展宿主（Node / CJS）—— src/extension.ts -> dist/extension.js
 *  通道 B：Webview（浏览器 / IIFE）—— src/shared/shell.ts + src/renderers/*.ts
 *          -> media/js/<name>.js，每个 type 一个独立 chunk。
 *
 * 通道 B 不做 code splitting：每个 renderer 只被自己的 <script> 加载，
 * 天然满足 NFR「webview 按 type 懒加载（开 csv 不载 Marp/mermaid）」。
 * 共享能力由 shell.js 以全局 UniPreview API 提供；跨 chunk 复用通过
 * UniPreview.loadChunk() 动态注入 <script> 完成（如 md 复用 mmd 的 mermaid）。
 */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const watch = process.argv.includes('--watch');
const dev = process.argv.includes('--dev');

const renderers = fs
  .readdirSync(path.join(root, 'src/renderers'))
  .filter((f) => f.endsWith('.ts'))
  .map((f) => path.join(root, 'src/renderers', f));

const webviewEntries = [path.join(root, 'src/shared/shell.ts'), ...renderers];

const extensionOptions = {
  entryPoints: [path.join(root, 'src/extension.ts')],
  outfile: path.join(root, 'dist/extension.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  external: ['vscode'],
  minify: !dev,
  sourcemap: dev ? 'inline' : false,
  legalComments: 'none',
  logLevel: 'info',
};

const webviewOptions = {
  entryPoints: webviewEntries,
  outdir: path.join(root, 'media/js'),
  entryNames: '[name]',
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: ['chrome108', 'edge108'],
  splitting: false,
  minify: !dev,
  sourcemap: false,
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': dev ? '"development"' : '"production"' },
  loader: { '.woff2': 'file', '.ttf': 'file' },
  logLevel: 'info',
};

/** 把 katex 字体与样式复制到 media/，保证 webview 离线可用。 */
function copyOfflineAssets() {
  // 统一 shell 模板（文档 5.1 src/webview.html） -> media/shell.html
  fs.copyFileSync(path.join(root, 'src/webview.html'), path.join(root, 'media/shell.html'));
  const katexCss = path.join(root, 'node_modules/katex/dist/katex.min.css');
  const cssOut = path.join(root, 'media/css');
  fs.mkdirSync(cssOut, { recursive: true });
  if (fs.existsSync(katexCss)) {
    fs.copyFileSync(katexCss, path.join(cssOut, 'katex.css'));
  }
  const fontDir = path.join(root, 'node_modules/katex/dist/fonts');
  const fontOut = path.join(root, 'media/fonts');
  fs.mkdirSync(fontOut, { recursive: true });
  if (fs.existsSync(fontDir)) {
    for (const f of fs.readdirSync(fontDir)) {
      if (f.endsWith('.woff2')) {
        fs.copyFileSync(path.join(fontDir, f), path.join(fontOut, f));
      }
    }
  }
  // pdf.js worker：作为 webview 资源，由 asWebviewUri 交给 worker-src
  const pdfWorker = path.join(root, 'node_modules/pdfjs-dist/build/pdf.worker.min.js');
  if (fs.existsSync(pdfWorker)) {
    fs.copyFileSync(pdfWorker, path.join(root, 'media/js/pdf.worker.js'));
  }
}

if (watch) {
  copyOfflineAssets();
  const [a, b] = await Promise.all([esbuild.context(extensionOptions), esbuild.context(webviewOptions)]);
  await Promise.all([a.watch(), b.watch()]);
  console.log('[unipreview] watching...');
} else {
  copyOfflineAssets();
  await Promise.all([esbuild.build(extensionOptions), esbuild.build(webviewOptions)]);
  const files = fs.readdirSync(path.join(root, 'media/js'));
  console.log(`[unipreview] webview chunks (${files.length}): ${files.join(', ')}`);
}
