/**
 * EPS / PostScript 子集解析（补齐组 .eps/.epsf/.epsi）
 *
 * 纯离线只读降级渲染：把 EPS 的栈式绘图指令还原成 SVG，不依赖 GhostScript，
 * 不承诺像素级还原（文档 §8）。扩展宿主侧完成解析，webview 只收 SVG 字符串。
 *
 * 支持：DSC BoundingBox/HiResBoundingBox、过程定义(def/bind)、路径构造
 * （moveto/lineto/curveto/arc/closepath 及 r* 变体）、CTM（translate/scale/
 * rotate/concat）、gsave/grestore、颜色（gray/rgb/hsb/cmyk）、线型、
 * 基本文本 show、%%BeginPreview 1-bit 位图降级。
 */
export interface EpsPreview { data: string; width: number; height: number; depth: number }
export interface EpsData {
  kind: 'eps';
  svg: string;
  bbox: [number, number, number, number];
  commands: number;
  unsupported: string[];
  warnings: string[];
  preview?: EpsPreview;
}

type Tok =
  | { t: 'num'; v: number }
  | { t: 'name'; v: string }
  | { t: 'lit'; v: string }
  | { t: 'str'; v: string }
  | { t: 'hex'; v: string }
  | { t: 'proc'; v: Tok[] }
  | { t: 'arr'; v: Tok[] }
  | { t: '<<' } | { t: '>>' };

type Val = number | string | boolean | null | { lit: string } | { proc: Tok[] } | Val[] | Map<string, Val> | { font: string; size: number };

const isDelim = (c: string) => /[\s()<>\[\]{}\/%]/.test(c);

