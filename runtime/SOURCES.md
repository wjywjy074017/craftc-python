# 内置运行时来源

## MinGW-w64

- 项目：w64devkit
- 版本：2.11.0
- 官方发布：https://github.com/skeeto/w64devkit/releases/tag/v2.11.0
- 下载文件：`w64devkit-x64-2.11.0.7z.exe`
- SHA-256：`54c2bb9962e8a30c8270e34c5efc3d5fee579f53087fa7d435b95fbba2af7b2b`
- 许可证：见 `mingw64/w64devkit/COPYING.MinGW-w64-runtime.txt`

为减小应用体积，已删除 32 位库、文档、源码和独立安装启动器；保留
`bin`、`lib`、`libexec` 与 `include`。

## OpenJDK

- 来源：Temurin OpenJDK 17.0.20.1+1
- 构建方式：使用 `jlink` 生成精简运行时
- 包含模块：`java.base`、`java.compiler`、`jdk.compiler`、
  `java.logging`、`java.xml`、`jdk.unsupported`
- 包含 `java.exe` 与 `javac.exe`

## CPython

- 版本：3.12.10
- 官方发布：https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip
- 许可证：见 `python/LICENSE.txt`

## clangd

- 版本：23.1.0
- 官方发布：https://github.com/clangd/clangd/releases/download/23.1.0/clangd-windows-23.1.0.zip
- SHA-256：`23412a240756a162e7b98a282f36aa2a23a88db5ce16a0cbc4fef7253768c810`
- 国内下载：`scripts/prepare-lsp-runtimes.ps1` 会依次尝试 ghproxy、ghfast 等镜像。

## Eclipse JDT Language Server

- 版本：1.64.0.202610300808
- 来源：Open VSX 官方 `redhat.java` 1.59.2026103008 通用扩展
- 扩展 SHA-256：`cfb021028d7e1a33cbe2946eccbdf216e5d4391a90c7a8a3c517381c4f981442`
- 许可证：EPL-2.0

## JDT LS Java 运行时

- 发行版：Eclipse Temurin JRE 25.0.5+8
- 官方发布：https://github.com/adoptium/temurin25-binaries/releases/tag/jdk-25.0.5%2B8
- SHA-256：`da78d54a2fcdbba1e92d5e3f07dd30236f96297891c4a21a781c3f38f5c0beae`
- 用途：仅运行要求 Java 25 的 JDT LS；用户 Java 源码仍由内置 JDK 17 编译。
