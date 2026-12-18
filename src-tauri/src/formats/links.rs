use super::*;
use percent_encoding::percent_decode_str;
use std::collections::HashMap;

fn unescape(s: &str) -> Result<String> {
    percent_decode_str(s)
        .decode_utf8()
        .map(|v| v.into_owned())
        .map_err(|_| Error::Invalid("链接编码无效"))
}
fn split_user(s: &str) -> Result<(String, String)> {
    let (a, b) = s.split_once(':').ok_or(Error::Invalid("缺少认证信息"))?;
    Ok((unescape(a)?, unescape(b)?))
}
fn query(s: &str) -> HashMap<String, String> {
    reqwest::Url::parse("https://example.invalid/")
        .ok()
        .map(|mut u| {
            u.set_query(Some(s));
            u.query_pairs()
                .map(|(k, v)| (k.to_lowercase(), v.into_owned()))
                .collect()
        })
        .unwrap_or_default()
}
fn get<'a>(q: &'a HashMap<String, String>, k: &str) -> &'a str {
    q.get(k).map(String::as_str).unwrap_or_default()
}
fn flag(v: &str) -> bool {
    matches!(v, "1" | "true" | "yes")
}
fn put(n: &mut Value, key: &str, v: &str) {
    if !v.is_empty() {
        n[key] = v.into()
    }
}
pub(super) fn plugin(n: &mut Value, s: &str) -> Result<()> {
    if s.is_empty() {
        return Ok(());
    }
    let mut pieces = s.split(';');
    let kind = match pieces.next() {
        Some("obfs-local" | "simple-obfs" | "obfs") => "obfs",
        Some("v2ray-plugin") => "v2ray-plugin",
        _ => return Err(Error::Invalid("不支持该 Shadowsocks 插件")),
    };
    n["plugin"] = kind.into();
    n["plugin-opts"] = json!({});
    for pair in pieces.filter(|s| !s.is_empty()) {
        let (key, val) = pair.split_once('=').unwrap_or((pair, "true"));
        let key = match key {
            "obfs" => "mode",
            "obfs-host" => "host",
            k => k,
        };
        n["plugin-opts"][key] = if matches!(key, "tls" | "mux" | "skip-cert-verify") {
            flag(val).into()
        } else {
            val.into()
        };
    }
    Ok(())
}
pub(super) fn transport(
    n: &mut Value,
    net: &str,
    host: &str,
    path: &str,
    service: &str,
) -> Result<()> {
    match net {
        "" | "tcp" | "raw" | "none" => {}
        "ws" | "websocket" => {
            n["network"] = "ws".into();
            n["ws-opts"] = json!({"path":if path.is_empty(){"/"}else{path}});
            if !host.is_empty() {
                n["ws-opts"]["headers"] = json!({"Host":host})
            }
        }
        "grpc" => {
            n["network"] = "grpc".into();
            n["grpc-opts"] = json!({"grpc-service-name":if service.is_empty(){path.trim_start_matches('/')}else{service}})
        }
        "http" | "h2" => {
            n["network"] = net.into();
            if net == "h2" {
                n["h2-opts"] = json!({"host":[host],"path":path})
            } else {
                n["http-opts"] = json!({"headers":{"Host":[host]},"path":[path]})
            }
        }
        "httpupgrade" => {
            transport(n, "ws", host, path, "")?;
            n["ws-opts"]["v2ray-http-upgrade"] = true.into();
        }
        _ => return Err(Error::Invalid("不支持该传输方式，请使用对应原生引擎")),
    }
    Ok(())
}
fn vmess(s: &str) -> Result<Value> {
    let v: Value =
        serde_json::from_str(&decode(s)?).map_err(|_| Error::Invalid("VMess 内容不是有效 JSON"))?;
    let field = |k: &str| v[k].as_str().unwrap_or_default();
    let mut n = node(
        "vmess",
        field("ps"),
        required(&v, "add")?,
        port(&v["port"])?,
    )?;
    n["uuid"] = required(&v, "id")?.into();
    n["alterId"] = v["aid"]
        .as_u64()
        .or_else(|| field("aid").parse().ok())
        .unwrap_or(0)
        .into();
    n["cipher"] = if field("scy").is_empty() {
        "auto"
    } else {
        field("scy")
    }
    .into();
    n["tls"] = (field("tls") == "tls").into();
    put(&mut n, "servername", field("sni"));
    put(&mut n, "client-fingerprint", field("fp"));
    if !field("alpn").is_empty() {
        n["alpn"] = json!(field("alpn").split(',').collect::<Vec<_>>())
    }
    transport(
        &mut n,
        field("net"),
        field("host"),
        field("path"),
        field("serviceName"),
    )?;
    Ok(n)
}
fn ssr(s: &str) -> Result<Value> {
    let raw = decode(s)?;
    let (base, params) = raw.split_once("/?").unwrap_or((&raw, ""));
    let q = query(params);
    let pieces = base.rsplitn(6, ':').collect::<Vec<_>>();
    if pieces.len() != 6 {
        return Err(Error::Invalid("SSR 链接不完整"));
    }
    let mut n = node(
        "ssr",
        &decode(get(&q, "remarks"))?,
        pieces[5],
        port(&json!(pieces[4]))?,
    )?;
    n["protocol"] = pieces[3].into();
    n["cipher"] = pieces[2].into();
    n["obfs"] = pieces[1].into();
    n["password"] = decode(pieces[0])?.into();
    for (src, dst) in [
        ("obfsparam", "obfs-param"),
        ("protoparam", "protocol-param"),
    ] {
        put(&mut n, dst, &decode(get(&q, src))?);
    }
    Ok(n)
}
pub fn parse(s: &str) -> Result<Value> {
    let (scheme, body) = s
        .split_once("://")
        .ok_or(Error::Invalid("需要节点分享链接"))?;
    let (body, fragment) = body.split_once('#').unwrap_or((body, ""));
    let name = unescape(fragment)?;
    let (authority, params) = body.split_once('?').unwrap_or((body, ""));
    let q = query(params);
    let key = |k: &str| get(&q, k);
    let kind = match scheme.to_ascii_lowercase().as_str() {
        "ssr" => return ssr(body),
        "vmess" if !body.contains('@') => return vmess(authority),
        "ss" => "ss",
        "vmess" => "vmess",
        "vless" => "vless",
        "trojan" => "trojan",
        "hysteria2" | "hy2" => "hysteria2",
        "hysteria" | "hy" => "hysteria",
        "tuic" => "tuic",
        "anytls" => "anytls",
        "socks" | "socks5" | "socks5h" => "socks5",
        "http" | "https" => "http",
        _ => return Err(Error::Invalid("不支持该节点协议")),
    };
    if !matches!(key("headertype"), "" | "none")
        || !key("pqv").is_empty()
        || !key("ech").is_empty()
        || !key("cert").is_empty()
        || !key("pcs").is_empty()
    {
        return Err(Error::Invalid(
            "此链接含当前无法保留的伪装或证书设置，请改用原生配置",
        ));
    }
    let legacy;
    let authority = if matches!(kind, "ss" | "socks5")
        && !authority.contains('@')
        && !authority.contains(':')
    {
        legacy = decode(authority)?;
        &legacy
    } else {
        authority
    };
    let (user, server) = authority.rsplit_once('@').unwrap_or(("", authority));
    let server = server.trim_end_matches('/');
    if server.contains('/') || server.contains('\\') || server.contains('@') {
        return Err(Error::Invalid("地址不能带路径，订阅地址请使用链接导入"));
    }
    let parsed = reqwest::Url::parse(&format!("node://{server}"))
        .map_err(|_| Error::Invalid("地址格式无效"))?;
    let p = parsed
        .port()
        .or(match kind {
            "http" if scheme.eq_ignore_ascii_case("http") => Some(80),
            "trojan" | "http" | "hysteria2" | "anytls" => Some(443),
            _ => None,
        })
        .ok_or(Error::Invalid("缺少节点端口"))?;
    let mut n = node(kind, &name, parsed.host_str().unwrap_or_default(), p)?;
    if !matches!(kind, "socks5" | "http" | "hysteria") && user.is_empty() {
        return Err(Error::Invalid("缺少节点认证信息"));
    }
    match kind {
        "ss" | "http" | "socks5" => {
            if !user.is_empty() {
                let (a, b) = if user.contains(':') {
                    split_user(user)?
                } else {
                    let raw = unescape(user)?;
                    if raw.contains(':') {
                        split_user(&raw)?
                    } else {
                        let plain = decode(&raw)?;
                        let (k, v) = plain
                            .split_once(':')
                            .ok_or(Error::Invalid("认证格式无效"))?;
                        (k.into(), v.into())
                    }
                };
                n[if kind == "ss" { "cipher" } else { "username" }] = a.into();
                n["password"] = b.into()
            }
            if kind == "ss" {
                plugin(&mut n, key("plugin"))?
            }
            if scheme.eq_ignore_ascii_case("https") {
                n["tls"] = true.into()
            }
        }
        "vmess" | "vless" => {
            n["uuid"] = unescape(user)?.into();
            if kind == "vmess" {
                n["alterId"] = 0.into();
                n["cipher"] = "auto".into()
            }
            if !matches!(key("encryption"), "" | "none" | "auto") {
                return Err(Error::Invalid("不支持该加密扩展"));
            }
            put(&mut n, "flow", key("flow"));
            if !matches!(key("security"), "" | "none" | "tls" | "reality") {
                return Err(Error::Invalid("不支持该安全层"));
            }
            n["tls"] = matches!(key("security"), "tls" | "reality").into();
            if key("security") == "reality" {
                if key("pbk").is_empty() {
                    return Err(Error::Invalid("REALITY 缺少公钥"));
                }
                n["reality-opts"] = json!({"public-key":key("pbk"),"short-id":key("sid")});
            }
        }
        "tuic" => {
            if user.contains(':') {
                let (id, pass) = split_user(user)?;
                n["uuid"] = id.into();
                n["password"] = pass.into()
            } else {
                n["token"] = unescape(user)?.into()
            }
            put(&mut n, "congestion-controller", key("congestion_control"));
            put(&mut n, "udp-relay-mode", key("udp_relay_mode"));
        }
        "hysteria" => {
            put(&mut n, "auth-str", key("auth"));
            put(&mut n, "up", key("upmbps"));
            put(&mut n, "down", key("downmbps"));
            put(&mut n, "protocol", key("protocol"));
            put(&mut n, "obfs", key("obfs"));
        }
        _ => {
            n["password"] = unescape(user)?.into();
            if kind == "hysteria2" {
                put(&mut n, "obfs", key("obfs"));
                put(&mut n, "obfs-password", key("obfs-password"));
                put(&mut n, "ports", key("mport"))
            }
        }
    }
    if matches!(kind, "vless" | "vmess" | "trojan") {
        transport(
            &mut n,
            key("type"),
            key("host"),
            key("path"),
            key("servicename"),
        )?;
    }
    let sni = if key("sni").is_empty() {
        key("peer")
    } else {
        key("sni")
    };
    put(
        &mut n,
        if matches!(kind, "vmess" | "vless") {
            "servername"
        } else {
            "sni"
        },
        sni,
    );
    put(&mut n, "client-fingerprint", key("fp"));
    if !key("alpn").is_empty() {
        n["alpn"] = json!(key("alpn").split(',').collect::<Vec<_>>())
    }
    if flag(key("insecure")) || flag(key("allowinsecure")) {
        n["skip-cert-verify"] = true.into()
    }
    if !key("udp").is_empty() {
        n["udp"] = flag(key("udp")).into()
    }
    if !key("pinsha256").is_empty() {
        return Err(Error::Invalid("请使用原生内核保留证书固定设置"));
    }
    Ok(n)
}
