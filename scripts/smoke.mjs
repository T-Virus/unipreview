/**
 * 冒烟测试：在 jsdom 中加载 shell.js + 各 renderer chunk，验证注册与渲染。
 * 运行：npm run smoke（需先 npm run build）
 */
import { JSDOM } from 'jsdom';
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const nodeRequire = createRequire(import.meta.url);

const root = process.cwd();
const jsDir = path.join(root, 'media/js');
const shell = fs.readFileSync(path.join(jsDir, 'shell.js'), 'utf8');

const boot = {
  type: 'sheet', viewType: 'uPrev.sheet', nonce: 'abc', fileName: 'demo.csv',
  resourceUri: 'vscode-webview://x/file:///c:/demo.csv',
  resourceDirUri: 'vscode-webview://x/file:///c:/',
  theme: 'vscode-dark', fontFamily: 'sans-serif', fontSize: 13,
  config: { 'uPrev.sheet.maxRows': 5000, 'uPrev.md.remoteImages': false, 'uPrev.md.mermaid': true },
  chunkRoot: 'vscode-webview://x/media/js', cssRoot: 'vscode-webview://x/media/css',
  mediaRoot: 'vscode-webview://x/media', vscodeVersion: '1.146.0', previewMode: 'preview',
};

const samples = {
  sheet: { kind: 'sheet', sheets: [{ name: 'Sheet1', rows: [['a', 'b'], ['1', '2']], colCount: 2, rowCount: 2, truncated: false }], source: 'workbook', totalRows: 2, maxRows: 5000, truncated: false },
  drawio: { kind: 'drawio', pages: [{ name: 'P1', cells: [
    { id: '1', value: 'Start', style: { rounded: '1', fillColor: '#dae8fc' }, vertex: true, edge: false, parent: '1', x: 10, y: 10, w: 100, h: 50, points: [] },
    { id: '2', value: 'End', style: {}, vertex: true, edge: false, parent: '1', x: 200, y: 10, w: 100, h: 50, points: [] },
    { id: '3', value: '', style: {}, vertex: false, edge: true, parent: '1', source: '1', target: '2', x: 0, y: 0, w: 0, h: 0, points: [] },
  ] }], compressed: false },
  json: { kind: 'text', renderer: 'json', text: '{"a":1,"b":[true,null,"x"]}', ext: '.json' },
  svg: { kind: 'text', renderer: 'svg', text: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="red"/></svg>', ext: '.svg' },
  md: { kind: 'text', renderer: 'md', text: '# Title\n\nHello $x^2$\n\n```mermaid\ngraph TD; A-->B\n```', ext: '.md' },
  html: { kind: 'html', renderer: 'html', srcdoc: '<html><body>Hi</body></html>', raw: '<html><body>Hi</body></html>' },
  image: { kind: 'image', format: 'PNG', width: 100, height: 50, bytes: 1024, exif: {}, uri: 'vscode-webview://x/file:///c:/a.png' },
  textlog: { kind: 'textlog', ext: 'log', encoding: 'utf8', totalBytes: 100, totalLines: 3, isLog: true, sniff: 'text', truncated: false },
  pdf: { kind: 'pdf-builtin', version: '1.146.0', message: 'builtin' },
  eps: {
    kind: 'eps', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -100 200 100" width="200" height="100"><g transform="scale(1,-1)"><path d="M 10 10 L 190 10" fill="none" stroke="#cc3333" stroke-width="2"/></g></svg>',
    bbox: [0, 0, 200, 100], commands: 1, unsupported: [], warnings: [],
  },
  icon: {
    kind: 'icon', format: 'svg',
    entries: [{ name: '24×24', width: 24, height: 24, bits: 0, uri: '', kind: 'svg' }],
    source: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#4daafc"/></svg>',
    bytes: 100, warnings: [],
  },
};

function makeDom(type) {
  const html = fs.readFileSync(path.join(root, 'src/webview.html'), 'utf8')
    .replace('{{CSP}}', "default-src 'none'")
    .replace('{{CSS_SHELL}}', '').replace('{{STYLES}}', '')
    .replace('{{BOOT}}', JSON.stringify({ ...boot, type }))
    .replace('{{SHELL}}', '').replace('{{RENDERER}}', '')
    .replace(/{{NONCE}}/g, 'abc')
    .replace(/<script[^>]*src=""><\/script>/g, '');
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'vscode-webview://x/', pretendToBeVisual: true });
  const w = dom.window;
  const posted = [];
  w.acquireVsCodeApi = () => ({ postMessage: (m) => posted.push(m) });
  w.eval(shell);
  // 预置共享高亮 chunk：jsdom 不会自动加载 <script src>，避免 async data handler 卡在 loadChunk
  if (fs.existsSync(path.join(jsDir, 'highlight.js'))) {
    w.eval(fs.readFileSync(path.join(jsDir, 'highlight.js'), 'utf8'));
  }
  return { dom, w, posted };
}

