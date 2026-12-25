# CraftC Python

专注 Python 语言的本地桌面 IDE：CPython 3.12（含 turtle / tkinter 与 Tcl/Tk 运行时）、内置小海龟绘图示例、持久交互式 REPL、Pyright 语义补全与类型检查、AI 助手（支持运行时报错一键修复）。

## 专属定制

- 语言：Py（只保留该语言的专属工作台、模板、运行时、语言服务与 AI 规则）
- 工具链：Python 3.12 · 小海龟 turtle/tkinter · REPL · Pyright
- AI 助手：完整保留（兼容 OpenAI 接口，默认 DeepSeek；流式输出、多轮上下文、Diff 预览、快照与原子应用、本地响应缓存、Token 统计），并按 Py 语言专门定制。
- 界面：低饱和 Claude 风格（暖纸底色、墨色文字、陶土主色与衬线标题，白天 / 黑夜主题）。

## 下载安装

- 下载页：<https://wjywjy074017.github.io/craftc-python/>
- 安装包：CraftC-Python-0.5.11-Setup-x64.exe（107.5 MB）
- SHA-256：`7e331c05fe23d0867edbb88c3fbacaa47b2f6bba10d95903240cd265e8714062`
- 发布页：<https://github.com/wjywjy074017/craftc-python/releases>

## 从源码构建

```powershell
$env:CODEX_MCP_NODE_PATH = '<path-to-node.exe>'
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\package-windows.ps1 -Architecture x64 -Product python -CompressionLevel 9
```

## 项目结构

```text
src/                 React 渲染层、编辑器、终端、AI 面板与调试界面
electron/            Electron 主进程、语言引擎、LSP、调试与 AI 服务
shared/              主进程与渲染层共享类型与产品配置（product.ts）
products.json        四款专属版的产品定义（名称、语言、仓库、更新通道、运行时裁剪）
scripts/             打包、签名、安装升级与发布清单脚本
docs/                GitHub Pages 下载页与 updates/latest.json 更新清单
```

## 许可证

本项目自有源码采用 MIT License 开源；内置第三方组件适用各自的许可证。
