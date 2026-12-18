# 订阅、代理引擎与规则写法

以下记录当前客户端已接入的格式和使用边界，示例只使用保留地址。端口、节点和域名需替换为自己有权使用的服务。

## 先选入口

- **想从订阅获得节点**，在「订阅配置 → 导入配置」填订阅链接、读文件或粘贴内容。文件和粘贴先在本机识别并显示节点、组、规则和代理集合数量。支持自动识别节点分享链接。HTTP 和 HTTPS 本身也可作为代理节点，导入这类节点时请选择粘贴页。
- **只想获得节点**，勾选「仅提取静态节点」。刷新沿用该设置，远程配置可在编辑页修改。此操作会丢弃原分组和分流策略，节点引用的其他代理也必须可用。普通订阅无需勾选。
- **想给当前配置补规则**，进入「分流规则 → 导入规则」。空输入时可插入七类写法示例，或选择文本和二进制规则文件。检查目标策略，预览后确认写入。只需一条规则时使用「快捷规则」。
- **想保留其他内核的出站和路由语义**，打开「应用设置 → 外接引擎」，按需下载，读取可信 JSON，确认接入。该操作会改变当前转发路径。

## 配置文件与订阅返回内容

订阅地址负责获取内容，扩展名用于本地文件筛选，转换器按实际内容判断。单份输入和转换结果各限 8 MiB，文本使用 UTF-8。识别、转换、解码都在本机进行。订阅下载、远程规则集、引擎下载和真实代理通信仍需联网。

