/**
 * 真实浏览器布局回归测试（需要本机 Chrome/Edge）。
 * jsdom 没有布局引擎，测不出「spacer width:1px 导致每行只剩一个字符」这类 CSS bug，
 * 因此用 headless Chrome 加载真实 shell + textlog chunk，测量行容器的实际渲染宽度。
 *
 * 运行：node scripts/layout-check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const jsDir = path.join(root, 'media/js');
const shell = fs.readFileSync(path.join(jsDir, 'shell.js'), 'utf8');
const textlog = fs.readFileSync(path.join(jsDir, 'textlog.js'), 'utf8');

// 候选浏览器路径
const candidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chrome = candidates.find((p) => fs.existsSync(p));
if (!chrome) {
  console.log('SKIP layout-check: 未找到 Chrome/Edge');
  process.exit(0);
}

const boot = {
  type: 'textlog', nonce: 'abc', fileName: 'sample.log', resourceUri: 'x', resourceDirUri: 'x/',
  theme: 'vscode-dark', fontFamily: 'monospace', fontSize: 13, config: {},
  chunkRoot: 'x', cssRoot: 'x', mediaRoot: 'x', vscodeVersion: '1.146.0', previewMode: 'preview',
};
const sampleLines = [
  '10.194.13.144 - - [09/Dec/2026:13:03:48 +0800] "GET /login HTTP/1.1" 404 516 "-" "Mozilla/5.0"',
  '10.194.13.176 - - [09/Dec/2026:13:37:43 +0800] "GET / HTTP/1.1" 200 3025 "-" "Mozilla/5.0"',
];
const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#1e1e1e;color:#d4d4d4;font-family:monospace;font-size:13px}
#uprev-toolbar,#uprev-notice,#uprev-error{display:none}
.uprev-root{height:calc(100% - 20px)} .uprev-footer{height:20px}
#result{position:fixed;top:0;left:0;z-index:999;background:#000;color:#0f0;font-size:11px}
</style></head><body>
<div id="uprev-toolbar"></div><div id="uprev-notice"></div><div id="uprev-error"></div>
<main id="uprev-root" class="uprev-root"></main>
<footer class="uprev-footer"><span id="uprev-status"></span><span id="uprev-mode"></span></footer>
<pre id="result">PENDING</pre>
<script>window.__UPREV_BOOT__=${JSON.stringify(boot)};window.acquireVsCodeApi=()=>({postMessage:()=>{}});</script>
<script>${shell}</script>
<script>${textlog}</script>
<script>
window.dispatchEvent(new MessageEvent('message',{data:{kind:'data',payload:{kind:'textlog',ext:'log',encoding:'utf8',totalBytes:2048,totalLines:2,isLog:true,sniff:'text',truncated:false},meta:{}}}));
window.dispatchEvent(new MessageEvent('message',{data:{kind:'append',payload:{lines:${JSON.stringify(sampleLines)},index:0,total:1},meta:{}}}));
setTimeout(()=>{
  const layer=document.querySelector('.uprev-vlist > div > div');
  const row=layer&&layer.firstElementChild;
  const bodySpan=row&&row.children[1];
  document.getElementById('result').textContent='RESULT='+JSON.stringify({
    viewport:window.innerWidth,
    layerW:layer?Math.round(layer.getBoundingClientRect().width):0,
    rowW:row?Math.round(row.getBoundingClientRect().width):0,
    bodyW:bodySpan?Math.round(bodySpan.getBoundingClientRect().width):0,
    bodyText:bodySpan?(bodySpan.textContent||'').slice(0,40):''
  });
},600);
</script></body></html>`;

const tmp = path.join(os.tmpdir(), `uprev-layout-${Date.now()}.html`);
fs.writeFileSync(tmp, html, 'utf8');
try {
  const out = execFileSync(chrome, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--virtual-time-budget=3000', '--window-size=900,600', '--dump-dom',
    'file:///' + tmp.replace(/\\/g, '/'),
  ], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'ignore'] });
  const m = out.match(/RESULT=(\{[^<]*\})/);
  if (!m) { console.log('FAIL layout-check: 未拿到 RESULT'); process.exit(1); }
  const r = JSON.parse(m[1]);
  const ok = r.layerW > 100 && r.rowW > 100 && r.bodyW > 100 && r.bodyText.includes('10.194');
  console.log(`${ok ? 'PASS' : 'FAIL'} layout-check  layer=${r.layerW}px row=${r.rowW}px body=${r.bodyW}px text="${r.bodyText}"`);
  process.exit(ok ? 0 : 1);
} finally {
  fs.unlinkSync(tmp);
}
