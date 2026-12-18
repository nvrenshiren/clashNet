use super::*;
use std::collections::HashMap;

// 只在字符串外移除 JSONC 注释，保留 URL 和密码中的 //、引号及反斜线。
pub(crate) fn parse(s: &str) -> Result<Value> {
    if let Ok(v) = serde_json::from_str(s) {
        return Ok(v);
    }
    let mut chars = s.chars().peekable();
    let mut out = String::new();
    let mut quoted = false;
    while let Some(c) = chars.next() {
        match c {
            '\\' if quoted => {
                out.push(c);
                if let Some(ch) = chars.next() {
                    out.push(ch)
                }
            }
            '"' => {
                quoted = !quoted;
                out.push(c)
            }
            '/' if !quoted && chars.peek() == Some(&'/') => {
                for ch in chars.by_ref() {
                    if ch == '\n' {
                        break;
                    }
                }
                out.push('\n')
            }
            '/' if !quoted && chars.peek() == Some(&'*') => {
                chars.next();
                loop {
                    match chars.next() {
                        Some('*') if chars.peek() == Some(&'/') => {
                            chars.next();
                            break;
                        }
                        None => return Err(Error::Invalid("JSON 注释未闭合")),
                        _ => {}
                    }
                }
                out.push(' ');
            }
            '}' | ']' if !quoted => {
                if out.trim_end().ends_with(',') {
                    out.truncate(out.trim_end().len() - 1)
                }
                out.push(c)
            }
            _ => out.push(c),
        }
    }
    serde_json::from_str(&out).map_err(|e| {
        Error::Config(format!(
            "JSON 第 {} 行第 {} 列格式错误",
            e.line(),
            e.column()
        ))
    })
}
fn copy(src: &Value, dst: &mut Value, pairs: &[(&str, &str)]) {
    for (a, b) in pairs {
        if let Some(v) = src.get(a)
            && !v.is_null()
        {
            dst[b] = v.clone()
        }
    }
}
fn kind(s: &str) -> Result<&str> {
    match s {
        "shadowsocks" | "ss" => Ok("ss"),
        "socks" | "socks5" => Ok("socks5"),
        "http" | "vmess" | "vless" | "trojan" | "hysteria2" | "tuic" | "anytls" => Ok(s),
        _ => Err(Error::Invalid("不支持该出站类型，请使用对应原生引擎")),
    }
}
fn ss(v: &Value) -> Result<Value> {
    let mut n = node(
        "ss",
        v["remarks"].as_str().unwrap_or_default(),
        required(v, "server")?,
        port(&v["server_port"])?,
    )?;
    n["cipher"] = required(v, "method")?.into();
    n["password"] = required(v, "password")?.into();
    if let Some(plugin) = v["plugin"].as_str().filter(|x| !x.is_empty()) {
        links::plugin(
            &mut n,
            &format!(
                "{};{}",
                plugin,
                v["plugin_opts"].as_str().unwrap_or_default()
            ),
        )?;
    }
    Ok(n)
}
fn tls(n: &mut Value, t: &Value, secure: bool, reality: &Value) {
    let k = n["type"].as_str().unwrap_or_default();
    let sni = if matches!(k, "vmess" | "vless") {
        "servername"
    } else {
        "sni"
    };
    if secure && matches!(k, "vmess" | "vless" | "http" | "socks5") {
        n["tls"] = true.into()
    }
    copy(
        t,
        n,
        &[
            ("server_name", sni),
            ("serverName", sni),
            ("insecure", "skip-cert-verify"),
            ("allowInsecure", "skip-cert-verify"),
            ("alpn", "alpn"),
            ("fingerprint", "client-fingerprint"),
        ],
    );
    copy(&t["utls"], n, &[("fingerprint", "client-fingerprint")]);
    if reality["enabled"] == true
        || reality.get("publicKey").is_some()
        || reality.get("password").is_some()
    {
        copy(
            reality,
            &mut n["reality-opts"],
            &[
                ("publicKey", "public-key"),
                ("password", "public-key"),
                ("public_key", "public-key"),
                ("short_id", "short-id"),
                ("shortId", "short-id"),
            ],
        )
    }
}
fn route_transport(n: &mut Value, k: &str, t: &Value) -> Result<()> {
    let host = t["headers"]["Host"]
        .as_str()
        .or(t["host"].as_str())
        .or(t["host"][0].as_str())
        .unwrap_or_default();
    links::transport(
        n,
        k,
        host,
        t["path"].as_str().unwrap_or_default(),
        t["service_name"]
            .as_str()
            .or(t["serviceName"].as_str())
            .unwrap_or_default(),
    )
}
fn sing(v: &Value, tag: &str) -> Result<Value> {
    let kind = kind(required(v, "type")?)?;
    if v["version"] == "4"
        || v["version"] == "4a"
        || v["tls"].get("certificate_public_key_sha256").is_some()
        || v["tls"]["ech"]["enabled"] == true
        || v["tls"].get("client_key").is_some()
        || v.get("server_ports").is_some()
        || v.get("transport").is_some_and(|t| t.get("type").is_none())
        || v["multiplex"]["enabled"] == true
        || v["tls"].get("certificate").is_some()
        || v["tls"].get("certificate_path").is_some()
    {
        return Err(Error::Invalid("该出站包含需要原生引擎的安全或传输参数"));
    }
    let mut n = node(kind, tag, required(v, "server")?, port(&v["server_port"])?)?;
    copy(
        v,
        &mut n,
        &[
            ("username", "username"),
            ("password", "password"),
            ("method", "cipher"),
            ("uuid", "uuid"),
            ("flow", "flow"),
            ("alter_id", "alterId"),
            ("security", "cipher"),
            ("congestion_control", "congestion-controller"),
            ("udp_relay_mode", "udp-relay-mode"),
            ("detour", "dialer-proxy"),
            ("up_mbps", "up"),
            ("down_mbps", "down"),
        ],
    );
    if kind == "ss" && v["plugin"].is_string() {
        links::plugin(
            &mut n,
            &format!(
                "{};{}",
                v["plugin"].as_str().unwrap_or_default(),
                v["plugin_opts"].as_str().unwrap_or_default()
            ),
        )?
    }
    if kind == "vmess" {
        if n["alterId"].is_null() {
            n["alterId"] = 0.into()
        }
        if n["cipher"].is_null() {
            n["cipher"] = "auto".into()
        }
    }
    if kind == "hysteria2" {
        copy(
            &v["obfs"],
            &mut n,
            &[("type", "obfs"), ("password", "obfs-password")],
        )
    }
    tls(
        &mut n,
        &v["tls"],
        v["tls"]["enabled"] == true,
        &v["tls"]["reality"],
    );
    route_transport(
        &mut n,
        v["transport"]["type"].as_str().unwrap_or_default(),
        &v["transport"],
    )?;
    Ok(n)
}
fn only(v: &Value) -> Result<&Value> {
    match v.as_array().map(Vec::as_slice) {
        Some([one]) => Ok(one),
        _ => Err(Error::Invalid(
            "每个出站应当只有一个服务器和用户，请使用原生引擎处理多路出站",
        )),
    }
}
fn xray(v: &Value, tag: &str) -> Result<Value> {
    let k = kind(required(v, "protocol")?)?;
    let settings = &v["settings"];
    let server = if !settings["address"].is_null() {
        settings
    } else if matches!(k, "vmess" | "vless") {
        only(&settings["vnext"])?
    } else {
        only(&settings["servers"])?
    };
    let user = if server["users"].is_array() {
        only(&server["users"])?
    } else {
        server
    };
    let mut n = node(k, tag, required(server, "address")?, port(&server["port"])?)?;
    copy(
        server,
        &mut n,
        &[("method", "cipher"), ("password", "password")],
    );
    copy(
        user,
        &mut n,
        &[
            ("id", "uuid"),
            ("user", "username"),
            ("pass", "password"),
            ("flow", "flow"),
        ],
    );
    if k == "vmess" {
        n["alterId"] = user["alterId"].as_u64().unwrap_or(0).into();
        n["cipher"] = user["security"].as_str().unwrap_or("auto").into()
    }
    let stream = &v["streamSettings"];
    let net = stream["network"].as_str().unwrap_or("tcp");
    let opts = &stream[format!("{net}Settings")];
    if v["mux"]["enabled"] == true
        || v.get("proxySettings").is_some()
        || stream["tlsSettings"]
            .get("pinnedPeerCertificateChainSha256")
            .is_some()
        || stream["tlsSettings"].get("certificates").is_some()
        || stream["realitySettings"]
            .get("mldsa65Verify")
            .is_some_and(|v| v != "")
        || opts["header"]["type"].as_str().is_some_and(|s| s != "none")
        || user["encryption"].as_str().is_some_and(|s| s != "none")
    {
        return Err(Error::Invalid("此多路复用、加密或伪装方式需要原生引擎"));
    }
    route_transport(&mut n, net, opts)?;
    match stream["security"].as_str().unwrap_or("none") {
        "tls" => tls(&mut n, &stream["tlsSettings"], true, &Value::Null),
        "reality" => tls(
            &mut n,
            &stream["realitySettings"],
            true,
            &stream["realitySettings"],
        ),
        "none" | "" => {}
        _ => return Err(Error::Invalid("该安全层需要原生引擎")),
    }
    Ok(n)
}
pub(super) fn convert(doc: &Value, nodes_only: bool) -> Result<Output> {
    if doc.get("server_port").is_some() && doc.get("outbounds").is_none() {
        return Output::nodes("Shadowsocks JSON", vec![ss(doc)?]);
    }
    if let Some(items) = doc.as_array().or(doc["servers"].as_array()) {
        if items.iter().all(|v| v.is_string()) {
            return Output::nodes(
                "JSON 节点链接",
                items
                    .iter()
                    .map(|v| links::parse(v.as_str().unwrap_or_default()))
                    .collect::<Result<_>>()?,
            );
        }
        if items
            .iter()
            .all(|v| v.get("type").is_some() && v.get("port").is_some())
        {
            return Output::nodes("Clash 节点列表", items.clone());
        }
        return Output::nodes(
            "Shadowsocks SIP008",
            items.iter().map(ss).collect::<Result<_>>()?,
        );
    }
    let items = doc["outbounds"]
        .as_array()
        .ok_or(Error::Invalid("缺少 outbounds 数组"))?;
    let is_xray = items.iter().any(|v| v.get("protocol").is_some());
    let format = if is_xray { "Xray / V2Ray" } else { "sing-box" };
    let mut tags = HashMap::new();
    let mut nodes = vec![];
    let mut groups = vec![];
    let mut first = None;
    for (i, v) in items.iter().enumerate() {
        let k = required(v, if is_xray { "protocol" } else { "type" })?;
        let tag = v["tag"]
            .as_str()
            .filter(|v| !v.is_empty())
            .map(String::from)
            .unwrap_or_else(|| format!("出站 {}", i + 1));
        let dest = match k {
            "freedom" | "direct" => "DIRECT",
            "block" | "blackhole" => "REJECT",
            _ => tag.as_str(),
        };
        if !checked_name(&tag) || tags.insert(tag.clone(), dest.to_string()).is_some() {
            return Err(Error::Invalid("出站名称为空、重名或包含逗号"));
        }
        if first.is_none() {
            first = Some(dest.to_string())
        }
        match k {
            "direct" | "block" | "freedom" | "blackhole" => {}
            "selector" | "urltest" => groups.push(v),
            _ => nodes.push(
                if is_xray {
                    xray(v, &tag)
                } else {
                    sing(v, &tag)
                }
                .map_err(|e| Error::Config(format!("第 {} 个出站 · {e}", i + 1)))?,
            ),
        }
    }
    if nodes_only {
        return Output::nodes(&format!("{format} · 仅节点"), nodes);
    }
    if doc["route"].get("rule_set").is_some()
        || doc["routing"].get("balancers").is_some()
        || doc.get("endpoints").is_some()
        || doc.get("reverse").is_some()
        || doc.get("services").is_some()
    {
        return Err(Error::Invalid(
            "存在独立规则集、端点或均衡器，请使用原生引擎，或明确选择仅提取节点",
        ));
    }
    let mut policies = vec![];
    for g in groups {
        let members = g["outbounds"]
            .as_array()
            .ok_or(Error::Invalid("策略组缺少出站列表"))?
            .iter()
            .map(|name| {
                tags.get(name.as_str().unwrap_or_default())
                    .ok_or(Error::Invalid("策略组引用了不存在的出站"))
            })
            .collect::<Result<Vec<_>>>()?;
        let mut group = json!({"name":required(g,"tag")?,"type":"select","proxies":members});
        if g["type"] == "urltest" {
            group["type"] = "url-test".into();
            group["url"] = g["url"]
                .as_str()
                .unwrap_or("https://www.gstatic.com/generate_204")
                .into();
            group["interval"] = g["interval"]
                .as_str()
                .and_then(|s| s.trim_end_matches('s').parse::<u32>().ok())
                .unwrap_or(300)
                .into()
        }
        policies.push(group)
    }
    let mut routes = vec![];
    let route = &doc[if is_xray { "routing" } else { "route" }];
    if let Some(rows) = route.get("rules") {
        for (i, r) in rows
            .as_array()
            .ok_or(Error::Invalid("路由应为数组"))?
            .iter()
            .enumerate()
        {
            routes.push(
                rules::json_rule(r, is_xray, &tags, "", false)
                    .map_err(|e| Error::Config(format!("第 {} 条路由 · {e}", i + 1)))?,
            )
        }
    }
    let dest = if let Some(tag) = route["final"].as_str() {
        tags.get(tag)
            .ok_or(Error::Invalid("默认出站不存在"))?
            .clone()
    } else {
        first.ok_or(Error::Invalid("没有可用的出站"))?
    };
    routes.push(format!("MATCH,{dest}"));
    let mut result = json!({"proxies":nodes,"rules":routes});
    if !policies.is_empty() || nodes.is_empty() {
        result["proxy-groups"] = Value::Array(policies)
    }
    Output::new(format, result)
}