class Reader {
  constructor(private s: string, public i = 0) {}
  parse(stop?: string): Tok[] {
    const out: Tok[] = [];
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (stop && c === stop) { this.i++; return out; }
      if (/\s/.test(c)) { this.i++; continue; }
      if (c === '%') { while (this.i < this.s.length && this.s[this.i] !== '\n') this.i++; continue; }
      if (c === '(') {
        let str = '', depth = 1; this.i++;
        while (this.i < this.s.length && depth > 0) {
          const ch = this.s[this.i++];
          if (ch === '\\') {
            const n = this.s[this.i++];
            str += n === 'n' ? '\n' : n === 'r' ? '\r' : n === 't' ? '\t' : n === undefined ? '' : n;
          } else if (ch === '(') { depth++; str += ch; }
          else if (ch === ')') { depth--; if (depth > 0) str += ch; }
          else str += ch;
        }
        out.push({ t: 'str', v: str }); continue;
      }
      if (c === '{') { this.i++; out.push({ t: 'proc', v: this.parse('}') }); continue; }
      if (c === '[') { this.i++; out.push({ t: 'arr', v: this.parse(']') }); continue; }
      if (c === '}' || c === ']') { this.i++; continue; }
      if (c === '<' && this.s[this.i + 1] === '<') { this.i += 2; out.push({ t: '<<' }); continue; }
      if (c === '>' && this.s[this.i + 1] === '>') { this.i += 2; out.push({ t: '>>' }); continue; }
      if (c === '<') {
        this.i++;
        let h = '';
        while (this.i < this.s.length && this.s[this.i] !== '>') { if (!/\s/.test(this.s[this.i])) h += this.s[this.i]; this.i++; }
        this.i++;
        out.push({ t: 'hex', v: h }); continue;
      }
      if (c === '/') {
        this.i++;
        let n = '';
        while (this.i < this.s.length && !isDelim(this.s[this.i])) n += this.s[this.i++];
        out.push({ t: 'lit', v: n }); continue;
      }
      // 数字
      const rest = this.s.slice(this.i, this.i + 40);
      const num = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
      if (num) { this.i += num[0].length; out.push({ t: 'num', v: Number(num[0]) }); continue; }
      // 名字
      let n = '';
      while (this.i < this.s.length && !isDelim(this.s[this.i])) n += this.s[this.i++];
      if (n) { out.push({ t: 'name', v: n }); continue; }
      this.i++;
    }
    return out;
  }
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function mul(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[1] * m2[2], m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2], m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4], m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}
function tp(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}
function scaleOf(m: Matrix): number { return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1; }
const f3 = (n: number) => (Number.isFinite(n) ? Number(n.toFixed(3)) : 0);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function rgbHex(r: number, g: number, b: number): string {
  const c = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

interface GState {
  ctm: Matrix;
  path: string[];
  color: string;
  lineWidth: number;
  dash: number[] | null;
  cap: number; join: number; miter: number;
  font: { font: string; size: number };
  clipId: string | null;
}

function newState(): GState {
  return { ctm: [...IDENTITY], path: [], color: '#000000', lineWidth: 1, dash: null, cap: 0, join: 0, miter: 10, font: { font: 'Helvetica', size: 12 }, clipId: null };
}
function cloneState(s: GState): GState {
  return { ...s, ctm: [...s.ctm], path: [...s.path], dash: s.dash ? [...s.dash] : null, font: { ...s.font } };
}

class Interpreter {
  stack: Val[] = [];
  dicts: Array<Map<string, Val>> = [new Map()];
  gs = newState();
  gstack: GState[] = [];
  out: string[] = [];
  defs: string[] = [];
  commands = 0;
  unsupported = new Set<string>();
  private clipSeq = 0;
  private cx = 0; private cy = 0; private sx = 0; private sy = 0;
  private markDepth = 0;

  pop(): Val { return this.stack.pop() ?? 0; }
  num(): number { const v = this.pop(); return typeof v === 'number' ? v : Number(v) || 0; }
  arr(): Val[] { const v = this.pop(); return Array.isArray(v) ? v : []; }

  private concat(m: Matrix) { this.gs.ctm = mul(m, this.gs.ctm); }
  private pt(x: number, y: number): string { const [a, b] = tp(this.gs.ctm, x, y); this.cx = x; this.cy = y; return `${f3(a)} ${f3(b)}`; }
  private setStart(x: number, y: number) { this.sx = x; this.sy = y; }

  private arc(x: number, y: number, r: number, a1: number, a2: number, negative: boolean) {
    let start = a1, end = a2;
    if (negative) { if (start - end >= 360) end = start - 360; else { while (start < end) end -= 360; } }
    else { if (end - start >= 360) end = start + 360; else { while (end < start) end += 360; } }
    const total = end - start;
    const seg = Math.max(1, Math.ceil(Math.abs(total) / 90));
    const step = total / seg;
    let last: number[] = [x + r * Math.cos(start * Math.PI / 180), y + r * Math.sin(start * Math.PI / 180)];
    for (let i = 0; i < seg; i++) {
      const t0 = (start + i * step) * Math.PI / 180;
      const t1 = (start + (i + 1) * step) * Math.PI / 180;
      const k = 4 / 3 * Math.tan((t1 - t0) / 4);
      const p0 = [x + r * Math.cos(t0), y + r * Math.sin(t0)];
      const p3 = [x + r * Math.cos(t1), y + r * Math.sin(t1)];
      const c1 = [p0[0] - k * r * Math.sin(t0), p0[1] + k * r * Math.cos(t0)];
      const c2 = [p3[0] + k * r * Math.sin(t1), p3[1] - k * r * Math.cos(t1)];
      if (i === 0 && this.gs.path.length === 0) this.gs.path.push(`M ${this.pt(p0[0], p0[1])}`);
      else if (i === 0) this.gs.path.push(`L ${this.pt(p0[0], p0[1])}`);
      this.gs.path.push(`C ${this.pt(c1[0], c1[1])} ${this.pt(c2[0], c2[1])} ${this.pt(p3[0], p3[1])}`);
      last = p3;
    }
    this.setStart(last[0], last[1]);
  }

  private emitPath(kind: 'stroke' | 'fill' | 'eofill' | 'clip') {
    const d = this.gs.path.join(' ');
    if (!d) return;
    if (kind === 'clip') {
      const id = `uprev-eps-clip-${++this.clipSeq}`;
      this.defs.push(`<clipPath id="${id}"><path d="${d}"/></clipPath>`);
      this.gs.clipId = id;
      return;
    }
    const clip = this.gs.clipId ? ` clip-path="url(#${this.gs.clipId})"` : '';
    const dash = this.gs.dash?.length ? ` stroke-dasharray="${this.gs.dash.map((v) => f3(v * scaleOf(this.gs.ctm))).join(' ')}"` : '';
    if (kind === 'stroke') {
      this.out.push(`<path d="${d}" fill="none" stroke="${this.gs.color}" stroke-width="${f3(this.gs.lineWidth * scaleOf(this.gs.ctm))}" stroke-linecap="${['butt', 'round', 'square'][this.gs.cap] || 'butt'}" stroke-linejoin="${['miter', 'round', 'bevel'][this.gs.join] || 'miter'}" stroke-miterlimit="${this.gs.miter}"${dash}${clip}/>`);
    } else {
      this.out.push(`<path d="${d}" fill="${this.gs.color}" fill-rule="${kind === 'eofill' ? 'evenodd' : 'nonzero'}"${clip}/>`);
    }
    this.commands++;
  }

  exec(toks: Tok[]) { for (const t of toks) this.step(t); }

  private step(t: Tok) {
    switch (t.t) {
      case 'num': this.stack.push(t.v); return;
      case 'str': case 'hex': this.stack.push(t.v); return;
      case 'lit': this.stack.push({ lit: t.v }); return;
      case 'proc': this.stack.push({ proc: t.v }); return;
      case '<<': this.stack.push(new Map<string, Val>()); return;
      case '>>': {
        // 把 << 之后压入的键值配对填入字典
        const items: Val[] = [];
        while (this.stack.length && !(this.stack[this.stack.length - 1] instanceof Map)) items.unshift(this.stack.pop() as Val);
        const dict = this.stack.pop() as Map<string, Val> | undefined;
        if (dict instanceof Map) {
          for (let i = 0; i + 1 < items.length; i += 2) {
            const k = items[i]; const key = typeof k === 'object' && k !== null && 'lit' in k ? (k as { lit: string }).lit : String(k);
            dict.set(key, items[i + 1]);
          }
          this.stack.push(dict);
        }
        return;
      }
      case 'arr': {
        // 数组内容按字面求值，遇到名字则查字典/内置后取栈顶
        const vals: Val[] = [];
        for (const sub of t.v) {
          if (sub.t === 'num' || sub.t === 'str' || sub.t === 'hex' || sub.t === 'lit') { this.step(sub); vals.push(this.pop()); }
          else if (sub.t === 'name') {
            const found = this.lookup(sub.v);
            if (found !== undefined) vals.push(found);
            else if (this.isOp(sub.v)) { this.op(sub.v); if (this.stack.length) vals.push(this.pop()); }
            else vals.push(sub.v);
          }
        }
        this.stack.push(vals); return;
      }
      case 'name': {
        const v = this.lookup(t.v);
        if (v !== undefined) {
          if (typeof v === 'object' && v !== null && 'proc' in v) this.exec((v as { proc: Tok[] }).proc);
          else this.stack.push(v);
          return;
        }
        if (this.isOp(t.v)) { this.op(t.v); return; }
        this.unsupported.add(t.v);
        return;
      }
    }
  }

  private lookup(n: string): Val | undefined {
    for (let i = this.dicts.length - 1; i >= 0; i--) if (this.dicts[i].has(n)) return this.dicts[i].get(n);
    if (n === 'true') return true;
    if (n === 'false') return false;
    if (n === 'null') return null;
    return undefined;
  }

  private isOp(n: string): boolean { return OPS.has(n); }

  private op(n: string) {
    const S = this.stack;
    switch (n) {
      // ---- 栈 ----
      case 'pop': this.pop(); break;
      case 'dup': { const v = this.pop(); S.push(v, v); break; }
      case 'exch': { const a = this.pop(), b = this.pop(); S.push(a, b); break; }
      case 'copy': { const c = this.num(); if (typeof c === 'number') { const n2 = Math.min(Math.floor(c), S.length); const part = S.slice(-n2); S.push(...part); } break; }
      case 'index': { const i = this.num(); S.push(S[S.length - 1 - i] ?? 0); break; }
      case 'roll': { const j = this.num(), k = this.num(); if (k > 0 && j > 0) { const part = S.splice(-k); const shift = ((j % k) + k) % k; S.push(...part.slice(k - shift), ...part.slice(0, k - shift)); } break; }
      case 'clear': S.length = 0; break;
      case 'count': S.push(S.length); break;
      case 'mark': this.markDepth++; break;
      case 'cleartomark': this.markDepth = 0; break;
      // ---- 算术 ----
      case 'add': { const b = this.num(), a = this.num(); S.push(a + b); break; }
      case 'sub': { const b = this.num(), a = this.num(); S.push(a - b); break; }
      case 'mul': { const b = this.num(), a = this.num(); S.push(a * b); break; }
      case 'div': { const b = this.num(), a = this.num(); S.push(b ? a / b : 0); break; }
      case 'idiv': { const b = this.num(), a = this.num(); S.push(b ? Math.trunc(a / b) : 0); break; }
      case 'mod': { const b = this.num(), a = this.num(); S.push(b ? a % b : 0); break; }
      case 'neg': S.push(-this.num()); break;
      case 'abs': S.push(Math.abs(this.num())); break;
      case 'ceiling': S.push(Math.ceil(this.num())); break;
      case 'floor': S.push(Math.floor(this.num())); break;
      case 'round': S.push(Math.round(this.num())); break;
      case 'truncate': S.push(Math.trunc(this.num())); break;
      case 'sqrt': S.push(Math.sqrt(Math.abs(this.num()))); break;
      case 'cos': S.push(Math.cos(this.num() * Math.PI / 180)); break;
      case 'sin': S.push(Math.sin(this.num() * Math.PI / 180)); break;
      case 'atan': { const x = this.num(), y = this.num(); S.push(Math.atan2(y, x) * 180 / Math.PI); break; }
      case 'cvi': S.push(Math.trunc(this.num())); break;
      case 'eq': { const b = this.pop(), a = this.pop(); S.push(a === b); break; }
      case 'ne': { const b = this.pop(), a = this.pop(); S.push(a !== b); break; }
      // ---- 字典 / 过程 ----
      case 'dict': { this.num(); S.push(new Map<string, Val>()); break; }
      case 'begin': { const d = this.pop(); this.dicts.push(d instanceof Map ? d : new Map()); break; }
      case 'end': if (this.dicts.length > 1) this.dicts.pop(); break;
      case 'currentdict': case 'userdict': S.push(this.dicts[0]); break;
      case 'def': {
        const v = this.pop(), k = this.pop();
        const key = typeof k === 'object' && k !== null && 'lit' in k ? (k as { lit: string }).lit : String(k);
        this.dicts[this.dicts.length - 1].set(key, v); break;
      }
      case 'load': {
        const k = this.pop();
        const key = typeof k === 'object' && k !== null && 'lit' in k ? (k as { lit: string }).lit : String(k);
        S.push(this.lookup(key) ?? 0); break;
      }
      case 'put': { const v = this.pop(), k = this.pop(), d = this.pop(); if (d instanceof Map) d.set(String(k), v); break; }
      case 'get': { const k = this.pop(), d = this.pop(); S.push(d instanceof Map ? (d.get(String(k)) ?? 0) : 0); break; }
      case 'known': { const k = this.pop(), d = this.pop(); S.push(d instanceof Map && d.has(String(k))); this.pop(); break; }
      case 'where': { const k = this.pop(); S.push(this.lookup(String(k)) !== undefined, true); break; }
      case 'length': { const v = this.pop(); S.push(Array.isArray(v) ? v.length : v instanceof Map ? v.size : typeof v === 'string' ? v.length : 0); break; }
      case 'maxlength': { this.pop(); S.push(1000); break; }
      case 'bind': case 'readonly': case 'executeonly': case 'noaccess': break;
      case 'if': { const p = this.pop(), b = this.pop(); if (b && typeof p === 'object' && p !== null && 'proc' in p) this.exec((p as { proc: Tok[] }).proc); break; }
      case 'ifelse': { const p2 = this.pop(), p1 = this.pop(), b = this.pop(); const p = b ? p1 : p2; if (typeof p === 'object' && p !== null && 'proc' in p) this.exec((p as { proc: Tok[] }).proc); break; }
      case 'repeat': { const p = this.pop(), c = this.num(); if (typeof p === 'object' && p !== null && 'proc' in p) for (let i = 0; i < Math.min(c, 10000); i++) this.exec((p as { proc: Tok[] }).proc); break; }
      case 'for': {
        const p = this.pop(), lim = this.num(), inc = this.num(), init = this.num();
        if (typeof p === 'object' && p !== null && 'proc' in p && inc !== 0) {
          let guard = 0;
          for (let v = init; inc > 0 ? v <= lim : v >= lim; v += inc) { S.push(v); this.exec((p as { proc: Tok[] }).proc); if (++guard > 10000) break; }
        }
        break;
      }
      // ---- 路径 ----
      case 'newpath': this.gs.path = []; break;
      case 'initgraphics': this.gs = newState(); break;
      case 'moveto': { const y = this.num(), x = this.num(); this.gs.path.push(`M ${this.pt(x, y)}`); this.setStart(x, y); break; }
      case 'rmoveto': { const dy = this.num(), dx = this.num(); this.gs.path.push(`M ${this.pt(this.cx + dx, this.cy + dy)}`); this.setStart(this.cx + dx, this.cy + dy); break; }
      case 'lineto': { const y = this.num(), x = this.num(); this.gs.path.push(`L ${this.pt(x, y)}`); break; }
      case 'rlineto': { const dy = this.num(), dx = this.num(); this.gs.path.push(`L ${this.pt(this.cx + dx, this.cy + dy)}`); break; }
      case 'curveto': {
        const y3 = this.num(), x3 = this.num(), y2 = this.num(), x2 = this.num(), y1 = this.num(), x1 = this.num();
        this.gs.path.push(`C ${this.pt(x1, y1)} ${this.pt(x2, y2)} ${this.pt(x3, y3)}`); break;
      }
      case 'rcurveto': {
        const dy3 = this.num(), dx3 = this.num(), dy2 = this.num(), dx2 = this.num(), dy1 = this.num(), dx1 = this.num();
        this.gs.path.push(`C ${this.pt(this.cx + dx1, this.cy + dy1)} ${this.pt(this.cx + dx2, this.cy + dy2)} ${this.pt(this.cx + dx3, this.cy + dy3)}`); break;
      }
      case 'closepath': this.gs.path.push('Z'); this.cx = this.sx; this.cy = this.sy; break;
      case 'currentpoint': S.push(this.cx, this.cy); break;
      case 'arc': { const a2 = this.num(), a1 = this.num(), r = this.num(), y = this.num(), x = this.num(); this.arc(x, y, r, a1, a2, false); break; }
      case 'arcn': { const a2 = this.num(), a1 = this.num(), r = this.num(), y = this.num(), x = this.num(); this.arc(x, y, r, a1, a2, true); break; }
      // ---- 绘制 ----
      case 'stroke': this.emitPath('stroke'); this.gs.path = []; break;
      case 'fill': this.emitPath('fill'); this.gs.path = []; break;
      case 'eofill': this.emitPath('eofill'); this.gs.path = []; break;
      case 'clip': this.emitPath('clip'); this.gs.path = []; break;
      case 'rectfill': case 'rectstroke': {
        const h = this.num(), w = this.num(), y = this.num(), x = this.num();
        this.gs.path = [`M ${this.pt(x, y)}`, `L ${this.pt(x + w, y)}`, `L ${this.pt(x + w, y + h)}`, `L ${this.pt(x, y + h)}`, 'Z'];
        this.emitPath(n === 'rectfill' ? 'fill' : 'stroke'); this.gs.path = []; break;
      }
      case 'showpage': case 'erasepage': case 'nulldevice': case 'initmatrix': break;
      // ---- 图形状态 ----
      case 'gsave': this.gstack.push(cloneState(this.gs)); break;
      case 'grestore': if (this.gstack.length) this.gs = this.gstack.pop() as GState; break;
      case 'setlinewidth': this.gs.lineWidth = this.num(); break;
      case 'setlinecap': this.gs.cap = this.num(); break;
      case 'setlinejoin': this.gs.join = this.num(); break;
      case 'setmiterlimit': this.gs.miter = this.num(); break;
      case 'setdash': { this.num(); this.gs.dash = this.arr().map(Number); break; }
      case 'setgray': { const g = this.num(); this.gs.color = rgbHex(g, g, g); break; }
      case 'setrgbcolor': { const b = this.num(), g = this.num(), r = this.num(); this.gs.color = rgbHex(r, g, b); break; }
      case 'sethsbcolor': {
        const b = this.num(), s = this.num(), h = this.num() * 6;
        const i = Math.floor(h) % 6, f = h - Math.floor(h);
        const p = b * (1 - s), q = b * (1 - f * s), t = b * (1 - (1 - f) * s);
        const rgb: Array<[number, number, number]> = [[b, t, p], [q, b, p], [p, b, t], [p, q, b], [t, p, b], [b, p, q]];
        this.gs.color = rgbHex(...(rgb[i] || [0, 0, 0])); break;
      }
      case 'setcmykcolor': { const k = this.num(), y = this.num(), m = this.num(), c = this.num(); this.gs.color = rgbHex((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)); break; }
      // ---- CTM ----
      case 'translate': { const ty = this.num(), tx = this.num(); this.concat([1, 0, 0, 1, tx, ty]); break; }
      case 'scale': { const sy = this.num(), sx = this.num(); this.concat([sx, 0, 0, sy, 0, 0]); break; }
      case 'rotate': { const a = this.num() * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); this.concat([c, s, -s, c, 0, 0]); break; }
      case 'concat': { const m = this.arr().map(Number); if (m.length === 6) this.concat(m as Matrix); break; }
      case 'setmatrix': { const m = this.arr().map(Number); if (m.length === 6) this.gs.ctm = m as Matrix; break; }
      case 'matrix': case 'currentmatrix': case 'defaultmatrix': S.push([...IDENTITY]); break;
      case 'transform': { const y = this.num(), x = this.num(); const [a, b] = tp(this.gs.ctm, x, y); S.push(a, b); break; }
      // ---- 字体 / 文本 ----
      case 'findfont': { const v = this.pop(); S.push({ font: typeof v === 'object' && v !== null && 'lit' in v ? (v as { lit: string }).lit : String(v), size: 12 }); break; }
      case 'scalefont': { const sz = this.num(), f = this.pop(); S.push(typeof f === 'object' && f !== null && 'font' in f ? { font: (f as { font: string }).font, size: sz } : { font: 'Helvetica', size: sz }); break; }
      case 'makefont': { this.pop(); break; }
      case 'setfont': { const f = this.pop(); if (typeof f === 'object' && f !== null && 'font' in f) this.gs.font = f as { font: string; size: number }; break; }
      case 'show': {
        const s = String(this.pop());
        const sz = this.gs.font.size * scaleOf(this.gs.ctm);
        const [x, y] = tp(this.gs.ctm, this.cx, this.cy);
        this.out.push(`<text transform="translate(${f3(x)},${f3(y)}) scale(1,-1)" font-size="${f3(sz)}" font-family="${esc(this.gs.font.font)}, sans-serif" fill="${this.gs.color}">${esc(s)}</text>`);
        this.commands++; break;
      }
      case 'stringwidth': { this.pop(); S.push(0, 0); break; }
      case 'charpath': { this.pop(); this.pop(); break; }
      // ---- 容错 no-op ----
      case 'setcolorspace': case 'setcolor': case 'setoverprint': case 'sethalftone':
      case 'setscreen': case 'settransfer': case 'setflat': case 'setstrokeadjust':
      case 'save': case 'restore': case 'stop': case 'stopped': case 'exit':
      case 'loop': case 'countexecstack': case 'execstack': case 'type':
      case 'cvs': case 'cvn': case 'cvlit': case 'currentfile': case 'flushfile':
      case 'aload': case 'astore': case 'getinterval': case 'putinterval':
      case 'setpagedevice': case 'currentpagedevice': case 'setgstate': case 'currentgstate':
      case 'pstack': case 'print': case '=': case '==': case 'exec':
        break;
      default: this.unsupported.add(n);
    }
  }
}