let pass = 0, fail = 0;
for (const [type, payload] of Object.entries(samples)) {
  try {
    const { w, posted, dom } = makeDom(type);
    const code = fs.readFileSync(path.join(jsDir, `${type}.js`), 'utf8');
    w.eval(code);
    // 模拟宿主下发 data
    w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'data', payload, meta: {} } }));
    await new Promise((r) => setTimeout(r, 60));
    const rootEl = w.document.getElementById('uprev-root');
    const status = w.document.getElementById('uprev-status');
    const err = w.document.getElementById('uprev-error');
    const hasContent = rootEl && rootEl.innerHTML.trim().length > 0;
    const hasApi = !!w.UniPreview;
    const errored = err && err.style.display === 'block';
    if (hasApi && hasContent && !errored) {
      console.log(`PASS ${type.padEnd(9)} root=${rootEl.innerHTML.length}B status="${(status?.textContent || '').slice(0, 60)}" readyMsg=${posted.some((m) => m.kind === 'ready')}`);
      pass++;
    } else {
      console.log(`FAIL ${type.padEnd(9)} api=${hasApi} content=${hasContent} err=${errored ? err.textContent.slice(0, 200) : 'none'}`);
      fail++;
    }
    dom.window.close();
  } catch (e) {
    console.log(`FAIL ${type.padEnd(9)} throw: ${e.message}`);
    fail++;
  }
}
// 额外路径 1：md 通过 loadChunk 复用 mmd chunk，不得覆盖 md 的 data handler
try {
  const { w, dom } = makeDom('md');
  w.eval(fs.readFileSync(path.join(jsDir, 'md.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(jsDir, 'mmd.js'), 'utf8'));
  const hasMmd = typeof w.UniPreviewMmd?.renderInto === 'function';
  w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'data', payload: samples.md, meta: {} } }));
  await new Promise((r) => setTimeout(r, 60));
  const mdStillWorks = w.document.getElementById('uprev-md-content')?.innerHTML.includes('Title');
  if (hasMmd && mdStillWorks) { console.log('PASS md+mmd   chunk 复用未覆盖 md handler'); pass++; }
  else { console.log(`FAIL md+mmd   hasMmd=${hasMmd} mdStillWorks=${mdStillWorks}`); fail++; }
  dom.window.close();
} catch (e) { console.log(`FAIL md+mmd   throw: ${e.message}`); fail++; }

// 额外路径 1b：md 导出 HTML 必须反映当前文档，不能是上一份的缓存
try {
  const { w, posted, dom } = makeDom('md');
  w.eval(fs.readFileSync(path.join(jsDir, 'md.js'), 'utf8'));
  const fire = (t) => w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'data', payload: { kind: 'text', renderer: 'md', text: t, ext: '.md' }, meta: {} } }));
  fire('# Doc1\n\nAAA');
  await new Promise((r) => setTimeout(r, 50));
  fire('# Doc2\n\nBBB');
  await new Promise((r) => setTimeout(r, 50));
  const btn = [...w.document.querySelectorAll('#uprev-toolbar button')].find((b) => b.textContent.includes('导出 HTML'));
  btn?.click();
  await new Promise((r) => setTimeout(r, 20));
  const exp = (posted.find((m) => m.kind === 'export')?.data) || '';
  const ok = exp.includes('BBB') && !exp.includes('AAA');
  if (ok) { console.log('PASS md-export    导出反映最新文档 (BBB 非 AAA)'); pass++; }
  else { console.log(`FAIL md-export    导出含BBB=${exp.includes('BBB')} 含AAA=${exp.includes('AAA')}`); fail++; }
  dom.window.close();
} catch (e) { console.log(`FAIL md-export    throw: ${e.message}`); fail++; }

