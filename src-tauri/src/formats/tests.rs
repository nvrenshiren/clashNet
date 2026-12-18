use super::*;
fn parsed(input: &str) -> Result<Value> {
    Ok(serde_yaml_ng::from_str(&convert(input, false)?.text)?)
}
const SING: &str = r#"{
    // local example
    "outbounds":[{"type":"selector","tag":"出口","outbounds":["alpha","local"]},{"type":"socks","tag":"alpha","server":"192.0.2.1","server_port":1080},{"type":"direct","tag":"local"}],
    "route":{"final":"出口","rules":[{"domain_suffix":["example.org","example.net"],"port":443,"outbound":"local"}]}
}"#;
const XRAY: &str = r#"{"outbounds":[{"protocol":"vless","tag":"n","settings":{"vnext":[{"address":"example.org","port":443,"users":[{"id":"36bdb688-cf08-4027-a453-067c024e8c97","encryption":"none"}]}]},"streamSettings":{"network":"ws","security":"tls","wsSettings":{"path":"/demo"}}},{"tag":"deny","protocol":"blackhole"}],"routing":{"rules":[{"type":"field","domain":["full:example.net"],"outboundTag":"deny"}]}}"#;
const SURGE: &str = "[Proxy]\nnode = ss, 192.0.2.1, 8388, encrypt-method=aes-128-gcm, password=demo\n[Proxy Group]\nedge = select, node, DIRECT\n[Rule]\nFINAL,edge";
const QX: &str = "[server_local]\nshadowsocks=192.0.2.1:443, method=aes-128-gcm, password=test, tag=abc\n[filter_local]\nhost-suffix, example.org, direct\nfinal,abc";