const OPS = new Set([
  'pop','dup','exch','copy','index','roll','clear','count','mark','cleartomark',
  'add','sub','mul','div','idiv','mod','neg','abs','ceiling','floor','round','truncate','sqrt','cos','sin','atan','cvi','eq','ne',
  'dict','begin','end','currentdict','userdict','def','load','put','get','known','where','length','maxlength',
  'bind','readonly','executeonly','noaccess','if','ifelse','repeat','for','exec',
  'newpath','initgraphics','moveto','rmoveto','lineto','rlineto','curveto','rcurveto','closepath','currentpoint','arc','arcn',
  'stroke','fill','eofill','clip','rectfill','rectstroke','showpage','erasepage','nulldevice','initmatrix',
  'gsave','grestore','setlinewidth','setlinecap','setlinejoin','setmiterlimit','setdash',
  'setgray','setrgbcolor','sethsbcolor','setcmykcolor',
  'translate','scale','rotate','concat','setmatrix','matrix','currentmatrix','defaultmatrix','transform','dtransform','itransform',
  'findfont','scalefont','makefont','setfont','show','stringwidth','charpath',
  'setcolorspace','setcolor','setoverprint','sethalftone','setscreen','settransfer','setflat','setstrokeadjust',
  'save','restore','stop','stopped','exit','loop','countexecstack','execstack','type','cvs','cvn','cvlit',
  'currentfile','flushfile','aload','astore','getinterval','putinterval','setpagedevice','currentpagedevice',
  'setgstate','currentgstate','pstack','print','=','==',
]);