// 额外路径 1c：截断表格导出必须是全量，不能只导出渲染的子集
try {
  // sheet：扩展侧附带 allRows，导出应输出全量
  const { w, posted, dom } = makeDom('sheet');
  w.eval(fs.readFileSync(path.join(jsDir, 'sheet.js'), 'utf8'));
  const rows = Array.from({ length: 5000 }, (_, i) => ['id' + i, 'v' + i]);
  const allRows = Array.from({ length: 8000 }, (_, i) => ['id' + i, 'v' + i]);
  const payload = { kind: 'sheet', sheets: [{ name: 'big.csv', rows, allRows, colCount: 2, rowCount: 8000, truncated: true }], source: 'delimited', delimiter: ',', totalRows: 8000, maxRows: 5000, truncated: true };
  w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'data', payload, meta: {} } }));
  await new Promise((r) => setTimeout(r, 40));
  const btn = [...w.document.querySelectorAll('#uprev-toolbar button')].find((b) => b.textContent.includes('导出 CSV'));
  btn?.click();
  await new Promise((r) => setTimeout(r, 20));
  const csv = (posted.find((m) => m.kind === 'export')?.data || '').split('\n').length;
  if (csv === 8000) { console.log(`PASS sheet-export   截断表格导出全量 ${csv} 行`); pass++; }
  else { console.log(`FAIL sheet-export   导出 ${csv} 行，期望 8000`); fail++; }
  dom.window.close();
} catch (e) { console.log(`FAIL sheet-export   throw: ${e.message}`); fail++; }

try {
  // json：value 在 webview 是全量，导出用 Infinity 不受渲染 5000 上限影响
  const { w, posted, dom } = makeDom('json');
  w.eval(fs.readFileSync(path.join(jsDir, 'json.js'), 'utf8'));
  const arr = Array.from({ length: 8000 }, (_, i) => ({ id: i, name: 'row' + i }));
  w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'data', payload: { kind: 'text', renderer: 'json', text: JSON.stringify(arr), ext: '.json' }, meta: {} } }));
  await new Promise((r) => setTimeout(r, 40));
  const btn = [...w.document.querySelectorAll('#uprev-toolbar button')].find((b) => b.textContent.includes('导出 CSV'));
  btn?.click();
  await new Promise((r) => setTimeout(r, 20));
  const csv = (posted.find((m) => m.kind === 'export')?.data || '').split('\n').length;
  if (csv === 8001) { console.log(`PASS json-export   全量导出 ${csv - 1} 行 + 表头`); pass++; }
  else { console.log(`FAIL json-export   导出 ${csv} 行，期望 8001 (含表头)`); fail++; }
  dom.window.close();
} catch (e) { console.log(`FAIL json-export   throw: ${e.message}`); fail++; }

// 高亮路径 A：highlight chunk 本身能正确着色多种语言
try {
  const { w, dom } = makeDom('md');
  const api = w.UniPreviewHighlight;
  const js = api.highlight('const x = 42; // hi', 'js');
  const py = api.highlight('def f():\n  return "ok"', 'python');
  const yml = api.highlight('key: value', 'yml');
  const ok = js.includes('hljs-keyword') && js.includes('hljs-number') && js.includes('hljs-comment')
    && py.includes('hljs-string') && yml.includes('hljs-attr')
    && api.supports('js') && !api.supports('not-a-lang');
  if (ok) { console.log('PASS hljs-api       多语言着色 + 别名映射 + supports'); pass++; }
  else { console.log(`FAIL hljs-api       js="${js.slice(0, 90)}" py="${py.slice(0, 90)}" yml="${yml.slice(0, 90)}"`); fail++; }
  dom.window.close();
} catch (e) { console.log(`FAIL hljs-api       throw: ${e.message}`); fail++; }

