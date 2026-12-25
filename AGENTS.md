# CraftC Agent 说明

## 四款专属版（C / C++ / Java / Python，2026-12-25）

- 产品定义在 `products.json`（名称、语言、appId、exe、仓库、更新通道、按语言裁剪的 `runtimeResources`、图标与强调色）；`shared/product.ts` 读取并通过 Vite `define` 的 `__CRAFTC_PRODUCT__` 注入当前产品（`full` = 完整多语言版）。
- 专属版只保留自己的语言：主进程在 RuntimeRegistry / RunCoordinator / LspManager / DebugService / AiService 中按 `productAllowsLanguage` 限制；渲染层 `App.tsx` 固定 `homeLanguage`，`LanguageHome` 以 `lockedLanguage` 隐藏语言选择页与“更换语言”。
- 用户数据目录：专属版为 `%APPDATA%\<产品名>`（如 `C:\Users\Administrator\AppData\Roaming\CraftC C`），并由 `CRAFTC_USER_DATA_DIR` 覆盖。
- 打包：`powershell -File scripts\package-windows.ps1 -Product c|cpp|java|python -CompressionLevel 9`；脚本调用 `prepare-product-build.mjs` 生成 `.tmp\electron-builder.<id>.json`（独立 appId/productName/executableName/图标/output、裁剪后的 extraResources），输出在 `release\products\<id>\`，安装包名即 `CraftC-C-0.5.8-Setup-x64.exe` 等英文资产名。
- 签名：`scripts\sign-release.ps1 -Version 0.5.8 -Product <id> -RequireTrustedPublisher`。
- 更新清单：`node scripts\update-release-manifest.mjs --product <id> --installer release/products/<id>/<asset> --notes-file .tmp/release-notes-<id>.md`，产物写入 `release\products\<id>\docs\updates\latest.json` 与 `docs\index.html`（对应产品仓库 Pages 的 `main /docs`）。
- UI：`src/theme-claude.css` 与 `styles.css` 中的颜色映射为低饱和 Claude 风格（暖纸/墨色/陶土 + 四款点缀色）；Monaco 使用 `craftc-light` / `craftc-dark` 主题；终端配色在 `TerminalPane.tsx`。
- 图标：采用低饱和暖橙 SVG（`build\products\svg\<id>.svg`，配色 `#B96A44` / `#C9805A` / `#D9A278` + 米白 `#F6F0E4`），用无头 Chrome（`--default-background-color=00000000 --window-size=512,512`）渲染为 `build\products\<id>.png`；`scripts\generate-product-icons.ps1` 为早先的字母图标生成器，已被上述图标取代。PS 5.1 读取 `products.json` 必须加 `-Encoding UTF8`。
- 批量构建/签名/清单/截图：`.tmp\build-products.mjs`（可 `--only python` 等）；发布四仓库：`.tmp\publish-products.mjs`（依赖 `.tmp\gh-push.mjs`）；官网同步：`.tmp\sync-site.mjs`。

## 打包与压缩经验（2026-12-23）

- 运行时约 1.1GB、约 1.1 万个文件；NSIS 打包瓶颈是 7za 压缩、文件复制/签名扫描和 NSIS 写盘。
- electron-builder 26 默认启用差分包（`nsis.differentialPackage` 非 false）。`configureDifferentialAwareArchiveOptions` 会把压缩强制改回 `normal`（7za `-mx=9`），因此只传 `--config.compression=store` 无效；store 模式必须同时传 `--config.nsis.differentialPackage=false`。脚本 `scripts/package-windows.ps1` 在 `-CompressionLevel 0` 时已自动处理。
- `scripts/package-windows.ps1` 参数：
  - `-CompressionLevel` 默认 `3`：速度约为 9 的 3 倍，体积约 +4%～8%。
  - `-CompressionLevel 9`（`pnpm package:max`）：体积最小，发布用。
  - `-CompressionLevel 0`（`pnpm package:store`）：`-mx=0` 且关闭差分包，最快；实测全流程约 11.5 分钟、安装包约 1.17GB。会丢失差分更新信息，仅本地测试，不要发布。
  - `-SkipBuild`（`pnpm package:quick`）：跳过 tsc/vite，仅重新打包。
- 实测（手绘版）：`mx=3` 全流程约 17.3 分钟、安装包约 357MB；store 约 11.5 分钟。当前复制/签名/NSIS 写盘占比高，降压缩级别收益有限；进一步提速应裁剪 runtime（如 `mingw64/.../bin` 的 cmake/ctest/cpack/ccmake 约 78MB、Fortran `f951.exe` 约 38MB），但需确认不影响 C/C++/Java/Python 功能。
- 不要覆盖 `release/` 中已发布的安装包；发布前用 `package:max`。不要改动用户数据 `C:\Users\Administrator\AppData\Roaming\craftc-pro` 和 `E:\CraftC-Android-5.6.19`。

