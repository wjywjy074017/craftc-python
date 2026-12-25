# 参与贡献

感谢你关注 CraftC Pro。提交 Issue 或 Pull Request 前，请先确认以下事项：

## 开发环境

- Windows 10/11
- Node.js 20+（建议 22 LTS）
- pnpm 10+

```powershell
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## 提交建议

- 一个 Pull Request 尽量只解决一个问题，并说明复现步骤或使用场景。
- 修改语言引擎、LSP、调试或 AI 补丁逻辑时，请补充或更新对应测试。
- 保持现有代码风格，不提交生成物、截图临时文件或调试日志。
- 不要提交 `runtime/` 中的二进制、`release/`、`node_modules/`、`.tmp/`、API Key、keystore 或任何本机私密配置。
- 涉及第三方组件的变更，请同步更新 `runtime/SOURCES.md` 或 `build/THIRD-PARTY-NOTICES.txt`。

提交即表示你同意以 MIT License 授权你贡献的自有代码。