/** %%BeginPreview 的 1-bit hex 位图 -> 1bpp BMP base64（webview 走 data:，CSP 允许） */
function previewBmp(hex: string, w: number, h: number, depth: number): string | undefined {
  if (depth !== 1 || w <= 0 || h <= 0 || w > 4096 || h > 4096) return undefined;
  const bytes = Buffer.from(hex.replace(/[^0-9a-fA-F]/g, ''), 'hex');
  const srcRow = Math.ceil(w / 8);
  const dstRow = Math.ceil(w / 32) * 4;
  const pixels = Buffer.alloc(dstRow * h, 0);
  for (let y = 0; y < h; y++) {
    // BMP 底向上，EPS preview 顶向下
    const sy = Math.min(h - 1, y);
    const src = bytes.subarray(sy * srcRow, sy * srcRow + srcRow);
    const dst = pixels.subarray((h - 1 - y) * dstRow, (h - y) * dstRow);
    src.copy(dst, 0, 0, Math.min(srcRow, dstRow));
  }
  const size = 14 + 40 + 8 + pixels.length;
  const out = Buffer.alloc(size);
  out.write('BM', 0); out.writeUInt32LE(size, 2); out.writeUInt32LE(62, 10);
  out.writeUInt32LE(40, 14); out.writeInt32LE(w, 18); out.writeInt32LE(h, 22);
  out.writeUInt16LE(1, 26); out.writeUInt16LE(1, 28); out.writeUInt32LE(0, 30);
  out.writeUInt32LE(pixels.length, 34); out.writeUInt32LE(2, 46); out.writeUInt32LE(2, 50);
  // 调色板：索引 0 = 白，索引 1 = 黑（EPS preview 置 1 为墨点）
  out.set([255, 255, 255, 0, 0, 0, 0, 0], 54);
  pixels.copy(out, 62);
  return out.toString('base64');
}

