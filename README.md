# UniPreview · 统一资源预览

一个 VS Code 插件统一承载 20+ 种项目资源预览：**内置已有做增强（不抢默认），内置没有从零补齐（直接接管）**。全部纯前端离线渲染，库打包进 vsix，零网络请求。

## 核心原则

| 现状 | 策略 | 落地 |
| --- | --- | --- |
| 内置已有 | 增强优先，不抢默认 | `priority: option` 或命令式（不注册 customEditor） |
| 内置没有 | 从零支持，直接接管 | `priority: default` |

## 格式矩阵

| 格式 | 策略 | 渲染实现 | viewType |
| --- | --- | --- | --- |
| `.docx` | 补齐 default | docx-preview，分页/大纲/缩放/导出 HTML | `uPrev.docx` |
| `.xlsx/.xlsm` | 补齐 default | SheetJS + 虚拟表格，多 Sheet/公式栏/冻结表头 | `uPrev.sheet` |
| `.csv/.tsv` | 补齐 default | 复用表格渲染器，分隔符自动识别，UTF-8/GBK/ShiftJIS | `uPrev.sheet` |
| `.pptx` | 补齐 default | pptx-preview，幻灯片列表/←→ 导航/缩放/缩略图 | `uPrev.pptx` |
| `.mermaid/.mmd` | 补齐 default | mermaid.js，实时预览/导出 SVG·PNG/主题跟随 | `uPrev.mmd` |
| `.drawio/.dio` | 补齐 default | mxGraphModel → SVG，缩放/图层/导出（不内嵌编辑器） | `uPrev.drawio` |
| `.eps/.epsf/.epsi` | 补齐 default | 内置 PostScript 子集解释器 → SVG（离线，不依赖 GhostScript）；BoundingBox/过程定义/CTM/颜色/文本，位图预览降级 | `uPrev.eps` |
| `.icon` | 补齐 default | 内容嗅探：ICO/CUR 多尺寸目录、位图、SVG、JSON 图标集、纯文本；多尺寸切换/棋盘格/像素网格 | `uPrev.icon` |
| `.md/.markdown` | 增强 option | marked + DOMPurify + mermaid + katex + TOC + 相对图 | `uPrev.md` |
| `.html/.htm` | 增强 option | 沙箱 iframe（srcdoc），相对资源/控制台错误提示 | `uPrev.html` |
| `.svg` | 增强 option | `img(asWebviewUri)` + 源码切换/缩放/转 PNG | `uPrev.svg` |
| `.json/.jsonc/.yaml/.yml/.jsonl` | 增强 option | js-yaml + 树形折叠 + JSON→表格 + JSONL 表格化 | `uPrev.json` |
| `.pdf` | 兜底 option | ≥1.149 让内置；<1.149 用 pdf.js | `uPrev.pdf` |
| 图片（png/jpg/webp/gif/bmp/ico） | 命令式，不抢 | 棋盘格/像素网格/尺寸/EXIF | `uPrev.inspectImage` |
| `.txt/.log` | 命令式，不抢 | 虚拟滚动 + 日志级别/ANSI 高亮 + 编码嗅探 + follow | `uPrev.openTextPreview` |
| `.ipynb` | 不碰 | — | — |

## 架构

