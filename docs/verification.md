# 验证记录

## 当前工作树

Windows x64，2026-12-19，逐科 Clash 0.4.3。测试与发行命令统一见[开发与验证](../CONTRIBUTING.md)。

| 检查 | 结果与范围 |
| --- | --- |
| Rust 格式检查、严格 Clippy、全目标检查 | 通过 |
| Rust 测试 | 35 项通过。实际 Mihomo 回环转发、规则导入、DNS 策略和 MRS 还原均覆盖。外接引擎会话及 sing-box SRS 两项需要额外官方归档，本次明确排除 |
| 逐科组件检查、TypeScript、Vite | 通过。27 个组件模块摘要一致，主脚本 733.13 kB，Vite 提示分块超过 500 kB |
| Chromium 交互 | 27 项通过，包含默认右键行为、GitHub 更新入口及各页面 |
| 布局巡检 | 562 个视图中浅色 740 宽度导入折叠项一次出现 3 像素瞬时溢出提示；增加布局完成等待后浅色 281 个视图复验无异常。当前更新弹窗的各主题尺寸均通过 |
| GitHub 发行规划 | `node --test tests/github-release.mjs` 三项通过，覆盖开发分支、版本重复、草稿、降版本及标签冲突；`actionlint` 工作流检查通过 |
| 更新清单 | 临时测试密钥和模拟平台文件验证九种平台键的清单生成、摘要、版本签名及篡改拒绝；使用真实发行公钥独立验证 Windows NSIS 签名与绑定版本 |
| Windows x64 发行构建 | Tauri 2.12 Rust 与 API 2.12.5 对齐后签名构建通过。独立程序及安装包已核对 SHA-256，安装包含更新签名 |

目标 GitHub 仓库的首次发布已获得授权。当前已完成 GitHub CLI 登录和 Tauri 更新签名 Secrets 配置，项目采用 MIT 许可。SignPath 免费签名接入待基金会审核批准，首次发行将使用 Tauri 更新签名。真实跨平台发行结果以 [GitHub Actions](https://github.com/nvrenshiren/clashNet/actions) 和 [Releases](https://github.com/nvrenshiren/clashNet/releases) 为准。

现有桌面实例在运行，未重新启动新版进行 WebView2 原生安装与更新验证。macOS 和 Linux 的 GitHub 原生构建、实际安装和在线更新仍待工作流及实机验收。Windows 安装包含 Tauri 更新签名，尚未配置平台 Authenticode 签名；macOS 尚未配置 Developer ID 和公证。

## 已有实测依据

- 0.4.2 与 0.4.1 在 Windows 验证浏览器界面全部主页面及常用弹窗，包括右键策略、深浅主题与窄窗口。保留的[演示截图](components.md#浏览器演示截图)来自 0.4.1。
- 0.4.0 于 2026-12-18 经 Mihomo v1.19.35 实测多格式订阅、批量与远程规则、MRS 与 SRS 还原，以及经本机认证 SOCKS 使用 sing-box、Xray、V2Ray 进行回环 HTTP 转发。Windows WebView2 已实测默认关窗后的继续转发、订阅、备份、规则集和明确退出释放端口。当时的外接引擎验证使用已准备的官方归档。

## 验证边界

浏览器测试使用独立演示数据，Rust 实测使用临时目录与回环服务。真实系统代理及 TUN 路由、实际托盘权限、公网节点、外部 WebDAV、媒体播放权限和跨平台安装须在相应环境进一步验收。对应功能状态及限制见[功能与上游差异](features.md)。