#[test]
fn share_links_and_subscriptions() -> Result<()> {
    let auth = URL_SAFE_NO_PAD.encode("aes-128-gcm:a:b");
    let raw = format!(
        "ss://{auth}@example.org:8388#%E8%8A%82%E7%82%B9\nhttps://user:p%40ss@[2001:db8::1]:8443#节点\nhy2://demo@example.org?sni=example.net"
    );
    let data = parsed(&raw)?;
    for enc in [STANDARD.encode(&raw), URL_SAFE_NO_PAD.encode(&raw)] {
        let lines = format!("\u{feff}{}\r\n{}", &enc[..12], &enc[12..]);
        assert_eq!(parsed(&lines)?, data);
    }
    let p = &data["proxies"];
    assert_eq!(p[0]["password"], "a:b");
    assert_eq!(p[1]["name"], "节点 (2)");
    assert_eq!(p[1]["password"], "p@ss");
    assert_eq!(p[1]["server"], "2001:db8::1");
    assert_eq!(p[2]["type"], "hysteria2");
    assert_eq!(p[2]["sni"], "example.net");
    Ok(())
}
#[test]
fn legacy_and_transport() -> Result<()> {
    let encoded=STANDARD.encode(r#"{"v":"2","ps":"vm","add":"example.org","port":"443","id":"36bdb688-cf08-4027-a453-067c024e8c97","net":"ws","tls":"tls","path":"/s"}"#);
    let raw = format!(
        "vmess://{encoded}\nvless://36bdb688-cf08-4027-a453-067c024e8c97@example.org:443?security=reality&pbk=example&sid=e1&type=grpc&serviceName=rpc#edge\nss://{}",
        STANDARD.encode("aes-128-gcm:pass@example.org:80")
    );
    let p = &parsed(&raw)?["proxies"];
    assert_eq!(p[0]["ws-opts"]["path"], "/s");
    assert_eq!(p[1]["grpc-opts"]["grpc-service-name"], "rpc");
    assert_eq!(p[1]["reality-opts"]["short-id"], "e1");
    assert_eq!(p[2]["cipher"], "aes-128-gcm");
    Ok(())
}
#[test]
fn formats_and_json_routes() -> Result<()> {
    let s = parsed(SING)?;
    assert_eq!(s["proxy-groups"][0]["proxies"], json!(["alpha", "DIRECT"]));
    let first = required_rule(&s)?;
    assert!(first.starts_with("AND,") && first.contains("OR,") && first.ends_with(",DIRECT"));
    assert_eq!(s["rules"][1], "MATCH,出口");
    let x = parsed(XRAY)?;
    assert_eq!(x["rules"], json!(["DOMAIN,example.net,REJECT", "MATCH,n"]));
    assert_eq!(x["proxies"][0]["ws-opts"]["path"], "/demo");
    let sip = parsed(
        r#"{"version":1,"servers":[{"remarks":"SS","server":"192.0.2.1","server_port":443,"method":"aes-128-gcm","password":"test"}]}"#,
    )?;
    assert_eq!(sip["proxies"][0]["name"], "SS");
    assert_eq!(
        parsed("{rules: ['MATCH,DIRECT']}")?["rules"][0],
        "MATCH,DIRECT"
    );
    assert_eq!(
        parsed("// example\n{\"rules\":[\"MATCH,DIRECT\"]}")?["rules"][0],
        "MATCH,DIRECT"
    );
    assert_eq!(
        parsed("[{type: http, name: test, server: example.org, port: 80}]")?["proxies"][0]["name"],
        "test"
    );
    Ok(())
}
fn required_rule(s: &Value) -> Result<&str> {
    s["rules"][0].as_str().ok_or(Error::Invalid("缺少路由"))
}
#[test]
fn ini_and_wireguard() -> Result<()> {
    assert_eq!(parsed(SURGE)?["rules"][0], "MATCH,edge");
    assert_eq!(parsed(QX)?["rules"][0], "DOMAIN-SUFFIX,example.org,DIRECT");
    let extra = format!("{SURGE}\n[Script]\na = b");
    assert!(convert(&extra, false).is_err());
    assert_eq!(convert(&extra, true)?.summary()?["rules"], 0);
    let wg = "[Interface]\nAddress = 192.0.2.2/32\nPrivateKey = dummy\n[Peer]\nPublicKey = test\nEndpoint = [2001:db8::1]:51820\nAllowedIPs = 0.0.0.0/0";
    assert_eq!(parsed(wg)?["proxies"][0]["server"], "2001:db8::1");
    for suffix in ["\n[Peer]", "\nPostUp = noop"] {
        assert!(convert(&format!("{wg}{suffix}"), true).is_err())
    }
    Ok(())
}
#[test]
fn policy_import_is_ordered_and_explicit() -> Result<()> {
    let many = json!({"rules":[{"domain_suffix":(0..500).map(|i|format!("d{i}.example.org")).collect::<Vec<_>>()}]});
    assert_eq!(
        rules::convert(&many.to_string(), "DIRECT", false)?.len(),
        500
    );
    let r = rules::convert(
        "# header\npayload:\n - '+.example.org'\n - '192.0.2.1'\n - '+.example.org'\n - 'FINAL,REJECT'",
        "DIRECT",
        false,
    )?;
    assert_eq!(
        r,
        [
            "DOMAIN-SUFFIX,example.org,DIRECT",
            "IP-CIDR,192.0.2.1/32,DIRECT",
            "MATCH,REJECT"
        ]
    );
    assert_eq!(
        rules::convert(
            "0.0.0.0 example.org example.net # hosts\n||example.org^\nIP-CIDR,192.0.2.0/24,DIRECT,no-resolve",
            "REJECT",
            true
        )?,
        [
            "DOMAIN,example.org,REJECT",
            "DOMAIN,example.net,REJECT",
            "DOMAIN-SUFFIX,example.org,REJECT",
            "IP-CIDR,192.0.2.0/24,REJECT,no-resolve"
        ]
    );
    for bad in [
        "||^",
        "1.1.1.1/99",
        "@@||example.net^",
        "URL-REGEX,x,DIRECT",
        r#"{"rules":[{"domain":["example.net"],"invert":true}]}"#,
    ] {
        assert!(rules::convert(bad, "REJECT", false).is_err())
    }
    Ok(())
}
#[test]
fn unsupported_rows_fail_without_exposing_link() {
    let raw = "socks5://192.0.2.1:1080\nss://secret@host:99999#secret";
    let err = convert(raw, false)
        .err()
        .map(|e| e.to_string())
        .unwrap_or_default();
    assert!(err.contains("第 2 行") && !err.contains("secret"));
    for raw in [
        "<html>test</html>",
        "",
        "payload: [abc]",
        "http://host/sub/abc",
        "ss://invalid",
        "vless://id@host:443?security=reality",
        "trojan://secret@host:443?type=unsupported",
    ] {
        assert!(convert(raw, false).is_err())
    }
}

#[test]
#[ignore = "需要已验证的 Mihomo 内核及空闲回环端口"]
fn real_import_and_batch() -> Result<()> {
    use crate::app::{App, handle};
    use std::sync::{Arc, Mutex};
    let tmp = tempfile::tempdir()?;
    let mut app = App::open(tmp.path().to_owned())?;
    app.cfg.port = crate::core::free_port()?;
    let state = Arc::new(Mutex::new(app));
    let call = |v: Value| handle(state.clone(), serde_json::from_value(v)?);
    let manage = |v: Value| call(json!({"type":"manage","request":v}));
    call(json!({"type":"start"}))?;
    let mut id = Value::Null;
    for (idx, raw) in [
        SING,
        XRAY,
        SURGE,
        QX,
        &STANDARD.encode("socks5://192.0.2.1:1080#sample"),
    ]
    .iter()
    .enumerate()
    {
        let status = call(json!({"type":"import","name":format!("示例 {idx}"),"yaml":raw}))?;
        id = status["profiles"][idx + 1]["id"].clone();
        call(json!({"type":"activate","id":id}))?;
    }
    let original = manage(json!({"op":"profile","id":id}))?;
    let request = json!({"op":"batchRules","id":id,"stamp":original["stamp"],"text":"host-suffix, example.net, direct\n192.0.2.1","policy":"REJECT","force":false});
    manage(request.clone())?;
    assert!(manage(request).is_err());
    let applied = call(json!({"type":"rules"}))?;
    assert_eq!(applied["rules"][0]["payload"], "example.net");
    assert_eq!(applied["rules"][1]["proxy"], "REJECT");
    assert_eq!(applied["rules"][2]["proxy"], "逐科出口");
    let current = manage(json!({"op":"profile","id":id}))?;
    assert!(manage(json!({"op":"remoteRules","id":id,"stamp":current["stamp"],"name":"test","url":"https://example.org/test.mrs","format":"mrs","behavior":"classical","policy":"DIRECT"})).is_err());
    assert_eq!(call(json!({"type":"rules"}))?["rules"], applied["rules"]);
    call(json!({"type":"stop"}))?;
    Ok(())
}