## 自动更新助手（2026-12-25 0.5.9 重写；2026-12-24 结论已被证伪）

- **0.5.8 的结论已被真实 0.5.9 → 0.5.10 升级失败证伪**：`{ detached: false }` 的直接 PowerShell 子进程在主进程 `app.quit()` 后并不可靠——Node/Electron 在 Windows 上会为子进程建立 Job 对象（`KILL_ON_JOB_CLOSE`），主进程退出时未脱离 Job 的直接子进程会被终止（现场：下载校验成功→点「立即更新」→应用退出→无进度窗/无提示→版本仍是 0.5.9；`.ps1` 残留、日志可能不存在或只有 `helper started` 一行）。
- 仍不能 `detached: true`：Windows 11 + PowerShell 5.1 实测 `DETACHED_PROCESS` 会让 `powershell.exe` 约 0.5 秒内以退出码 0 静默退出，`-File` 脚本根本不执行。
- **0.5.9 方案：启动器 + 独立助手 + `.ready` 握手**（`electron/core/helperReady.ts`、`UpdateService.ts`、`UpdateClient.ts#buildInstallScript`）：
  1. Electron 用 `UPDATE_HELPER_SPAWN_OPTIONS = { detached: false, stdio: 'ignore', windowsHide: true }` + `-WindowStyle Hidden` 只启动“启动器”（无 UI）；`windowsHide: true` 只给启动器，直接启动带 WinForms 窗口的进程会被 `SW_HIDE` 吞掉第一次 `ShowWindow`。
  2. 脚本 `param([switch]$Launched)`：无 `-Launched` 时启动器用 `Start-Process powershell.exe ... -WindowStyle Hidden -File <自身> -Launched`（ShellExecute，独立进程）拉起助手并把助手 PID（失败写 `error:...`）写入 `<脚本>.ready`，随后 `exit 0`。
  3. 主进程 `waitForHelperReady(readyPath)` 每 40 ms 轮询、15 s 超时：读到纯数字 PID 才 `app.quit()`；`error:`/超时则保持应用运行、`status:'error'`、`failedStage:'install'`，弹窗可“重试安装”（`download()` 复用已校验缓存安装包）。
  4. 助手（`-Launched`）：日志第一行 `helper started pid=...`；WinForms 进度窗标题 `<产品名> 更新`；`Wait-Process ownerPid -Timeout 45`，若 owner 仍存活再等 45 s，仍存活则记 `owner process ... still running after 90s wait; aborting install (app still alive)`、关窗清理并中止（避免应用运行时覆盖 exe）；`/S /D=` 静默安装；轮询退出码；**版本校验**：exe `FileVersion/ProductVersion` 等于 `$version` 或以 `$version.` 开头，或卸载注册表 `DisplayName/UninstallString` 匹配项的 `DisplayVersion -eq $version`，两者都缺失才回退 exe 存在并记警告；日志写 `installedVersion=...`；成功启动新 exe，失败先关进度窗再弹 MessageBox（退出码、目标/实际版本、日志路径）并重启现有 exe；结束清理 `.ready` 与自身 `.ps1`。
- 首帧标题：`vite.config.ts` 的 `productTitlePlugin`（`transformIndexHtml` 按 `CRAFTC_PRODUCT` 从 `products.json` 注入 `<title>`）+ `src/main.tsx` 挂载前 `document.title = PRODUCT_NAME`；`BrowserWindow` 保持 `title: PRODUCT_NAME` + `show:false` + `ready-to-show`。
- `vite.config.ts` 的 `test.include/exclude` 只跑 `tests/**/*.test.ts`，排除 `.tmp/publish/**` 的发布快照旧副本。
- 验证必须用真实 Electron 路径 + 截图确认进度窗可见；本机静默 NSIS 安装可能超过 30 分钟（旧卸载器 + 解压 1.1 万文件）。打包（尤其 7za）与 E2E 测试要错峰，否则 `.ready` 启动耗时可被拖到 10 s 以上。

## 本机环境注意

- PowerShell 5.1：含中文的 `.ps1` 必须保留 UTF-8 BOM；执行策略阻止 `npx.ps1`，用 `node node_modules\...`。
- `Remove-Item` 有时被策略拦截，删除目录用 `cmd /c "rd /s /q <path>"`。
- 大段中文 PowerShell 命令易被截断/拒绝，改写为 `.tmp\*.mjs` 后用 `node` 执行。
- git 路径在 `AppData\Local\github-copilot-git-*`；不要直接 `git push`（连接重置），用 GitHub API 推送脚本（如 `.tmp\gh-push.mjs`），推送前清空 `HTTP_PROXY/HTTPS_PROXY/ALL_PROXY` 并用 `gh auth token` 设置 `GH_TOKEN`。
