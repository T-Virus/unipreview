/**
 * 真实浏览器高亮回归测试（需要本机 Chrome/Edge）。
 * jsdom 无法计算 CSS color，测不出「token 是否被 VS Code 主题色正确着色」以及
 * 「切换明暗主题后颜色是否跟着变」。因此用 headless Chrome 加载真实 shell +
 * highlight + md chunk，读取 hljs token 的 computedStyle.color，对照 VS Code
 * Dark+/Light+ 标准色，并验证主题切换。
 *
 * 运行：node scripts/highlight-check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const jsDir = path.join(root, 'media/js');
const css = fs.readFileSync(path.join(root, 'media/css/shell.css'), 'utf8');
const shell = fs.readFileSync(path.join(jsDir, 'shell.js'), 'utf8');
const hl = fs.readFileSync(path.join(jsDir, 'highlight.js'), 'utf8');
const md = fs.readFileSync(path.join(jsDir, 'md.js'), 'utf8');

const candidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chrome = candidates.find((p) => fs.existsSync(p));
if (!chrome) { console.log('SKIP highlight-check: 未找到 Chrome/Edge'); process.exit(0); }

function run(theme) {
  const boot = {
    type: 'md', nonce: 'abc', fileName: 'a.md', resourceUri: 'x', resourceDirUri: 'x/',
    theme, fontFamily: 'monospace', fontSize: 13,
    config: { 'uPrev.md.mermaid': false, 'uPrev.md.remoteImages': false },
    chunkRoot: 'x', cssRoot: 'x', mediaRoot: 'x', vscodeVersion: '1.146.0', previewMode: 'preview',
  };
  const mdText = '# T\n\n```js\nconst x = 42; // c\n```';
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${css}</style></head><body class="uprev ${theme}">
<div id="uprev-toolbar"></div><div id="uprev-notice"></div><div id="uprev-error"></div>
<main id="uprev-root" class="uprev-root"></main><footer class="uprev-footer"><span id="uprev-status"></span></footer>
<pre id="result">PENDING</pre>
<script>window.__UPREV_BOOT__=${JSON.stringify(boot)};window.acquireVsCodeApi=()=>({postMessage:()=>{}});</script>
<script>${shell}</script><script>${hl}</script><script>${md}</script>
<script>
try{
  window.dispatchEvent(new MessageEvent('message',{data:{kind:'data',payload:{kind:'text',renderer:'md',text:${JSON.stringify(mdText)},ext:'.md'},meta:{}}}));
  const kw=document.querySelector('.hljs-keyword'), num=document.querySelector('.hljs-number'), com=document.querySelector('.hljs-comment');
  document.getElementById('result').textContent='RESULT='+JSON.stringify({
    hasCode:!!document.querySelector('#uprev-md-content code.hljs'),
    kw:kw?kw.textContent:null, num:num?num.textContent:null, com:com?com.textContent:null,
    kwColor:kw?getComputedStyle(kw).color:null,
    numColor:num?getComputedStyle(num).color:null,
    comColor:com?getComputedStyle(com).color:null
  });
}catch(e){document.getElementById('result').textContent='ERR='+e.message;}
</script></body></html>`;
  const tmp = path.join(os.tmpdir(), `hlcheck-${theme}-${Date.now()}.html`);
  fs.writeFileSync(tmp, html);
  const out = execFileSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--virtual-time-budget=2000', '--window-size=900,600', '--dump-dom', 'file:///' + tmp.replace(/\\/g, '/')], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
  });
  fs.unlinkSync(tmp);
  const m = out.match(/<pre id="result">(RESULT=|ERR=)?([^<]{0,400})/);
  if (!m) throw new Error(`${theme}: 未拿到 RESULT`);
  if (m[1] === 'ERR=') throw new Error(`${theme}: ${m[2]}`);
  return JSON.parse(m[2]);
}

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { console.log(`PASS ${name.padEnd(22)} ${detail}`); pass++; }
  else { console.log(`FAIL ${name.padEnd(22)} ${detail}`); fail++; }
}
try {
  const dark = run('vscode-dark');
  check('hl-dark token 着色', dark.hasCode && dark.kw === 'const' && dark.num === '42' && dark.com === '// c',
    `kw=${dark.kw} num=${dark.num} com=${dark.com}`);
  check('hl-dark VS Code Dark+ 色', dark.kwColor === 'rgb(86, 156, 214)' && dark.numColor === 'rgb(181, 206, 168)' && dark.comColor === 'rgb(106, 153, 85)',
    `kw=${dark.kwColor} num=${dark.numColor} com=${dark.comColor}`);
  const light = run('vscode-light');
  check('hl-light 主题切换色', light.kwColor === 'rgb(0, 0, 255)', `kw=${light.kwColor}`);
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
} catch (e) {
  console.log('FAIL highlight-check throw:', e.message);
  process.exit(1);
}
