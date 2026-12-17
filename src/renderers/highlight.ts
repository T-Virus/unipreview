/**
 * 共享语法高亮 chunk —— 不作为主 renderer，仅通过 U.loadChunk('highlight') 懒加载。
 * 挂 window.UniPreviewHighlight 供 md/svg/html/json 复用，避免把 highlight.js
 * 打进每个 renderer chunk（满足 NFR「按 type 懒加载」与 vsix 体积约束）。
 */
import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import json from 'highlight.js/lib/languages/json';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import python from 'highlight.js/lib/languages/python';
import java from 'highlight.js/lib/languages/java';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import php from 'highlight.js/lib/languages/php';
import ruby from 'highlight.js/lib/languages/ruby';
import bash from 'highlight.js/lib/languages/bash';
import sql from 'highlight.js/lib/languages/sql';
import yaml from 'highlight.js/lib/languages/yaml';
import markdown from 'highlight.js/lib/languages/markdown';
import ini from 'highlight.js/lib/languages/ini';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import plaintext from 'highlight.js/lib/languages/plaintext';

hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('css', css);
hljs.registerLanguage('python', python);
hljs.registerLanguage('java', java);
hljs.registerLanguage('c', c);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('csharp', csharp);
hljs.registerLanguage('go', go);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('php', php);
hljs.registerLanguage('ruby', ruby);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('ini', ini);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('plaintext', plaintext);

const ALIAS: Record<string, string> = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', node: 'javascript',
  ts: 'typescript', tsx: 'typescript',
  json: 'json', jsonc: 'json', jsonl: 'json',
  html: 'xml', htm: 'xml', xhtml: 'xml', svg: 'xml', xml: 'xml', vue: 'xml',
  css: 'css', scss: 'css', less: 'css',
  py: 'python', python: 'python',
  java: 'java', c: 'c', h: 'c',
  cpp: 'cpp', 'c++': 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp',
  cs: 'csharp', csharp: 'csharp',
  go: 'go', golang: 'go', rs: 'rust', rust: 'rust',
  php: 'php', rb: 'ruby', ruby: 'ruby',
  sh: 'bash', bash: 'bash', zsh: 'bash', shell: 'bash', console: 'bash',
  sql: 'sql', yml: 'yaml', yaml: 'yaml',
  md: 'markdown', markdown: 'markdown',
  ini: 'ini', conf: 'ini', config: 'ini', properties: 'ini',
  diff: 'diff', patch: 'diff',
  dockerfile: 'dockerfile',
  text: 'plaintext', txt: 'plaintext', log: 'plaintext', plain: 'plaintext',
};

function normalize(lang: string): string {
  const l = (lang || '').toLowerCase().trim().split(/\s/)[0];
  return ALIAS[l] || (hljs.getLanguage(l) ? l : 'plaintext');
}

/** 导出独立 HTML 时内联的亮色 token 配色（脱离 VS Code，浏览器打开为亮底） */
const EXPORT_THEME_CSS = `.hljs{color:#24292e}.hljs-comment,.hljs-quote{color:#6a737d;font-style:italic}
.hljs-keyword,.hljs-selector-tag,.hljs-literal,.hljs-type,.hljs-name{color:#d73a49}
.hljs-string,.hljs-regexp,.hljs-addition,.hljs-attribute{color:#032f62}
.hljs-number,.hljs-symbol,.hljs-bullet,.hljs-meta{color:#005cc5}
.hljs-title,.hljs-title.class_,.hljs-title.function_,.hljs-built_in{color:#6f42c1}
.hljs-variable,.hljs-template-variable,.hljs-attr,.hljs-params{color:#e36209}
.hljs-tag{color:#22863a}.hljs-deletion{color:#b31d28}.hljs-emphasis{font-style:italic}.hljs-strong{font-weight:600}`;

export interface HighlightApi {
  highlight(code: string, lang: string): string;
  supports(lang: string): boolean;
  themeCss(): string;
}

const api: HighlightApi = {
  highlight(code: string, lang: string): string {
    const l = normalize(lang);
    try {
      return hljs.highlight(code, { language: l, ignoreIllegals: true }).value;
    } catch {
      return hljs.highlight(code, { language: 'plaintext', ignoreIllegals: true }).value;
    }
  },
  supports(lang: string): boolean { return normalize(lang) !== 'plaintext'; },
  themeCss: () => EXPORT_THEME_CSS,
};

declare global {
  interface Window { UniPreviewHighlight?: HighlightApi }
}
window.UniPreviewHighlight = api;
