# 验证记录

## 逐科流光 0.4.4

2026-12-20，Windows x64 本地工作树。命令见[开发与验证](../CONTRIBUTING.md)。

| 检查 | 结果与范围 |
| --- | --- |
| Rust | 格式、严格 Clippy 和全目标检查通过。35 项测试通过，包含新旧备份混排与恢复。外接引擎会话和 sing-box SRS 两项需要额外官方归档，本次排除 |
| 设计系统与前端 | 逐科设计系统 27 个组件模块校验、原生控件检查、TypeScript 和 Vite 构建通过。主脚本 733.20 kB，Vite 提示超过 500 kB |
| Chromium | 27 项通过，覆盖窗口标题、产品图标、旧版与新版导入链接、主题和各页面。见[演示截图](components.md#浏览器演示截图) |
| Windows WebView2 | 独立测试实例通过关窗驻留、回环转发、规则导入、远程规则集和退出释放端口检查。见[浅色](windows.png)和[深色](windows-dark.png)截图 |
| 平台资源 | 检查了 Windows 多尺寸 ICO、macOS ICNS 文件结构、Linux PNG 尺寸与桌面入口模板，以及独立的透明托盘图标 |
| 发行 | GitHub 发行规划脚本 3 项测试通过。本地生成 Windows x64 主程序和 NSIS 安装包，主程序、安装包与包内 EXE 的产品名和版本均为逐科流光 0.4.4。已核对主程序和安装包的 B2 图标 |

本地主程序和安装包均生成了 SHA-256 清单和绑定 0.4.4 的 Tauri 分离签名，已使用仓库公钥和 minisign 独立验签。SignPath 本地预处理已验证可提取带 NSIS 标记的程序，未提交签名请求，两个文件均无 Windows Authenticode 签名。

为保留正在运行的旧版代理连接，WebView2 测试使用独立应用标识、临时数据目录和端口 37890。正式版默认端口仍为 17890。本次未覆盖旧版原地安装升级或在线更新，也未在 macOS 和 Linux 上构建或实机验收。正式版本以 [GitHub Releases](https://github.com/nvrenshiren/clashNet/releases) 为准，签名情况见[签名策略](code-signing.md)。

## 已有实测依据

- [0.4.3](https://github.com/nvrenshiren/clashNet/releases/tag/v0.4.3) 已发布 Windows x64、macOS Apple Silicon 和 Linux x64 安装包。该版本的构建结果仅适用于更名前的版本。
- 0.4.0 于 2026-12-18 经 Mihomo v1.19.35 实测多格式订阅、批量与远程规则、MRS 与 SRS 还原，以及经本机认证 SOCKS 使用 sing-box、Xray、V2Ray 进行回环 HTTP 转发。Windows WebView2 已实测默认关窗后的继续转发、订阅、备份、规则集和明确退出释放端口。当时的外接引擎验证使用已准备的官方归档。

## 验证边界

浏览器测试使用独立演示数据，Rust 实测使用临时目录与回环服务。真实系统代理及 TUN 路由、实际托盘权限、公网节点、外部 WebDAV、媒体播放权限和跨平台安装须在相应环境进一步验收。对应功能状态及限制见[功能与上游差异](features.md)。
