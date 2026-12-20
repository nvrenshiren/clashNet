# 架构与设计

## 上游调研

调研范围固定于 [Clash Verge Rev 1ec5619](https://github.com/clash-verge-rev/clash-verge-rev/tree/1ec5619c8ed761722b378251d00737f1a5d087fc)。以下是固定提交中的调研入口。

| 上游入口 | 作用 | 逐科实现 |
| --- | --- | --- |
| [内核生命周期](https://github.com/clash-verge-rev/clash-verge-rev/blob/1ec5619c8ed761722b378251d00737f1a5d087fc/src-tauri/src/core/manager/lifecycle.rs) | 协调服务、子进程与权限 | 只采用独立用户进程，Rust 管理拉起、健康检查、停止和退出清理 |
| [配置合成](https://github.com/clash-verge-rev/clash-verge-rev/blob/1ec5619c8ed761722b378251d00737f1a5d087fc/src-tauri/src/enhance/mod.rs) 和 [订阅命令](https://github.com/clash-verge-rev/clash-verge-rev/blob/1ec5619c8ed761722b378251d00737f1a5d087fc/src-tauri/src/cmd/profile.rs) | 合成运行配置、校验、切换和回退 | 采用受控字段合成与独立校验进程，保留原 YAML |
| [代理控制](https://github.com/clash-verge-rev/clash-verge-rev/blob/1ec5619c8ed761722b378251d00737f1a5d087fc/src-tauri/src/cmd/proxy.rs) 和 [系统代理](https://github.com/clash-verge-rev/clash-verge-rev/blob/1ec5619c8ed761722b378251d00737f1a5d087fc/src-tauri/src/core/sysopt.rs) | 策略组、节点切换、代理写入与恢复 | 客户端直接调用 [Mihomo 控制接口](https://wiki.metacubex.one/api/)，各平台单独实现代理快照 |

## 订阅转换和外接会话

- [formats](../src-tauri/src/formats/mod.rs) 为文件、粘贴和订阅下载提供相同的识别入口。非 Clash 格式按受支持子集生成 YAML。规则转换与扩展配置分开，写入前再次核对目标配置和内容摘要。节点订阅的默认出口在加入前置规则后仍然保留。
- [engine.rs](../src-tauri/src/engine.rs) 按[固定清单](../src-tauri/resources/engines.json)校验归档，只提取指定程序和随包地理数据。外接引擎仅接受用户显式提交的出站及路由配置。临时 SOCKS 入口使用回环地址和随机凭据。会话在当前用户权限下运行，临时目录不提供操作系统级沙箱。
- 切换时保留持久配置，通过 Mihomo 重载临时运行配置。接入失败回退原配置，外接进程异常时停止转发并尝试恢复系统代理。用户主动断开后按当前持久配置重新渲染。完整迁移的限制见[格式手册](formats.md)。

## 运行边界

- `src/main.tsx`、`src/client.ts` 与各任务页面负责渲染。主窗口入口取消浏览器默认 `contextmenu` 行为，业务控件仍可处理右键事件，轻量模式重建窗口后同样生效。仅传递固定操作和必要字段。常规状态仅包含订阅摘要和连接快照。主动打开配置编辑器会读取该配置原文和订阅源，主动查看控制端密钥才会返回密钥。浏览器开发演示通过构建条件独立加载。
- `src-tauri/src/main.rs` 负责窗口、单实例、托盘和 IPC。阻塞命令转交工作线程。应用状态变更由 `app.rs` 串行协调，远程订阅下载、文件选择和节点测速在锁外执行。
- `desktop.rs` 分别管理窗口常驻偏好和开机自启。托盘存在且允许常驻时拦截关闭请求并隐藏主窗口，明确退出才走停止内核与代理恢复路径。轻量模式销毁 WebView，`tray.rs` 在窗口失焦或缺失时采样。后台测速由 Rust 独立调度，页面定时器在后台计划生效时暂停。
- `startup.rs` 仅接受文件选择器返回的路径，用户确认时校验 SHA-256。启动时检查已保存的文件摘要，系统解释器只接收选定文件，不加载订阅指定的启动命令。启动脚本与配置扩展的权限不同，应视作本机程序。
- `machine.rs` 在本机采样 CPU、内存与网卡。`uwp.rs` 仅管理已登记的 Windows 应用容器，单次确认后调用 [CheckNetIsolation](https://learn.microsoft.com/en-us/windows/apps/develop/communication/interprocess-communication) 并读回状态。
- Windows 普通权限启动时，`app.rs` 在切换 TUN 前校验配置，并在状态锁外发起 UAC。授权取消、请求过期或辅助进程未就绪时不替换原内核。`tun.rs` 通过本机单向命名管道核对辅助进程 PID 和请求方程序路径，传输配置及限定的缓存文件。辅助进程只在受保护的随机临时目录中启动随应用打包的 Mihomo，跳过 WebView、插件和启动脚本。普通监听就绪后，通过回环控制器重载 TUN 配置并读回状态。开启失败时尝试恢复普通内核，关闭时恢复原来的内核和仍有效的手动节点选择。管道断开后终止子进程并清理临时目录。
- `client_update.rs` 单独管理客户端更新。使用 tauri.conf.json 固定 GitHub Releases 最新更新清单与公钥。下载和版本绑定签名验证使用 Tauri 更新插件。内核更新仍由 `update.rs` 单独处理。
- `core.rs` 使用内嵌的官方压缩包，检查已有内核文件的 SHA-256 后决定是否重新解包。控制接口绑定随机或指定的回环端口，使用每次启动生成的密钥。Windows 通过 Job Object 将内核生命周期与应用绑定。每秒读取连接快照，用累计字节差值和实际时间差计算速率，内存订阅驱动 RSS 更新。图表最多展示五分钟，内核日志最多保留 500 行。应用操作日志仅含固定事件名称、级别和时间，按 256 KiB 轮换，保留上一份。
- `management.rs` 处理扩展、网络、集合、备份、诊断与内核更新。订阅刷新在锁外下载，写入时比较原始配置。编辑和快捷规则比较配置摘要，防止覆盖异步更新。每 20 秒检查订阅计划，失败后等待至少 5 分钟。显式启用的周期备份按应用运行时间触发。远程计划先检查 WebDAV 目录，再将凭据留在当前进程内，退出后清除。
- `enhance.rs` 依次应用全局和单配置的映射合并、列表操作、QuickJS 脚本与快捷规则。JavaScript 入口为 `main(config, profileName)`，返回对象。脚本不暴露宿主文件和网络接口，设有 600 毫秒中断回调及 48 MiB 运行时内存上限。控制端等保留字段由客户端最后写入。
- `update.rs` 从固定的官方渠道读取匹配架构的版本和摘要，下载后核验压缩包，再用候选内核校验配置。更新选择独立保存，恢复备份不会替换二进制文件或另选版本。
- `config.rs` 保留代理、策略、规则、DNS 等选定字段，忽略导入文件的控制器、端口和脚本，移除提供方文件路径与 DNS 监听端口。先运行 `mihomo -t`，运行时通过 `PUT /configs` 重载并确认 TUN 状态，最后原子替换配置库。异常时尝试恢复旧运行配置，回退失败则停止内核。
- `system.rs` 及 `system/` 保存和恢复代理。先写快照，再应用并读回。恢复前比较当前值，发现外部修改时放弃覆盖。应用数据目录由 Tauri 的 `app_local_data_dir()` 解析，标识为 `com.whzhuke.clash`。目录含 `profiles.json`、运行期间的 `runtime.yaml`、代理启用期间的 `proxy-backup.json`、内核和内核缓存。

## 逐科设计接入

使用逐科设计系统 2.0.0 提供的 27 个 shadcn/ui 组件模块，业务页面通过组件及其组合构建。组件覆盖、系统集成边界和校验方法见[组件核对](components.md)。使用官方主题工厂生成的 `tokens.css`，浅深主题切换写入根节点 `data-shadcn-theme`。侧栏显示产品图标与名称，中文为「逐科流光」，英文为 Flux。

[清单](../src/design/source.json) 固定上游提交和原始字节摘要。执行 `node scripts/design.mjs <设计系统根目录>` 可核对上游与快照，常规构建不依赖外部工作树。逐科流光使用独立的三色折叠 Z [应用图标](../src-tauri/icons/source.png)与[透明托盘图标](../src-tauri/icons/tray.png)。Windows 使用多尺寸 ICO，macOS 使用带安全边距的 ICNS，Linux 使用多尺寸 PNG。`node scripts/globe.mjs` 以 Natural Earth 轮廓重新生成网络主题插图。地球只作静态主题图形，运行状态以文字和采样为准。

主窗口按高频任务组织。概览顶部负责内核与模式，中部并列流量与控制，底部连接配置和节点入口。窄窗收拢侧栏，保留原有按钮热区。减少动效遵从系统或用户设置，主控和日志支持键盘操作。