function readBBox(text: string): [number, number, number, number] | undefined {
  const hires = /%%HiResBoundingBox:\s*([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)/.exec(text);
  const bb = /%%BoundingBox:\s*([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)/.exec(text);
  const m = hires || bb;
  if (!m) return undefined;
  const [x, y, ux, uy] = m.slice(1, 5).map(Number);
  return [x, y, Math.max(1, ux - x), Math.max(1, uy - y)];
}

function readPreview(text: string): EpsPreview | undefined {
  const m = /%%BeginPreview:\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)[^\n]*\n([\s\S]*?)%%EndPreview/.exec(text);
  if (!m) return undefined;
  const w = Number(m[1]), h = Number(m[2]), depth = Number(m[3]);
  const data = previewBmp(m[5], w, h, depth);
  return data ? { data, width: w, height: h, depth } : undefined;
}

export function parseEps(buf: Buffer): EpsData {
  // PostScript 是字节流，按 latin1 解码避免 UTF-8 破坏高位字符
  const text = buf.toString('latin1');
  const warnings: string[] = [];
  const bbox = readBBox(text) || [0, 0, 612, 792];
  if (!readBBox(text)) warnings.push('缺少 DSC BoundingBox，已按 Letter (612×792) 推定画布');
  const preview = readPreview(text);

  // 跳过 DSC 头与预览位图段，避免 hex 数据被当作 PostScript token
  const body = text.replace(/%%BeginPreview:[\s\S]*?%%EndPreview/g, '');
  const interp = new Interpreter();
  try {
    const toks = new Reader(body).parse();
    interp.exec(toks);
  } catch (e) {
    warnings.push(`解析中断：${e instanceof Error ? e.message : String(e)}`);
  }

  const unsupported = [...interp.unsupported].slice(0, 40);
  if (unsupported.length) warnings.push(`未支持的操作符（已容错跳过）：${unsupported.join(' ')}`);
  if (interp.commands === 0 && !preview) warnings.push('未解析出绘图指令，可能使用了 EPS 之外的 PostScript 特性或压缩字体');

  const [x, y, w, h] = bbox;
  // PostScript y 向上、SVG y 向下：viewBox 取负区间，内容整体 scale(1,-1)
  const vb = `${f3(x)} ${f3(-(y + h))} ${f3(w)} ${f3(h)}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${f3(w)}" height="${f3(h)}">`
    + (interp.defs.length ? `<defs>${interp.defs.join('')}</defs>` : '')
    + '<g transform="scale(1,-1)">'
    + interp.out.join('')
    + '</g></svg>';

  return {
    kind: 'eps', svg, bbox: [x, y, w, h], commands: interp.commands,
    unsupported, warnings, preview,
  };
}