// 高亮路径 B：md 代码块必须真的输出 hljs token（不再只有 language- class 无着色）
try {
  const { w, dom } = makeDom('md');
  w.eval(fs.readFileSync(path.join(jsDir, 'md.js'), 'utf8'));
  const md = '# T\n\n```js\nconst x = 1;\n```';
  w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'data', payload: { kind: 'text', renderer: 'md', text: md, ext: '.md' }, meta: {} } }));
  await new Promise((r) => setTimeout(r, 60));
  const html = w.document.getElementById('uprev-md-content')?.innerHTML || '';
  const ok = html.includes('class="hljs') && html.includes('hljs-keyword');
  if (ok) { console.log('PASS md-highlight  代码块输出 hljs-keyword token'); pass++; }
  else { console.log(`FAIL md-highlight  html="${html.slice(0, 200)}"`); fail++; }
  dom.window.close();
} catch (e) { console.log(`FAIL md-highlight  throw: ${e.message}`); fail++; }

// 高亮路径 C：json 切「源码」视图必须带高亮 token
try {
  const { w, dom } = makeDom('json');
  w.eval(fs.readFileSync(path.join(jsDir, 'json.js'), 'utf8'));
  w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'data', payload: { kind: 'text', renderer: 'json', text: '{"a": 1, "ok": true}', ext: '.json' }, meta: {} } }));
  await new Promise((r) => setTimeout(r, 50));
  const sel = w.document.querySelector('#uprev-toolbar select');
  if (sel) { sel.value = 'source'; sel.dispatchEvent(new w.Event('change')); }
  await new Promise((r) => setTimeout(r, 30));
  const html = w.document.getElementById('uprev-root')?.innerHTML || '';
  const ok = html.includes('hljs-attr') && html.includes('hljs-number') && html.includes('hljs-literal');
  if (ok) { console.log('PASS json-source   源码视图带 JSON 高亮 token'); pass++; }
  else { console.log(`FAIL json-source   html="${html.slice(0, 200)}"`); fail++; }
  dom.window.close();
} catch (e) { console.log(`FAIL json-source   throw: ${e.message}`); fail++; }

// 额外路径 2：textlog 分片 append
try {
  const { w, dom } = makeDom('textlog');
  w.eval(fs.readFileSync(path.join(jsDir, 'textlog.js'), 'utf8'));
  w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'data', payload: samples.textlog, meta: {} } }));
  for (let i = 0; i < 3; i++) {
    w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'append', payload: { lines: [`INFO line ${i}`, 'ERROR \u001b[31mred\u001b[0m'], index: i, total: 3 }, meta: {} } }));
  }
  await new Promise((r) => setTimeout(r, 30));
  const status = w.document.getElementById('uprev-status')?.textContent || '';
  if (status.includes('6/6')) { console.log(`PASS textlog+ "${status.slice(0, 70)}"`); pass++; }
  else { console.log(`FAIL textlog+ status="${status}"`); fail++; }
  dom.window.close();
} catch (e) { console.log(`FAIL textlog+ throw: ${e.message}`); fail++; }

// 额外路径 2b：竞态回归——宿主在 renderer 加载前就下发 data/append（真实 webview 小文件必现），
// shell 必须缓冲并在 define() 后按序重放，否则 .log 面板空白。
try {
  const { w, dom } = makeDom('textlog');
  // 注意：此时尚未 eval textlog.js（renderer 未 define）
  w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'data', payload: samples.textlog, meta: {} } }));
  for (let i = 0; i < 3; i++) {
    w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'append', payload: { lines: [`INFO early ${i}`], index: i, total: 3 }, meta: {} } }));
  }
  // 模拟 renderer.js 延迟到达后才注册 handler
  w.eval(fs.readFileSync(path.join(jsDir, 'textlog.js'), 'utf8'));
  await new Promise((r) => setTimeout(r, 30));
  const status = w.document.getElementById('uprev-status')?.textContent || '';
  const body = w.document.getElementById('uprev-root')?.textContent || '';
  if (status.includes('3/3') && body.includes('INFO early')) { console.log(`PASS textlog-race 缓冲重放 "${status.slice(0, 60)}"`); pass++; }
  else { console.log(`FAIL textlog-race status="${status}" bodyHasEarly=${body.includes('INFO early')}`); fail++; }
  dom.window.close();
} catch (e) { console.log(`FAIL textlog-race throw: ${e.message}`); fail++; }