```
src/
  extension.ts            # 激活、注册、命令、三态、状态栏、版本检测
  registry.ts             # 扩展名 -> 策略映射（格式矩阵唯一实现依据）
  shared/
    protocol.ts           # 扩展宿主 <-> webview 消息协议
    webview.ts            # 统一 shell HTML / CSP / BootInfo / 主题·配置
    shell.ts              # webview 全局 UniPreview API（按 type 懒加载 chunk）
    renderUtils.ts        # 虚拟列表/虚拟表格/缩放/导出工具
    util.ts               # 版本比较、ArrayBuffer 转换、大文件提示
  parsers/                # 扩展宿主侧解析（NFR：二进制解析不进 webview）
    encoding.ts           # BOM + 字节特征嗅探
    sheetParser.ts        # SheetJS / CSV 分隔符识别
    drawioParser.ts       # mxfile（含 compressed raw-deflate）-> 图元
    epsParser.ts          # PostScript 子集栈式解释器 -> SVG + %%BeginPreview 位图降级
    iconParser.ts         # 内容嗅探：ICO 目录/位图/SVG/JSON/文本 -> data: URI
    textlog.ts            # 分块（2000 行/片）+ 形态嗅探
    imageMeta.ts          # 尺寸 + EXIF
  providers/
    binaryPreview.ts      # CustomReadonlyEditorProvider
    textPreview.ts        # CustomTextEditorProvider
    htmlPreview.ts        # HTML 沙箱 / 相对资源重写
    textCmdPreview.ts     # txt/log/image 命令式 WebViewPanel
    session.ts            # 通用能力：主题、300ms 防抖、文件监听、导出
  renderers/              # 16 个独立 chunk，按 type 懒加载（含共享 highlight chunk）
  webview.html            # 统一 shell 模板（构建时复制到 media/shell.html）
media/                    # 打包 js/css/字体/worker
esbuild.mjs               # 双通道构建
```

**消息流**：扩展宿主解析二进制/编码 → `data` / `append` 结构化数据 → webview 轻量渲染器；`shell.js` 先加载并提供全局 API，再按 `type` 加载唯一对应 chunk（`media/js/<type>.js`）。开 csv 不会加载 mermaid/echarts。`md` 需要 mermaid 时通过 `UniPreview.loadChunk('mmd')` 动态复用，避免重复打包。

## 安全与性能（NFR）

- CSP `default-src 'none'`；`connect-src 'none'`；`img-src` 仅 `cspSource data: blob:`；脚本仅 `'nonce-xxx'`，Markdown/HTML 经 DOMPurify，所有资源走 `asWebviewUri`，**禁外链 http、零网络请求**。
- 二进制解析（SheetJS、drawio 解压、编码嗅探、EXIF）全部在扩展宿主侧；webview 只收结构化数据或 `ArrayBuffer`。
- 大文件保护：PDF >200 页逐页渲染、表格 `uPrev.sheet.maxRows` 截断、文本 50MB 分块 + 虚拟滚动。
- 离线：docx/pptx/SheetJS/mermaid/marked/katex/pdf.js 全部 bundle 进 vsix，katex 字体与 pdf.worker 一并复制到 `media/`。

## 使用

- 补齐组：双击文件直接进预览，不弹「Reopen With」。
- 增强组：默认仍走内置；右键「Reopen With… → UniPreview」或 `Ctrl+Shift+V` 切换。
- **右键直接预览（推荐）**：资源管理器中右键任意受支持文件，或在编辑器里右键 →「UniPreview: Open Preview」，一键进入本插件预览，不必反复点底部状态栏切换。`.txt/.log` 与图片也从同一入口打开增强视图（原专属右键项已合并，独立命令仍在命令面板可用）。
- 底部状态栏 / `Ctrl+Shift+V` 仍是三态循环 **Code → Split → Preview**，状态记忆到 `workspaceState`（`uPrev.previewMode`）。为避免全局抢内置 Markdown 快捷键，keybinding 的 `when` 收紧为 `editorTextFocus && uPrev.supported`。
- 工具条「导出 …」或命令 `UniPreview: Export Preview As...` 导出 HTML/CSV/SVG/PNG/JSON/TXT。

## 开发

```bash
npm install
npm run typecheck     # tsc --noEmit
npm run build         # 双通道 esbuild
npm run smoke           # 冒烟测试（34 项：11 渲染 + 11 关键路径 + 3 重型 chunk + 9 解析器级）
npm run layout-check    # headless Chrome 真实布局回归（需本机 Chrome/Edge，测文本行宽 + 表格全量行数）
npm run highlight-check # headless Chrome 真实高亮回归（测 token 着色 + 明暗主题切换，需本机 Chrome/Edge）
npm run watch           # 开发监听
npm run vsix            # clean + build + typecheck + smoke + layout-check + highlight-check + vsce package
```

`npm run vsix` 产出 `unipreview-<版本号>.vsix`（当前 `unipreview-1.1.8.vsix`），用 `code --install-extension unipreview-1.1.8.vsix` 安装。兼容 VS Code ≥ 1.84。

## 更新日志

