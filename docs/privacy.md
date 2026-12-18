# 隐私说明 / Privacy Policy

逐科 Clash 是在本机运行的网络代理管理工具。客户端当前没有独立的广告、遥测或运营数据收集模块。

## 本机数据

订阅地址、节点和代理凭据、网络设置、界面偏好、扩展脚本、操作日志及备份保存在本机用户数据目录。活动连接信息和流量统计来自本机内核。部分配置、导出文件及备份含明文凭据，请妥善保护。关闭应用或清理历史的行为取决于相关功能及设置。用户可通过客户端管理配置、删除记录或卸载程序，并自行清理不再需要的本机数据。

## 网络通信

| 功能 | 访问的系统 |
| --- | --- |
| 代理转发与 DNS | 用户配置的代理、目标服务器、DNS 和规则集服务 |
| 订阅导入与定时刷新 | 用户配置的订阅提供方 |
| 节点测速、网站测试与出口查询 | 用户选择的测速地址、网站和服务。出口查询使用 ipwho.is |
| 客户端、内核与外接引擎更新 | GitHub Releases 及其下载服务 |
| WebDAV 备份 | 用户配置的 WebDAV 服务 |
| 自定义脚本、配置及规则集 | 用户选择的配置及脚本所指定的操作和网络服务 |

请求可能向相应服务显示连接 IP、请求内容、选定的认证信息或代理出口地址。各服务及代理提供方对所收到数据的处理适用其自身隐私政策。外接引擎是独立的第三方程序，其许可、来源及相关项目见[第三方资源清单](third-party.md)。

客户端默认使用本机回环混合代理端口。启用系统代理、TUN、局域网访问、后台测速、定时订阅刷新和远程备份时，请核对界面所示选项和权限。应用的系统代理及权限操作由用户主动启动，用户可以通过设置和明确退出操作恢复系统状态。

## 联系方式

项目维护及隐私相关问题可通过 [clashNet GitHub Issues](https://github.com/nvrenshiren/clashNet/issues) 联系。涉及订阅、节点凭据或连接日志时，请避免在公开 Issue 中粘贴敏感信息，可先请求维护者提供合适的联系渠道。

## English summary

whzhuke Clash runs locally and does not include a separate advertising or telemetry collection module. Subscriptions, proxy credentials, settings, logs and backups are stored on the user's device. Network communication occurs through the configured proxy, DNS, subscription and rule providers, selected network tests (including ipwho.is for IP information), GitHub release services and user-selected WebDAV endpoints. These external services and optional engines have their own privacy practices. See the table and [third-party notices](third-party.md) for the relevant destinations and components. For privacy issues, contact the maintainer through the project's GitHub Issues without posting sensitive credentials or traffic logs publicly.