// 额外路径 2c：表格视图不得硬截断行数（旧实现 slice(0,5000) 导致 21054 行日志只显示 5000 行）
try {
  const N = 6000;
  const lines = Array.from({ length: N }, (_, i) => `10.0.0.${i % 255} - - [09/Dec/2026:21:35:36 +0800] "GET /a HTTP/1.1" 200 12 "ua one, ua two"`);
  const { w, dom } = makeDom('textlog');
  w.eval(fs.readFileSync(path.join(jsDir, 'textlog.js'), 'utf8'));
  w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'data', payload: { kind: 'textlog', ext: 'log', encoding: 'utf8', totalBytes: 100000, totalLines: N, isLog: true, sniff: 'table', truncated: false }, meta: {} } }));
  w.dispatchEvent(new w.MessageEvent('message', { data: { kind: 'append', payload: { lines, index: 0, total: 1 }, meta: {} } }));
  await new Promise((r) => setTimeout(r, 30));
  const btn = w.document.querySelector('#uprev-toolbar button[data-id="sniff"]');
  if (btn) btn.click();
  await new Promise((r) => setTimeout(r, 30));
  const heights = [...w.document.querySelectorAll('#uprev-root div')].map((d) => parseFloat(d.style.height) || 0);
  const maxH = Math.max(0, ...heights);
  const expected = N * 24; // VirtualGrid.rowH = 24
  if (maxH === expected) { console.log(`PASS textlog-table   表格覆盖全部 ${N} 行 (spacer=${maxH}px)`); pass++; }
  else { console.log(`FAIL textlog-table   spacer=${maxH}px expected=${expected}px (硬截断未修复?)`); fail++; }
  dom.window.close();
} catch (e) { console.log(`FAIL textlog-table   throw: ${e.message}`); fail++; }

// 额外路径 3：重型 chunk（docx/pptx/mmd）加载不抛异常（真实渲染需 VS Code webview 环境）
for (const type of ['docx', 'pptx', 'mmd']) {
  try {
    const { w, dom } = makeDom(type);
    w.eval(fs.readFileSync(path.join(jsDir, `${type}.js`), 'utf8'));
    const ok = !!w.UniPreview && (type !== 'mmd' || typeof w.UniPreviewMmd?.renderInto === 'function');
    console.log(`${ok ? 'PASS' : 'FAIL'} ${type}-load chunk 可加载`);
    ok ? pass++ : fail++;
    dom.window.close();
  } catch (e) { console.log(`FAIL ${type}-load throw: ${e.message}`); fail++; }
}