### 1.1.8
- 修复 HTML 增强预览中目录 `#锚点` 点击无反应：沙箱 iframe 为不透明源，浏览器会静默丢弃片段导航；现注入片段导航 shim，在 iframe 内自行滚动到目标（不改动 sandbox 权限，且不干扰页面自带的锚点处理）。
- 修复 HTML 资源改写把 `vscode://file/...` 等带 scheme 的链接误当相对路径改写的问题，报告里的“在 IDE 打开”链接恢复正常。
- 为 `srcdoc` 内注入的桥接脚本补上 CSP nonce（否则在 `script-src` 带 nonce 时根本不会执行）。

### 1.1.7
- 新增右键「UniPreview: Open Preview」：资源管理器（全部 34 种受支持扩展名，`/i` 兼容大写后缀）与编辑器右键均可一键直达预览，替代反复点击底部状态栏循环三态。
- 命令式格式（`.txt/.log`、图片）统一走该入口，原两个专属右键项合并，避免菜单重复；专属命令仍在命令面板可用。
- 抽出 `applyMode()` 统一三态落地与状态回写，右键预览会把 `uPrev.previewMode` 与状态栏同步为 `Preview`。

### 1.1.6
- 新增插件图标 `images/icon.png`（128×128 PNG），package.json 补 `icon` 字段。

### 1.1.5
- **语法高亮补齐**（用户反馈「高亮不如 VS Code 原生」）：此前 Markdown 代码块仅输出 `language-xxx` class 却无高亮库，SVG/HTML 源码视图是纯文本，JSON 只有 4 种硬编码颜色。
  - 新增共享懒加载 chunk `highlight.js`（highlight.js core + 24 种常用语言，109KB），md / svg / html / json 按需 `U.loadChunk('highlight')`，开二进制文件不会加载。
  - Markdown 代码块真实语法高亮（含 mermaid 块排除、导出 HTML 内联亮色配色）。
  - JSON/YAML 新增「源码」视图，带语法高亮；树视图颜色改主题变量。
  - SVG / HTML 源码视图带 XML/HTML 高亮。
  - 日志新增 token 级高亮（时间戳 / IP / HTTP 方法 / 状态码 / 级别词 / 引号串），级别色与 token 色全部改主题变量。
  - token 配色对齐 VS Code Dark+/Light+ 标准色，随编辑器主题明暗自动切换（真实 Chrome 验证 `keyword` 暗色 `#569cd6` / 亮色 `#0000ff`）。
- 新增高亮专项回归：`highlight-check`（真实 Chrome 测 token 着色 + 主题切换 3 项）、冒烟新增 3 项（hljs-api / md-highlight / json-source），冒烟 31→34 项。
- 延续上一轮「其他转换问题」排查：确认 sheet 全量行/截断行/行数三者一致（`rowCount`=全量、`rows`=截断、`allRows`=导出全量），转换链路无新增数据正确性问题。

### 1.1.4
- 系统性排查「转换结果不正确」类问题并修复 5 处：
  - **编码**：UTF-16BE 的 BOM（`FE FF`）此前被误判为 UTF-16LE 导致中文乱码；新增 `utf16be` 类型，BOM 与无 BOM（按 NUL 奇偶位）均可正确识别解码。
  - **Markdown 导出**：`exportStandalone()` 用 `lastHtml` 做缓存并在函数内短路，导致切换到第二份文档后「导出 HTML」仍导出第一份旧内容。改为每次基于当前 `renderedHtml` 现算。
  - **日志 follow**：追加字节硬编码 `utf8` 解码，GBK/ShiftJIS 日志 follow 时新增行乱码；改用初始嗅探到的编码解码增量。
  - **表格导出**：sheet / json 的「导出 CSV」此前只导出渲染截断后的 5000 行，静默丢失其余数据；现 sheet 扩展侧附带全量行（`allRows`）、json 导出用全量 `value`，导出不再受渲染上限影响。
  - **表格行数显示**：sheet 状态栏此前显示截断后的 5000 而非真实总行数，改为显示全量行数。
- 新增 6 项回归：md 导出、`sheet/json` 全量导出、UTF-16BE BOM/无 BOM/UTF-16LE 无 BOM。冒烟测试 25→31 项。

