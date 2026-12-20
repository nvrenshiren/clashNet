# Code signing policy / 代码签名策略

逐科流光的正式发行由 [GitHub Actions](../.github/workflows/desktop.yml) 构建，源代码及发布记录位于 [clashNet](https://github.com/nvrenshiren/clashNet)。客户端使用 MIT 许可，随包的第三方组件遵守各自许可。请从[官方 Releases](https://github.com/nvrenshiren/clashNet/releases)下载安装包。

## 当前状态

- Tauri 更新签名已启用。客户端校验更新文件及签名绑定的版本号。
- Windows Authenticode 已接入 SignPath Foundation 工作流，申请已按更名前的项目名称提交，等待审核。批准并配置完成之前，Windows 发行版只有 Tauri 更新签名。
- macOS Developer ID 与公证尚未配置。

维护者将在 SignPath Foundation 正式批准项目后更新本页和下载页面，明确签名提供方和证书颁发方。批准前的发行版不会标注为 SignPath 签名。

## 维护与审批角色

- 代码维护、外部贡献审阅由仓库维护者 [nvrenshiren](https://github.com/nvrenshiren) 负责。
- 正式签名请求由 GitHub 仓库维护者在 SignPath 中审阅并人工批准。外部贡献需先完成代码审阅，尤其关注构建与依赖变更。
- 启用 SignPath 前，维护者必须为 GitHub 和 SignPath 账号开启多因素身份验证，并应用 SignPath 所要求的仓库访问和分支规则。

应用的数据处理方式见 [Privacy Policy](privacy.md)，第三方依赖及许可见[来源清单](third-party.md)。系统代理和 TUN 的使用由用户明确启用。NSIS 安装程序提供正常的卸载入口。

## Windows 签名技术配置

SignPath 使用 [GitHub Actions 来源验证](https://docs.signpath.io/trusted-build-systems/github)。仓库变量 `SIGNPATH_ENABLED` 为 `false` 时，现有 Tauri 签名流程继续工作。

通过基金会审核、获得组织及项目访问权限后，在 SignPath 后台建立关联到该 GitHub 仓库的项目，选择基金会提供的正式签名策略。按照[官方制品配置说明](https://docs.signpath.io/artifact-configuration/)创建两份配置，slug 与源码中固定的名称一致。

| Artifact configuration slug | 配置文件 | 签名对象 |
| --- | --- | --- |
| `windows-app-v1` | [XML](../.github/signpath/windows-app-v1.xml) | 自有应用程序 flux-desktop.exe |
| `windows-installer-v1` | [XML](../.github/signpath/windows-installer-v1.xml) | 已包含签名应用程序的 NSIS 安装包 |

GitHub 仓库 Settings → Secrets and variables → Actions 配置下列项目。

| 名称 | 类型 | 内容 |
| --- | --- | --- |
| `SIGNPATH_API_TOKEN` | Secret | 基金会项目的签名请求 API token |
| `SIGNPATH_ORGANIZATION_ID` | Variable | SignPath Organization ID |
| `SIGNPATH_PROJECT_SLUG` | Variable | SignPath Project slug |
| `SIGNPATH_RELEASE_POLICY_SLUG` | Variable | 经批准的正式签名策略 slug |
| `SIGNPATH_ENABLED` | Variable | 审批完成并配置妥当后设置为 `true` |

已有的 Tauri 更新签名 Secrets 保持使用，两个签名体系各自校验。私钥和 API token 不进入 Git、制品或日志。

## 自动发行顺序

1. 在 GitHub 托管的 Windows runner 编译并生成未签名 NSIS 作为初始封装，从安装包中提取带 NSIS 标记的 `flux-desktop.exe`，核对应用名称、版本和未签名状态后，仅上传该文件并提交第一个 SignPath 请求。
2. 维护者批准应用签名。下载签名后的 EXE，验证 Authenticode、基金会发布者、时间戳、产品名和版本。用 Tauri 二次封装并保持已签名 EXE 的字节不变，再提取 NSIS 中的 EXE 核对其签名与摘要。
3. 上传安装包并提交第二个 SignPath 请求。等待人工批准，核验安装包本身及其内嵌应用的签名。
4. 对最终的签名安装包生成 Tauri 版本绑定签名。所有平台完整通过摘要和更新签名校验后，由统一发布任务生成 latest.json 并发布 GitHub Release。

该流程仅对 main 的新正式版本运行。启用 SignPath 后若配置缺失、审核拒绝、等待超时或校验失败，Windows 构建失败，统一发布步骤不会运行。需要在相应服务内完成两次签名审批，工作流随后自动继续。已有正式版本不会自动覆盖。NSIS 自带的卸载程序和上游组件不提交为自有签名对象。需要安装系统签名版时，启用 SignPath 后发行新的版本号。

## English summary

Official builds originate from the linked repository and GitHub-hosted runners. The SignPath Foundation application was submitted before the rename to Flux. Signing is pending approval. Once approved, Windows releases will use a reviewed, manually approved SignPath policy for the first-party application executable and the NSIS installer, followed by a version-bound Tauri update signature of the final installer. The maintainer, reviewer and signing approver is the repository owner [nvrenshiren](https://github.com/nvrenshiren). See the [privacy policy](privacy.md) and [third-party notices](third-party.md).