// ===== 解析器级测试：esbuild 内存编译 TS -> data: ESM 导入，零落盘 =====
async function loadTs(rel) {
  const r = await esbuild.build({ entryPoints: [rel], bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
  return import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].text).toString('base64'));
}
// 依赖 iconv-lite 的模块用 CJS 加载（ESM data: URI 下 dynamic require 不可用）
async function loadTsCjs(rel) {
  const r = await esbuild.build({ entryPoints: [rel], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const tmp = path.join(process.cwd(), '.smoke-tmp-' + rel.replace(/[\\/]/g, '_') + '.cjs');
  fs.writeFileSync(tmp, r.outputFiles[0].text);
  try { return nodeRequire(tmp); } finally { fs.unlinkSync(tmp); }
}
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? '  ' + detail : ''}`);
  ok ? pass++ : fail++;
}

try {
  const { parseEps } = await loadTs('src/parsers/epsParser.ts');
  const eps1 = `%!PS-Adobe-3.0 EPSF-3.0
%%BoundingBox: 0 0 200 100
%%EndComments
newpath
10 10 moveto 190 10 lineto 190 90 lineto 10 90 lineto closepath
0.8 0.2 0.2 setrgbcolor fill
newpath 20 20 moveto 180 80 lineto 0 0 0 setrgbcolor 2 setlinewidth stroke
/Helvetica findfont 12 scalefont setfont 30 50 moveto (Hello EPS) show
showpage
%%EOF`;
  const r1 = parseEps(Buffer.from(eps1, 'latin1'));
  check('eps-parser 基本绘图/文本', r1.commands >= 3 && r1.svg.includes('<path') && r1.svg.includes('Hello EPS') && r1.bbox[2] === 200, `commands=${r1.commands}`);

  const eps2 = `%!PS-Adobe-3.0 EPSF-3.0
%%BoundingBox: 0 0 100 100
/m {moveto} bind def
/l {lineto} bind def
gsave 2 scale newpath 10 10 m 40 40 l stroke grestore
%%EOF`;
  const r2 = parseEps(Buffer.from(eps2, 'latin1'));
  check('eps-parser 过程定义/CTM', r2.commands >= 1 && r2.svg.includes('stroke'), `commands=${r2.commands}`);

  const eps3 = `%!PS-Adobe-3.0 EPSF-3.0
%%BoundingBox: 0 0 4 4
%%BeginPreview: 4 4 1 1
F0
%%EndPreview
%%EOF`;
  const r3 = parseEps(Buffer.from(eps3, 'latin1'));
  check('eps-parser 位图预览降级', !!r3.preview && r3.preview.width === 4 && Buffer.from(r3.preview.data, 'base64').toString('ascii', 0, 2) === 'BM', `preview=${r3.preview?.data.length || 0}B`);
} catch (e) { check('eps-parser', false, e.message); }

try {
  const { parseIcon } = await loadTs('src/parsers/iconParser.ts');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
  const rPng = parseIcon(png, 'a.icon');
  check('icon-parser PNG 嗅探', rPng.format === 'png' && rPng.entries.length === 1 && rPng.entries[0].uri.startsWith('data:image/png'), `${rPng.entries[0]?.name}`);

  // 手工构造 2 尺寸 ICO（内嵌 PNG）
  const dir = Buffer.alloc(6 + 16 * 2);
  dir.writeUInt16LE(0, 0); dir.writeUInt16LE(1, 2); dir.writeUInt16LE(2, 4);
  for (let i = 0; i < 2; i++) {
    const o = 6 + i * 16;
    dir[o] = i === 0 ? 16 : 32; dir[o + 1] = i === 0 ? 16 : 32;
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(png.length, o + 8);
    dir.writeUInt32LE(dir.length + i * png.length, o + 12);
  }
  const ico = Buffer.concat([dir, png, png]);
  const rIco = parseIcon(ico, 'a.icon');
  check('icon-parser ICO 多尺寸目录', rIco.format === 'ico' && rIco.entries.length === 2 && rIco.entries.every((e) => e.uri.startsWith('data:image/png')), rIco.entries.map((e) => e.name).join('/'));

  const rSvg = parseIcon(Buffer.from('<svg viewBox="0 0 24 24"><script>alert(1)</script><circle r="10"/></svg>'), 'a.icon');
  check('icon-parser SVG 清洗', rSvg.format === 'svg' && !rSvg.source.includes('<script'), `warnings=${rSvg.warnings.length}`);

  const rJson = parseIcon(Buffer.from('{"icons":[{"name":"home"},{"name":"search"}]}'), 'a.icon');
  check('icon-parser JSON 图标集', rJson.format === 'json' && rJson.entries.length === 2, rJson.entries.map((e) => e.name).join('/'));
} catch (e) { check('icon-parser', false, e.message); }

try {
  const enc = await loadTsCjs('src/parsers/encoding.ts');
  const text = '中文ABC';
  const beBom = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]);
  const rBe = enc.decodeBytes(beBom, 'auto');
  check('encoding UTF-16BE BOM', rBe.encoding === 'utf16be' && rBe.text === text, `${rBe.encoding} "${rBe.text}"`);
  const beNoBom = Buffer.from(text, 'utf16le').swap16();
  const rBe2 = enc.decodeBytes(beNoBom, 'auto');
  check('encoding UTF-16BE 无BOM', rBe2.encoding === 'utf16be' && rBe2.text === text, `${rBe2.encoding}`);
  const leNoBom = Buffer.from(text, 'utf16le');
  const rLe = enc.decodeBytes(leNoBom, 'auto');
  check('encoding UTF-16LE 无BOM', rLe.encoding === 'utf16le' && rLe.text === text, `${rLe.encoding}`);
} catch (e) { check('encoding', false, e.message); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
