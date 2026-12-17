/**
 * 真实浏览器布局回归测试（需要本机 Chrome/Edge）。
 * jsdom 没有布局引擎，测不出「spacer width:1px 导致每行只剩一个字符」这类 CSS bug，
 * 也测不出表格视图硬截断行数导致的「只显示 5000 行」。因此用 headless Chrome 加载
 * 真实 shell + textlog chunk，测量行容器的实际渲染宽度与表格 spacer 高度。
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
// 表格视图：21054 行（旧实现只取前 5000 行），每行带逗号以便分隔符嗅探切成多列
const TOTAL = 21054;
const tableLines = Array.from({ length: TOTAL }, (_, i) =>
  `10.194.13.${i % 255} - - [09/Dec/2026:21:35:36 +0800] "GET /api/status HTTP/1.1" 200 12 "ua one, ua two ${i}"`);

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
const R=document.getElementById('result');
try{
function fire(data){window.dispatchEvent(new MessageEvent('message',{data}));}
// === 场景 1：原始文本视图行宽 ===
fire({kind:'data',payload:{kind:'textlog',ext:'log',encoding:'utf8',totalBytes:2048,totalLines:2,isLog:true,sniff:'text',truncated:false},meta:{}});
fire({kind:'append',payload:{lines:${JSON.stringify(sampleLines)},index:0,total:1},meta:{}});
const layer=document.querySelector('.uprev-vlist > div > div');
const row=layer&&layer.firstElementChild;
const bodySpan=row&&row.children[1];
const listResult={
  layerW:layer?Math.round(layer.getBoundingClientRect().width):0,
  rowW:row?Math.round(row.getBoundingClientRect().width):0,
  bodyW:bodySpan?Math.round(bodySpan.getBoundingClientRect().width):0,
  bodyText:bodySpan?(bodySpan.textContent||'').slice(0,40):''
};
// === 场景 2：表格视图必须覆盖全部 21054 行 ===
const N=${TOTAL};
fire({kind:'data',payload:{kind:'textlog',ext:'log',encoding:'utf8',totalBytes:4200000,totalLines:N,isLog:true,sniff:'table',truncated:false},meta:{}});
fire({kind:'append',payload:{lines:${JSON.stringify(tableLines)},index:0,total:1},meta:{}});
const btn=document.querySelector('#uprev-toolbar button[data-id="sniff"]');
if(btn) btn.click();
const divs=[...document.querySelectorAll('#uprev-root div')];
const spacer=divs.find(d=>parseFloat(d.style.height)>=N*24-1);
const maxH=Math.max(0,...divs.map(d=>parseFloat(d.style.height)||0));
const gl=spacer&&spacer.firstElementChild;
const firstRow=gl&&gl.firstElementChild;
const cell=firstRow&&firstRow.children[1];
const tableResult={
  spacerH:spacer?parseFloat(spacer.style.height):maxH,
  expectedH:N*24,
  rowW:firstRow?Math.round(firstRow.getBoundingClientRect().width):0,
  cellW:cell?Math.round(cell.getBoundingClientRect().width):0,
  cellText:cell?(cell.textContent||'').slice(0,40):'',
  visibleRows:gl?gl.children.length:0,
  status:(document.getElementById('uprev-status').textContent||'').slice(0,60)
};
R.textContent='RESULT='+JSON.stringify({list:listResult,table:tableResult});
}catch(e){R.textContent='ERR='+e.message;}
</script></body></html>`;

const tmp = path.join(os.tmpdir(), `uprev-layout-${Date.now()}.html`);
fs.writeFileSync(tmp, html, 'utf8');
try {
  const out = execFileSync(chrome, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--virtual-time-budget=4000', '--window-size=900,600', '--dump-dom',
    'file:///' + tmp.replace(/\\/g, '/'),
  ], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  const m = out.match(/<pre id="result">RESULT=(\{[^<]*\})/);
  if (!m) {
    const raw = out.match(/<pre id="result">([^<]{0,200})/);
    console.log(`FAIL layout-check: 未拿到 RESULT (${raw ? raw[1] : '无 result 节点'})`);
    process.exit(1);
  }
  const r = JSON.parse(m[1]);
  const l = r.list, t = r.table;
  const listOk = l.layerW > 100 && l.rowW > 100 && l.bodyW > 100 && l.bodyText.includes('10.194');
  const tableOk = t.spacerH === t.expectedH && t.rowW > 100 && t.cellW > 100 && t.cellText.includes('10.194') && t.visibleRows > 0 && t.status.includes(String(TOTAL));
  console.log(`${listOk ? 'PASS' : 'FAIL'} layout-list   层=${l.layerW}px 行=${l.rowW}px 正文=${l.bodyW}px text="${l.bodyText}"`);
  console.log(`${tableOk ? 'PASS' : 'FAIL'} layout-table  高=${t.spacerH}/${t.expectedH}px 行宽=${t.rowW}px 列宽=${t.cellW}px 可见=${t.visibleRows}行 text="${t.cellText}" status="${t.status}"`);
  process.exit(listOk && tableOk ? 0 : 1);
} finally {
  fs.unlinkSync(tmp);
}
