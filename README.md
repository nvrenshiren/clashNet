<img src="src-tauri/icons/128x128.png" alt="" width="72" height="72">

# 逐科流光 · Flux

[![Desktop CI](https://github.com/nvrenshiren/clashNet/actions/workflows/desktop.yml/badge.svg)](https://github.com/nvrenshiren/clashNet/actions/workflows/desktop.yml)
[![GitHub Release](https://img.shields.io/github/v/release/nvrenshiren/clashNet)](https://github.com/nvrenshiren/clashNet/releases/latest)
[English](README.en.md)

逐科流光（Flux）是逐科 / whzhuke 为 Windows、macOS 和 Linux 开发的桌面代理客户端。导入配置后，可以在同一窗口切换系统代理、查看活动连接和实时流量。首次使用时，系统代理与 TUN 需要手动开启。

仓库保留 `clashNet` 名称。客户端使用 Rust 和 Tauri 2 管理配置与后台进程，Mihomo 负责转发。界面采用 React、TypeScript 和逐科设计系统。

**[下载最新正式版本](https://github.com/nvrenshiren/clashNet/releases/latest)** · [所有发行版](https://github.com/nvrenshiren/clashNet/releases) · [构建状态](https://github.com/nvrenshiren/clashNet/actions)

## 应用预览

![逐科流光的网络概览、实时流量与活动连接（演示数据）](docs/preview-light.png)

| 深色模式 | 代理节点 |
| --- | --- |
| ![深色模式](docs/preview-dark.png) | ![节点管理](docs/preview-nodes.png) |
| **订阅配置** | **活动连接** |
| ![订阅配置](docs/preview-profiles.png) | ![连接管理](docs/preview-connections.png) |

以上截图来自浏览器演示环境，使用示例节点和流量数据。更多界面见[八页预览](docs/preview-pages.png)和[组件核对](docs/components.md)。

## 核心功能

- 系统代理、TUN、规则、全局和直连模式，以及实时流量和活动连接。
- 多格式订阅、规则集、配置覆写、节点测速、代理链及可选外接引擎。
- 深浅主题、托盘常驻、快捷键、自定义布局与备份恢复。
- 基于 GitHub Releases 的客户端更新，下载后验证签名及签名绑定的版本，再确认安装。

[订阅格式、引擎和规则写法](docs/formats.md) · [功能与限制](docs/features.md) · [架构与设计](docs/architecture.md) · [验证记录](docs/verification.md) · [第三方软件](docs/third-party.md)

## 第一次使用

从 0.4.4 起，产品名称统一为「逐科流光」（Flux）。从 0.4.3 升级时，先在托盘退出旧版。应用沿用原数据目录，支持读取旧备份和订阅导入链接。安装名称和可执行文件名已更换，升级后请核对系统快捷方式和开机启动项。

1. 从[最新发行版](https://github.com/nvrenshiren/clashNet/releases/latest)选择系统和架构对应的安装包。Windows x64 使用 NSIS 安装包（需要 WebView2），Apple 芯片 Mac（ARM64）使用 DMG，Linux x64 使用 DEB 或 AppImage。
2. 启动后默认使用「本地直连」并开启内核。混合端口默认为 `127.0.0.1:17890`，同时接受 HTTP 和 SOCKS5。应用不会自动打开系统代理或 TUN。点击电源图标可停止或启动内核。
3. 从「导入配置」输入可信的订阅地址、选择本地文件或粘贴配置和节点。导入只加入列表，点击「使用配置」才会切换。单份配置最大 8 MiB，使用 UTF-8。订阅地址、节点凭据与配置明文保存在当前用户的应用数据目录，勿公开共享。
4. 在「代理节点」选择策略组和节点。支持搜索、按延迟排序和手动测速，测速会访问 `https://www.gstatic.com/generate_204`。规则模式按策略分流，全局模式使用 GLOBAL 组，直连模式绕开远程节点。
5. 选择「系统代理」接入遵循系统设置的程序，或将所需程序手动指向混合端口。TUN 会改变系统路由，需要网络管理权限和可用驱动。

**Windows 开启 TUN（0.4.5 起）**　正常双击启动，在「网络概览 → 虚拟网卡」选择「授权并开启」，确认 Windows 的用户账户控制提示。主窗口保留普通权限，每次开启 TUN 时单独授权内置 Mihomo。取消授权会保留当前连接。启用或关闭会重启内核，现有连接短暂中断。关闭 TUN 后恢复之前选用的内核。托盘和快捷键共用此流程，不安装常驻提权服务。授权期间不提供外部控制密钥。
6. 默认点击关闭按钮后程序常驻后台，保留内核、当前连接和定时任务。点击托盘图标或再次运行程序可恢复窗口。需要结束程序时，从托盘或标题栏「运行选项」选择「退出并恢复代理」。使用窗口左侧可查找和断开活动连接、查看规则、暂停或清空日志。修改混合端口前先停止内核。

## 支持范围

| 平台 | 系统代理实现 | 构建目标 | 当前验证 |
| --- | --- | --- | --- |
| Windows | 当前用户 Internet Settings 与 WinINet 通知 | x64 · NSIS | 历史版本已实测独立程序，当前版本见验证记录 |
| macOS | 默认网络接口对应的 networksetup 网络服务 | Apple Silicon（ARM64）· DMG | 系统命令模拟测试，实机验证见验证记录 |
| Linux | GNOME / Unity 的 GSettings | x64 · DEB、AppImage | 系统命令模拟测试，实机验证见验证记录 |

其他 Linux 桌面可手动设置混合端口。存在 PAC 脚本、已有认证代理或权限不足时，部分系统代理操作会被拒绝。默认在第三方改写后放弃恢复。若主动启用代理守卫，应用会每两秒检查并尝试重新接管。强制终止后请重开应用，让启动恢复逻辑检查备份。代理无法使用时，可在系统网络设置中核对代理地址和端口。

## 配置兼容性

支持 Clash / Mihomo 配置、Base64 节点订阅、常见分享链接及部分第三方格式。分流规则支持文本、YAML、JSON 路由和本地二进制规则集。可选 sing-box、Xray、V2Ray 外接会话。完整格式、转换子集和示例见[格式手册](docs/formats.md)。

## 常用操作

- 导入或更新时，若 DNS 的 `nameserver-policy` 或 `proxy-server-nameserver-policy` 使用 `*.media*.test` 这样的片段通配符，客户端会在运行配置里生成内联规则集。星号不跨越点号，原订阅和 DNS 服务器列表不变。可在配置预览中查看转换提示。内联规则随配置更新。

- 在「应用设置 → 启动与快捷键」调整关闭窗口后后台常驻、托盘图标、点击操作和速率显示。使用 `--resident` 参数可直接在后台启动。开机自启与静默启动独立设置，默认均关闭。
- 可选择本机启动脚本并单独确认启用。Windows 支持 .ps1，macOS 和 Linux 支持 .sh。脚本在每次启动应用时以当前用户权限运行，最多等待 60 秒，文件内容变化后需重选。仅使用已审阅并妥善保护的文件。停用脚本立即生效，不更改系统启动项。
- 在「代理节点 → 偏好」设置测速地址与间隔。后台测速需单独开启，测试开启时选定的策略组，离开页面或关闭窗口后继续。停止内核、切换配置或退出应用会结束任务。
- 在「自定义布局」启用系统信息、订阅详情等卡片，通过拖动或上下移按钮排序。导航和窗口标题可选中英文，正文为简体中文。WebView 全局禁用默认右键菜单，支持正常的输入、选择和键盘编辑。系统托盘使用独立菜单。

- 顶栏上的剪贴板菜单可以复制本机代理地址或 PowerShell、CMD、Bash 命令。复制后不会自动执行。

- 导入框支持粘贴 HTTP(S) 订阅、Clash 安装链接、节点分享链接或配置文本。安装包声明 `flux-desktop://install-config?url=<编码后的订阅地址>&name=<名称>` 协议，兼容旧版 `whzhuke-clash://` 链接。外部链接需要在导入框确认。自动更新周期按分钟设置，0 关闭。
- 点击编辑配置，可以设置请求方式、预览、格式化、导出、查看二维码、编写覆写与脚本、配置代理链。规则与节点列表助手支持前置、后置和删除。全局扩展先于单配置扩展执行。仅运行可信脚本。
- 活动连接的第一列可打开详情，行尾图标可以生成分流规则。规则保存到单配置扩展，订阅下载不会清除它。复杂规则在配置编辑中维护。
- 在应用设置的「备份与恢复」管理配置快照。JSON 备份含原始订阅、凭据、扩展与网络选项，未加密。恢复会替换配置库，需停止内核。使用已有的 HTTPS WebDAV 目录，可选择仅在本次运行期间按 1 至 720 小时间隔上传。密码只留在内存中，退出后需重新授权。请定期清理备份。
- 在「网络与控制端」配置局域网、绕过列表、PAC、端口、DNS、TUN、隧道与网页面板。开启局域网会使同一网络内的设备能访问代理。PAC 在回环地址提供临时脚本。控制密钥仅在主动查看时显示，每次启动内核更换。
- 网络测试通过当前混合端口请求用户选择的地址。出口查询会访问 ipwho.is，可选在本页每五分钟刷新。最近结果存于本机，可在页面清除。媒体响应只作为连通性和地区线索。
- 托盘的轻量模式会关闭界面，保留 Rust 后台与内核。重新打开后会重建界面，未保存编辑和会话内连接历史将丢失。桌面快捷键默认不注册。
- 「管理内核版本」读取 MetaCubeX/mihomo 的正式或预览渠道。停核后可切换版本或恢复内置版，下载时核对 SHA-256。客户端版本更新从「应用设置 → 客户端更新」检查。

### 客户端在线更新

「应用设置 → 客户端更新」读取 GitHub 最新正式发行的 [latest.json](https://github.com/nvrenshiren/clashNet/releases/latest/download/latest.json)，按系统、架构和安装包类型选择更新。确认安装之前会校验 Tauri 签名及绑定版本，安装时停止内核并恢复代理。也可点击「查看发行版本」手动下载安装包。

发行仓库须具备匿名下载能力。Windows 发行包支持 NSIS 更新，macOS 支持应用包更新，Linux 支持 DEB 和 AppImage 更新。Windows 已准备 SignPath Foundation 免费代码签名接入，待基金会批准后启用。macOS 公证仍需相应平台证书。参见[代码签名策略（Code signing policy）](docs/code-signing.md)及[隐私说明](docs/privacy.md)。

## 从源码构建

使用 Rust 稳定工具链（声明下限 1.90，本机验证 1.100）、Node.js 26、pnpm 11.25.0、curl 及对应平台的 [Tauri 依赖](https://v2.tauri.app/start/prerequisites/)。Windows 需要 MSVC C++ 工具链与 WebView2，macOS 需要 Xcode 命令行工具。Ubuntu 的依赖清单见 [桌面 CI](.github/workflows/desktop.yml)。

在目标系统原生构建，Node.js 和 Rust 的处理器架构需一致。首次构建会从 GitHub 获取固定版本的官方内核压缩包并校验，构建后无需再下载内核。某些配置会要求 Mihomo 另行下载地理数据或规则集。

macOS / Linux 用户解压源码包后，可在项目根目录运行 `sh scripts/build-unix.sh`。脚本会按锁文件安装项目依赖，构建并校验程序，然后用 Tauri 为本机生成 DMG 或 DEB 和 AppImage。它不会安装系统依赖、启动代理或发布产物。

```sh
pnpm install --frozen-lockfile
pnpm desktop
```

`pnpm dev` 仅在浏览器预览界面，使用单独的演示数据。正式运行使用 `pnpm desktop` 或本机构建产物。

```sh
pnpm release
# 在当前平台选择对应命令
pnpm exec tauri bundle --ci --bundles nsis
pnpm exec tauri bundle --ci --bundles dmg
pnpm exec tauri bundle --ci --bundles deb,appimage
```

版本来自 [Cargo.toml](src-tauri/Cargo.toml)。`pnpm release` 从 Cargo 元数据解析输出目录，保留原始程序，并在 release 目录生成版本化副本和 SHA-256 清单。安装包位于 release/bundle 下对应格式目录。本地构建可独立使用。GitHub Actions 自动验证各分支，在 main 上检测到新的正式版本时，执行跨平台签名构建并发布完整的 GitHub Release。

## GitFlow 与自动发行

采用 `main`、`develop`、`feature/*`、`release/*`、`hotfix/*` 分支。新版本以 `src-tauri/Cargo.toml` 中的版本为准，合入 `main` 后由 Actions 自动生成对应标签、平台安装包、签名、SHA-256 清单和 `latest.json`。完整分支流程与签名 Secret 配置见[发行与 GitFlow](CONTRIBUTING.md#发行与-gitflow)。

## 工程验证

测试入口、运行条件及 CI 对应关系见[开发和验证](CONTRIBUTING.md)。最近执行结果及未覆盖范围见[验证记录](docs/verification.md)。

## 许可与资源

第三方内核、外接引擎和设计组件的出处与许可见[第三方资源清单](docs/third-party.md)。客户端采用 [MIT 许可证](LICENSE)。所包含的第三方组件及资源保留各自原有的许可。