### 1.1.3
- 修复 `.log` 「按表格查看」只显示前 5000 行的问题：`renderTable()` 中 `allLines.slice(0, 5000)` 硬截断导致 21054 行日志仅渲染 5000 行，与状态栏总数矛盾。改为对全量行做虚拟表格渲染（`VirtualGrid` 只渲染可见行，全量数据不会造成 DOM 爆炸）。
- 新增表格行数回归：冒烟用例 `textlog-table`（6000 行验证 spacer 高度）+ `layout-check` 新增 21054 行真实 Chrome 表格视图测量。

### 1.1.2
- 修复 `.log` 等文本预览「打开后行号在、正文空白」：`VirtualList` 的 spacer 被设为 `width:1px`，而每行容器 `left:0;right:0` 相对它定位，导致行宽被限制为 1px、内容被 `overflow:hidden` 裁到只剩首字符（行号 10/20/30 只显示首位即此因）。改为 `width:100%`。
- 新增 headless Chrome 真实布局回归测试 `npm run layout-check`（jsdom 无布局引擎，测不出此类 CSS bug），并接入 `npm run vsix` 打包链。

### 1.1.1
- 修复 `.log` 等小文件「Open Text/Log Preview」打开空白：webview 中 `shell.js` 发出 ready 后宿主立即下发 `data`/`append`，而 renderer chunk 尚未加载执行，导致日志行 `append` 消息被丢弃。现 shell 在 handler 就绪前缓冲消息、`define()` 后按序重放。
- 修复 follow 追加时状态栏显示 `6/3 行` 的问题（按实际行数取 max）。
- 新增竞态回归冒烟用例（`textlog-race`：先发 data/append 再加载 renderer）。

### 1.1.0
- 新增 `.eps/.epsf/.epsi` 补齐预览（`uPrev.eps`，default）：自研离线 PostScript 子集解释器 → SVG，支持 DSC BoundingBox、`def` 过程定义、路径/CTM/颜色/文本，`%%BeginPreview` 位图降级；不引入 GhostScript wasm。
- 新增 `.icon` 补齐预览（`uPrev.icon`，default）：内容嗅探 ICO/CUR 多尺寸目录、位图、SVG、JSON 图标集、纯文本，多尺寸切换 / 透明棋盘格 / 像素网格。
- 修复 `iconParser` PNG IHDR 大端宽高读取错误（1×1 误显示为 16777216×16777216）。
- 冒烟测试扩充至 23 项（新增 EPS/ICON 渲染与解析器级测试）。

### 1.0.0
- MVP：docx / xlsx / xlsm / csv / tsv / pptx / mermaid / drawio 补齐组（default），md / html / svg / json / yaml / pdf 增强组（option），txt / log / 图片命令式。
- 统一 shell + CSP、扩展宿主侧解析、按 type 懒加载 chunk、主题联动、300ms 防抖刷新、大文件保护、离线打包。
- 修复 `VirtualList.set()` 持有外部数组引用导致日志行数翻倍、marked 12 renderer 位置参数签名两处运行时 bug。

## 已知取舍

- **三态切换**是命令式近似：`code` 调 `vscode.openWith(default)`，`preview` 调本插件 viewType，`split` 用 `ViewColumn.Beside` 新开一组；VS Code 未提供同一标签内 Code/Split/Preview 的原生 API。
- **pptx / drawio / eps** 为只读降级渲染，不承诺动画、SmartArt 与像素级还原（文档 §8）。EPS 用离线 PostScript 子集解释器（不引入 GhostScript wasm 以免 vsix 膨胀），未支持操作符会容错跳过并在界面提示；含 `%%BeginPreview` 的文件可切到位图预览层。
- **`.icon`** 采用内容嗅探而非假定单一格式：优先识别 ICO/CUR 目录，其次位图、SVG、JSON 图标集，最后按纯文本展示源码。
- **滚动同步**（md）实现为 TOC 高亮 + 锚点滚动的近似，宿主未提供编辑器↔webview 的行号同步通道。
- PDF 在 ≥1.149 环境主动让位内置，仅在用户显式「Reopen With」本插件时显示提示与内置打开按钮。