| 内容 | 常见文件或表示 | 逐科 Clash 如何处理 |
|---|---|---|
| [Clash / Mihomo](https://wiki.metacubex.one/config/proxy-providers/) | `.yaml`、`.yml`、`.json`，静态节点数组 | 直接读取节点、代理组、规则、DNS 等受支持的字段。代理和规则集合允许 HTTP 或内联。监听端口、控制接口、TUN 由本应用管理 |
| 节点订阅 | `.txt`、`.list`、`.sub`、`.uri`、`.b64`、`.base64`，也可无扩展名返回 | 一行一个节点，或对整份文本做一次 Base64 / Base64URL 编码，允许换行和省略填充。支持 JSON 字符串数组。重复节点名自动编号 |
| [Shadowsocks SIP002](https://shadowsocks.org/doc/sip002.html) 与 [SIP008](https://shadowsocks.org/doc/sip008.html) | `ss://`、`.json`、`.sip008` | 分享链接、旧式整段 Base64、单节点对象、服务器数组和 `servers`。插件限常用 simple-obfs 与 v2ray-plugin 参数 |
| [sing-box](https://sing-box.sagernet.org/configuration/) | `.json`、`.jsonc` | 常见 `outbounds`、selector、urltest、`route.rules` 和 `route.final`。带独立规则集的配置可用外接会话 |
| [Xray-core](https://xtls.github.io/config/) 和 [V2Fly](https://www.v2fly.org/config/overview.html) | `.json`、`.jsonc` | 转换常见单服务器出站、用户、传输层、TLS、REALITY、`routing.rules`。多服务器、均衡器、复杂传输优先使用相应原生引擎 |
| [Surge](https://manual.nssurge.com/)、兼容的 Loon 语法 | `.conf`、`.ini`、`.cfg` | 解析 `[Proxy]`、`[Proxy Group]` 和 `[Rule]` 中的静态子集。脚本、重写、MITM 和远程引用不迁移 |
| [Quantumult X](https://github.com/crossutility/Quantumult-X/blob/master/sample.conf) | `.conf`、`.ini` | 识别 `[server_local]`、`[policy]` 和 `[filter_local]`。仅部分协议和组类型可转换 |
| [WireGuard](https://www.wireguard.com/quickstart/) | `.conf`、`.wg` | 一组 Interface 和单个 Peer，导入为 Mihomo 出站。拒绝 PreUp、PostUp、PreDown 和 PostDown。不会给系统装网卡 |

### 节点链接

可混合粘贴 `ss://`、`ssr://`、`vmess://`、`vless://`、`trojan://`、`hysteria://`、`hy://`、`hysteria2://`、`hy2://`、`tuic://`、`anytls://`、`http://`、`https://`、`socks://`、`socks5://`、`socks5h://`。链接只传递节点信息，默认策略组由客户端生成。支持常见 TCP、WebSocket、gRPC、HTTP、H2 和 HTTPUpgrade 参数，具体取决于节点类型。参见 [VMess 分享格式](https://github.com/2dust/v2rayN/wiki/%E5%88%86%E4%BA%AB%E9%93%BE%E6%8E%A5%E6%A0%BC%E5%BC%8F%E8%AF%B4%E6%98%8E%28ver-2%29)、[VLESS 分享提案](https://github.com/XTLS/Xray-core/discussions/716) 和 [Hysteria 2 URI](https://v2.hysteria.network/docs/developers/URI-Scheme/)。

```text
socks5://192.0.2.1:1080#local-test
http://192.0.2.2:8080#http-test
```

新导入的配置需手动启用。转换型订阅保存可编辑的 Clash YAML，刷新时从原 URL 再次识别，失败会保留原配置。导出得到当前保存的配置，不支持反向生成任意客户端的安装包或原始订阅。URL、节点密码、私钥和备份可能含可用凭据，请勿公开。优先使用 HTTPS。

## 规则文件与优先级

| 输入 | 使用方法 |
|---|---|
| `.list`、`.txt`、`.rules`、`.conf`、`.ini`、`.hosts` | 逐行匹配域名、单个 IP、CIDR、常见 Hosts 拦截行、简单的 `||example.org^`，或粘贴带类型和目标的本地规则。不会解析整套浏览器广告过滤语法 |
| `.yaml`、`.yml` | 支持 `payload`、`rules` 和规则序列。`+.example.org` 匹配域名及子域名。单独的 `example.org` 为精确匹配 |
| `.json`、`.jsonc` | 字符串数组、sing-box 规则集源文件、`route.rules` 或 `routing.rules`。简单列表可以拆成同策略的多条规则。复合条件保留逻辑关系，不能表达的嵌套条件停止转换 |
| [Mihomo MRS](https://wiki.metacubex.one/config/rule-providers/) | 本地 `.mrs` 由内置 Mihomo 还原为域名或网段。远程集合支持 yaml、text、mrs，MRS 只接受 domain 和 ipcidr。yaml、text 还可使用 classical |
| [sing-box SRS](https://sing-box.sagernet.org/configuration/rule-set/) | 先下载 sing-box，再在导入规则中打开本地 `.srs`。还原为 JSON 后仅转换能表示的条件。需要原生语义或持续更新时，在外接 sing-box 的 `route.rule_set` 中使用内联规则或 HTTPS 远程集合 |
| 地理数据库 | 外接 Xray 和 V2Ray 可读取其官方压缩包随附的 `geoip.dat`、`geosite.dat`。任意 DAT 和 MMDB 文件不能直接作为逐行规则导入 |

批量导入去重并按原顺序放在配置的前置规则区。默认补齐缺少的目标，选择覆盖会统一这些规则的目标。预览显示前 20 条，最多接收 20,000 条去重后的规则，单条最多 4,096 字节。建议对大型或经常变化的列表使用远程集合，默认每 24 小时刷新。应用前核对当前配置是否已变更，内核校验失败会保留原设置。刷新原订阅时前置规则保留。

### Mihomo 与兼容客户端

[Mihomo 规则](https://wiki.metacubex.one/config/rules/)自上向下匹配。常见结构为 `类型,条件,目标`。目标可以是现有策略组、节点、DIRECT 或 REJECT。`no-resolve` 用于相应 IP 规则，避免为本条判断触发域名解析。`MATCH` 是兜底，放在前置区会拦截它之后的规则。以下示例可以直接粘贴至规则导入框。

```text
DOMAIN,api.example.org,DIRECT
DOMAIN-SUFFIX,example.net,REJECT
IP-CIDR,192.0.2.0/24,DIRECT,no-resolve
IP-CIDR6,2001:db8::/32,DIRECT,no-resolve
AND,((NETWORK,TCP),(DST-PORT,443),(DOMAIN,example.com)),DIRECT
```

可在完整 YAML 里引用已定义的集合。下例的内联集合无需下载。

```yaml
rule-providers:
  sample:
    type: inline
    behavior: domain
    payload: ["+.example.org"]
rules:
  - RULE-SET,sample,REJECT
  - MATCH,DIRECT
```

常见 Surge、Loon 和 Quantumult X 别名包括 `HOST-SUFFIX` → `DOMAIN-SUFFIX`、`DEST-PORT` → `DST-PORT`、`IP6-CIDR` → `IP-CIDR6`、`FINAL` → `MATCH`。引用的策略组必须存在。

### JSON 路由

[sing-box 路由](https://sing-box.sagernet.org/configuration/route/rule/)使用 `outbound` 和 `action`。以下配置可在外接 sing-box 中运行，拒绝示例域名，其余直连。

```json
{
  "outbounds": [{ "type": "direct", "tag": "local" }],
  "route": {
    "rules": [{ "domain_suffix": ["example.org"], "action": "reject" }],
    "final": "local"
  }
}
```

[Xray 路由](https://xtls.github.io/config/routing.html)与常用 V2Ray JSON 使用 `outboundTag`。等效示例如下。

```json
{
  "outbounds": [
    { "protocol": "freedom", "tag": "local" },
    { "protocol": "blackhole", "tag": "deny" }
  ],
  "routing": {
    "rules": [
      { "type": "field", "domain": ["domain:example.org"], "outboundTag": "deny" }
    ]
  }
}
```

如果只导入路由，上例的 `deny` 需要手动映射到当前配置的策略。导入完整出站时可以识别对应的 blackhole。不同内核对 DNS、进程、域名后缀、探测和入站标签的处理有差异，转换前请核对策略，尤其是默认出口。

## 运行引擎与限制

逐科 Clash 使用 Rust 实现管理、转换和进程控制。[Mihomo](https://wiki.metacubex.one/config/proxies/) 是常驻转发入口。可选的 [sing-box](https://github.com/SagerNet/sing-box)、[Xray-core](https://github.com/XTLS/Xray-core) 和 [V2Ray](https://github.com/v2fly/v2ray-core) 是独立进程，版本、平台和 SHA-256 固定在[引擎清单](../src-tauri/resources/engines.json)。下载和启动分别校验摘要。可移除下载的压缩包。

外接会话要求 Mihomo 正在运行、规则模式且 TUN 关闭。客户端建立带临时密码的本机 SOCKS 连接，保留原有混合端口和统计，外接引擎接管出站和路由。断开后恢复原配置，进程异常退出会停止转发。仅取 `outbounds` 和 `route` 或 `routing`，不会照搬源文件的监听、DNS、日志和系统服务。外接入站标签固定为 `whzhuke-in`。原配置依赖进程信息、原始入站、系统端点、本地证书路径或原生 DNS 时，转发效果可能不同或无法接入。请仅加载可信配置。会话临时文件在正常退出时清理，不自动随订阅启动。

市场上还有 [v2rayN](https://github.com/2dust/v2rayN) 等多内核客户端，以及 [shadowsocks-rust](https://github.com/shadowsocks/shadowsocks-rust)、[Hysteria 2](https://v2.hysteria.network/docs/advanced/Full-Client-Config/) 等独立实现。客户端通过相应节点和配置语法对接部分能力，不会启动上述独立程序。[OpenVPN](https://openvpn.net/community-docs/community-articles/openvpn-2-6-manual.html) 的 `.ovpn`、系统 VPN 描述文件、平台脚本和重写模块均未接入。扩展名相同也不代表不同产品的配置可以互换。
