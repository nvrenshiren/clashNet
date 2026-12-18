# 开发与验证

先按 [README](README.md) 安装工具和依赖。使用 pnpm 维护前端锁文件。各 Rust 编译任务按顺序执行，使用 Cargo 配置的输出目录。修改内核版本时同步更新官方归档摘要、许可及[第三方资源清单](docs/third-party.md)。

## 验证命令

在项目根目录运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm check:design
pnpm core
pnpm build
pnpm exec playwright install chromium
pnpm test
```

- `pnpm test:release` 使用本机模拟 GitHub API，验证开发分支限制、版本比较、重复发行、草稿重试及标签冲突。
- `pnpm test` 使用浏览器演示数据，验证交互、表单校验、状态展示及布局。模拟的系统操作、订阅、更新、WebDAV 和外接引擎响应不构成真实桌面或内核测试。
- `pnpm test:visual` 是较慢的布局巡检。每次输出独立的 `artifacts/ui-audit/run-*` 目录，包含按主题、窗口和操作记录的截图与测量报告。通过 `UI_REPORT` 指定输出父目录；`UI_LIGHT_ONLY=1` 仅测浅色；`UI_METRICS_ONLY=1` 仅为自动检查失败项截图。这两个选项适合局部排查，完整复验时清除设置。
- 逐科组件和主题核对方法见[组件核对](docs/components.md)。新增界面交互须遵循该文件中的组件接入边界。

进入 `src-tauri` 后运行 Rust 验证命令。

```sh
cargo fmt --all -- --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked -- --include-ignored --skip app::tests::engine_sessions --skip engine::tests::sing_box_binary_rule_set
cargo check --locked --all-targets
```

上述测试与 [CI](.github/workflows/desktop.yml) 的 Rust 覆盖范围一致，包含使用固定版本 Mihomo 的回环转发、DNS 策略和 MRS 规则还原。外接引擎会话与 SRS 还原需要额外准备当前平台对应的官方归档。

根据 [engines.json](src-tauri/resources/engines.json) 下载对应平台的 sing-box、Xray 和 V2Ray 归档到同一目录，核验 SHA-256。设置 `WHZHUKE_ENGINE_CACHE` 指向该目录后，可执行完整测试。

```sh
cargo test --locked -- --include-ignored
```

保留原始归档文件名。缺少所需归档或环境变量时，显式执行这些外接引擎测试会失败。

## Windows 原生集成测试

在无运行实例、17890 端口空闲且安装了 WebView2 的 Windows 环境中，先运行 `pnpm release`，再执行以下命令。

```sh
node tests/windows.mjs <带版本号的exe路径>
```

测试使用临时 WebView2 数据目录和 `--smoke-test` 应用数据目录，连接本机调试端口及回环 HTTP 服务。检查默认关窗驻留后的转发、内核启停、配置导入、规则、备份恢复、默认右键菜单禁用和正常退出。追加 `--full-minute` 验证持续双向转发及后台测速，追加 `--reopen` 验证单实例唤回、轻量模式重建窗口和禁用常驻后的退出。截图位于 `test-results`。

运行前脚本会检查客户端进程和默认混合端口，发现占用时直接报错。测试不启用系统代理或 TUN。不得将用户的真实订阅、代理凭据或网络流量作为测试数据。macOS 和 Linux 的系统命令适配包含模拟测试，实际托盘、系统代理、TUN、权限和窗口行为需在对应操作系统验收。

## 发行与 GitFlow

仓库地址为 [nvrenshiren/clashNet](https://github.com/nvrenshiren/clashNet)。使用 GitHub Actions 的 [Desktop 工作流](.github/workflows/desktop.yml) 自动编译与发布。

| 分支 | 用途 |
| --- | --- |
| `main` | 通过验收的稳定版本。新版本合入后自动发布 |
| `develop` | 日常开发集成，提交及 PR 自动测试和打包 |
| `feature/*`、`codex/*` | 从 develop 建立的功能分支，验收后合回 develop |
| `release/*` | 从 develop 建立，更新版本号、完善文档并进行发行验收 |
| `hotfix/*` | 从 main 建立的紧急修复，修订版本后合回 main 和 develop |

首次提交时，在配置签名 Secret 后提交当前项目至 main，再从 main 建立 develop。仓库远程地址为 `https://github.com/nvrenshiren/clashNet.git`。确保仓库 Actions 已启用，运行发布任务时允许 `contents: write`。GitHub 上建议保护 main 和 develop，并要求 PR 的 Desktop CI 检查通过。

完成首次签名配置、确认源代码及暂存范围后执行初始提交与分支建立。

```sh
git status --short
git add .
git commit -m "chore: initialize clashNet"
git push -u origin main
git switch -c develop
git push -u origin develop
```

日常功能开发经 PR 合入 develop。发行时从 develop 建立 release 分支，在 `src-tauri/Cargo.toml` 更新稳定版本（例如 `0.4.4`），运行 Cargo 更新对应的锁文件条目，确保二者一致。浏览器演示版本自动从 Cargo.toml 读取。通过检查后将 release 分支合入 main，随后同步回 develop。热修复流程同理，起点为 main。

### 首次准备更新签名

应用使用 [Tauri 更新签名](https://v2.tauri.app/plugin/updater/)验证安装包内容和签名绑定的版本号。公钥保存在 `src-tauri/tauri.conf.json`，私钥及密码通过 GitHub Actions Secrets 提供。

首次设置需要仓库管理权限。当前开发机的签名密钥已预先生成在用户目录 `.tauri/clashNet`，私钥密码使用本机 Windows 用户的 DPAPI 加密保存。登录 GitHub CLI 后，在 Windows PowerShell 中执行以下脚本即可配置仓库所需 Secrets。

```powershell
gh auth login
./scripts/configure-release-secrets.ps1
```

脚本会校验本机公钥和仓库固定公钥一致，并通过标准输入配置 `TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。也可以在 GitHub 仓库 Settings → Secrets and variables → Actions 中手动配置同名 Repository secrets。请妥善备份加密私钥和密码，后续版本须使用同一签名密钥。私钥、密码与系统代码签名证书均不得进入 Git 或发布产物。公钥可公开。

### 自动构建与正式发行

工作流在推送开发分支、提交 PR、推送 main 或手动触发时构建 Windows x64、macOS ARM64、macOS Intel x64、Linux x64。开发与已发布版本的重复构建只生成 Actions 构建产物。正式发行由 main 的新版本触发，使用以下签名流程。

1. 读取 Cargo.toml 和 Cargo.lock 检查版本一致性。已发行同版本不覆盖，低于现有正式发行的版本拒绝发布。
2. 并行执行平台构建、设计检查和 Rust 验证。Linux 还执行 Chromium 交互测试。
3. 构建 NSIS、macOS 应用更新归档、AppImage 和 DEB。SignPath 获批并启用后，Windows 先完成应用与安装器的 Authenticode 签名，再生成最终安装器的 Tauri 更新签名，其他平台继续按原有更新签名流程构建。
4. 统一收集四个构建任务的产物，通过 SHA-256、minisign 公钥验证及签名版本校验后，生成全平台 `latest.json` 和 `SHA256SUMS.txt`。
5. 以当前提交和版本号 `v<版本>` 创建 GitHub Release 草稿，上传并核对所有文件后发布为 Latest。出现失败可重新运行同一个提交的工作流；已有草稿可继续补传。签名材料不足或任一平台失败时不发布正式版本。

应用更新固定读取 `https://github.com/nvrenshiren/clashNet/releases/latest/download/latest.json`，清单中的安装包指向具体标签的固定文件路径。正式安装包必须通过签名验证。Windows Authenticode 签名已准备 SignPath Foundation 接入，批准后设置 `SIGNPATH_ENABLED=true`，详见[代码签名策略和设置步骤](docs/code-signing.md)。macOS Developer ID 签名与 notarization 仍需额外的系统证书配置。

本地可用 `pnpm release` 构建独立程序。需生成带更新签名的安装包时，设置当前发行密钥的 `TAURI_SIGNING_PRIVATE_KEY` 与 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 环境变量，再使用对应平台的 Tauri bundle 参数运行 `pnpm exec tauri build --ci --config src-tauri/tauri.release.conf.json --bundles nsis -- --locked`（Windows 示例）。本地构建不发布到 GitHub。

最近结果与待复验项见[验证记录](docs/verification.md)。
