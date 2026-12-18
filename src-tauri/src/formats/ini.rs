use super::*;
use std::collections::HashMap;
fn parts(s: &str) -> Vec<&str> {
    s.split(',').map(|s| s.trim().trim_matches('"')).collect()
}
fn params(v: &[&str]) -> HashMap<String, String> {
    v.iter()
        .filter_map(|s| s.split_once('='))
        .map(|(k, v)| {
            (
                k.trim().to_ascii_lowercase(),
                v.trim().trim_matches('"').to_string(),
            )
        })
        .collect()
}
fn parse_node(line: &str, qx: bool) -> Result<Value> {
    let (name, raw) = line.split_once('=').ok_or(Error::Invalid("缺少节点定义"))?;
    let parts = parts(raw);
    let q = params(&parts);
    let key = |k: &str| q.get(k).map(String::as_str).unwrap_or_default();
    let scheme = if qx { name.trim() } else { parts[0] }.to_ascii_lowercase();
    let k = match scheme.as_str() {
        "ss" | "shadowsocks" => "ss",
        "https" | "http" => "http",
        "socks5" | "socks5-tls" => "socks5",
        "vmess" | "vless" | "trojan" | "hysteria2" | "tuic" | "anytls" => scheme.as_str(),
        _ => return Err(Error::Invalid("不支持此客户端的节点类型")),
    };
    let (host, p) = if qx {
        parts[0]
            .rsplit_once(':')
            .ok_or(Error::Invalid("缺少服务器地址或端口"))?
    } else {
        if parts.len() < 3 {
            return Err(Error::Invalid("缺少服务器地址或端口"));
        }
        (parts[1], parts[2])
    };
    let mut n = node(
        k,
        if qx { key("tag") } else { name.trim() },
        host,
        port(&json!(p))?,
    )?;
    let pos = |i: usize| {
        parts
            .get(i)
            .filter(|s| !s.contains('='))
            .copied()
            .unwrap_or_default()
    };
    let pick = |a: &str, b: &str| if key(a).is_empty() { key(b) } else { key(a) };
    let secret = key("password");
    match k {
        "vmess" | "vless" => {
            let uid = pick("uuid", "username");
            n["uuid"] = if !uid.is_empty() {
                uid
            } else if !secret.is_empty() {
                secret
            } else if k == "vmess" && !pos(4).is_empty() {
                pos(4)
            } else {
                pos(3)
            }
            .into();
            if k == "vmess" {
                n["cipher"] = "auto".into();
                n["alterId"] = 0.into()
            }
        }
        "ss" => {
            let cipher = pick("encrypt-method", "method");
            n["cipher"] = if cipher.is_empty() { pos(3) } else { cipher }.into();
            n["password"] = if secret.is_empty() { pos(4) } else { secret }.into();
            if !key("obfs").is_empty() {
                links::plugin(
                    &mut n,
                    &format!("obfs;obfs={};obfs-host={}", key("obfs"), key("obfs-host")),
                )?
            }
        }
        "http" | "socks5" => {
            let user = if key("username").is_empty() {
                pos(3)
            } else {
                key("username")
            };
            if !user.is_empty() {
                n["username"] = user.into();
                n["password"] = if secret.is_empty() { pos(4) } else { secret }.into()
            }
        }
        _ => {
            n["password"] = if secret.is_empty() { pos(3) } else { secret }.into();
            if k == "tuic" {
                n["uuid"] = key("uuid").into()
            }
        }
    }
    if scheme == "https"
        || scheme == "socks5-tls"
        || key("tls") == "true"
        || key("over-tls") == "true"
        || matches!(key("obfs"), "wss" | "over-tls")
    {
        n["tls"] = true.into()
    }
    let sni = pick("sni", "tls-host");
    if !sni.is_empty() {
        n[if matches!(k, "vmess" | "vless") {
            "servername"
        } else {
            "sni"
        }] = sni.into()
    }
    if key("skip-cert-verify") == "true" || key("tls-verification") == "false" {
        n["skip-cert-verify"] = true.into()
    }
    if pick("udp-relay", "udp") == "true" {
        n["udp"] = true.into()
    }
    if key("ws") == "true" || matches!(key("obfs"), "ws" | "wss") || key("transport") == "ws" {
        let host = pick("obfs-host", "host");
        let host = if host.is_empty() {
            key("ws-headers").trim_start_matches("Host:").trim()
        } else {
            host
        };
        links::transport(&mut n, "ws", host, pick("ws-path", "obfs-uri"), "")?;
    }
    Ok(n)
}
fn wg(text: &str) -> Result<Output> {
    let mut props = HashMap::new();
    let mut peers = 0;
    for raw in text.lines() {
        let line = raw.split('#').next().unwrap_or_default().trim();
        if line.eq_ignore_ascii_case("[peer]") {
            peers += 1;
            continue;
        }
        if line.is_empty() || line.starts_with([';', '[']) {
            continue;
        }
        let (k, v) = line
            .split_once('=')
            .ok_or(Error::Invalid("WireGuard 字段应使用等号"))?;
        let k = k.trim().to_ascii_lowercase();
        if matches!(k.as_str(), "postup" | "preup" | "postdown" | "predown") {
            return Err(Error::Invalid("不能导入包含系统命令的 WireGuard 配置"));
        }
        props.insert(k, v.trim());
    }
    if peers != 1 {
        return Err(Error::Invalid("仅支持一个 Peer 的 WireGuard 隧道"));
    }
    let get = |k: &str| {
        props
            .get(k)
            .copied()
            .ok_or(Error::Invalid("WireGuard 缺少地址、端点或密钥"))
    };
    let (host, p) = get("endpoint")?
        .rsplit_once(':')
        .ok_or(Error::Invalid("WireGuard 端点无效"))?;
    let mut n = node("wireguard", "WireGuard", host, port(&json!(p))?)?;
    n["private-key"] = get("privatekey")?.into();
    n["public-key"] = get("publickey")?.into();
    n["udp"] = true.into();
    for s in parts(get("address")?) {
        let ip = s.split('/').next().unwrap_or_default();
        n[if ip.contains(':') { "ipv6" } else { "ip" }] = ip.into();
    }
    if let Ok(v) = get("presharedkey") {
        n["pre-shared-key"] = v.into()
    }
    if let Ok(v) = get("allowedips") {
        n["allowed-ips"] = json!(parts(v))
    }
    if let Ok(v) = get("dns") {
        n["dns"] = json!(parts(v));
        n["remote-dns-resolve"] = true.into()
    }
    if let Ok(v) = get("mtu") {
        n["mtu"] = port(&json!(v))?.into()
    }
    Output::nodes("WireGuard", vec![n])
}
pub(super) fn convert(text: &str, nodes_only: bool) -> Result<Output> {
    let lower = text.to_ascii_lowercase();
    if lower.contains("[interface]") {
        return wg(text);
    }
    let format = if lower.contains("[server_local]") {
        "Quantumult X"
    } else {
        "Surge / Loon"
    };
    let mut section = String::new();
    let mut nodes = vec![];
    let mut groups = vec![];
    let mut routes = vec![];
    for (i, s) in text.lines().enumerate() {
        let line = s.trim();
        if line.is_empty() || line.starts_with([';', '#']) || line.starts_with("//") {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line[1..line.len() - 1].trim().to_lowercase();
            continue;
        }
        let result: Result<()> = (|| {
            match section.as_str() {
                "proxy" | "server_local" => {
                    nodes.push(parse_node(line, section == "server_local")?)
                }
                _ if nodes_only => {}
                "rule" | "rules" | "filter_local" => routes.push(rules::line(line, "", false)?),
                "proxy group" | "proxy-group" | "policy" => {
                    let (lhs, rhs) = line
                        .split_once('=')
                        .ok_or(Error::Invalid("策略组格式错误"))?;
                    let parts = parts(rhs);
                    let (name, kind) = if section == "policy" {
                        (parts[0], lhs.trim())
                    } else {
                        (lhs.trim(), parts[0])
                    };
                    let kind = match kind.to_lowercase().as_str() {
                        "select" | "static" => "select",
                        "url-test" | "url-latency-benchmark" | "url-latency-benchmarking" => {
                            "url-test"
                        }
                        "fallback" | "available" => "fallback",
                        "load-balance" | "round-robin" => "load-balance",
                        _ => return Err(Error::Invalid("策略组不支持自动转换")),
                    };
                    let q = params(&parts);
                    let members = parts
                        .iter()
                        .skip(1)
                        .filter(|v| !v.contains('='))
                        .map(|s| rules::target(s))
                        .collect::<Result<Vec<_>>>()?;
                    let mut g = json!({"name":name,"type":kind,"proxies":members});
                    if kind != "select" {
                        g["url"] = q
                            .get("url")
                            .map(String::as_str)
                            .unwrap_or("https://www.gstatic.com/generate_204")
                            .into();
                        g["interval"] = q
                            .get("interval")
                            .and_then(|s| s.parse::<u32>().ok())
                            .unwrap_or(300)
                            .into();
                    }
                    groups.push(g)
                }
                "server_remote" | "filter_remote" | "remote rule" | "remote proxy" | "script"
                | "mitm" | "url rewrite" | "rewrite_local" | "rewrite_remote" => {
                    return Err(Error::Invalid(
                        "包含远程引用、脚本或重写，无法完整转换。可选择仅提取静态节点",
                    ));
                }
                "general" | "dns" | "host" | "hostname" | "replica" | "http" | "url reject"
                | "task_local" | "resource_parser" | "env" | "myfilter" => {}
                _ => return Err(Error::Invalid("存在无法识别的配置段，可选择仅提取节点")),
            }
            Ok(())
        })();
        result.map_err(|e| Error::Config(format!("第 {} 行 · {e}", i + 1)))?;
    }
    if nodes_only {
        return Output::nodes(&format!("{format} · 仅节点"), nodes);
    }
    if nodes.is_empty() {
        return Err(Error::Invalid("缺少静态节点，只有规则时请使用「导入规则」"));
    }
    let mut out = json!({"proxies":nodes});
    if !groups.is_empty() {
        out["proxy-groups"] = groups.into()
    }
    if !routes.is_empty() {
        out["rules"] = routes.into()
    }
    Output::new(format, out)
}
