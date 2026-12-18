use crate::error::{Error, Result};
use crate::{
    backup::Plan,
    enhance::Extension,
    network::Network,
    subscription::{Options, Usage},
};
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value};
use std::{
    fs,
    io::{Read, Write},
    path::Path,
};
use uuid::Uuid;

const MAX_BYTES: u64 = 8 * 1024 * 1024;
const LOCAL: &str = "proxy-groups:\n  - name: 本地出口\n    type: select\n    proxies: [DIRECT]\nrules: ['MATCH,本地出口']\n";

#[derive(Clone, Serialize, Deserialize, Debug, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    #[default]
    Rule,
    Global,
    Direct,
}

#[derive(Clone, Serialize, Deserialize, PartialEq)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub updated: i64,
    pub url: Option<String>,
    pub yaml: String,
    #[serde(default)]
    pub format: String,
    #[serde(default)]
    pub options: Options,
    #[serde(default)]
    pub usage: Usage,
    #[serde(default)]
    pub extension: Extension,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Settings {
    pub active: String,
    pub profiles: Vec<Profile>,
    pub port: u16,
    pub mode: Mode,
    #[serde(default)]
    pub global: Extension,
    #[serde(default)]
    pub network: Network,
    #[serde(default)]
    pub backup: Plan,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            active: "local".into(),
            port: 17890,
            mode: Mode::Rule,
            global: Extension::default(),
            network: Network::default(),
            backup: Plan::default(),
            profiles: vec![Profile {
                id: "local".into(),
                name: "本地直连".into(),
                updated: 0,
                url: None,
                yaml: LOCAL.into(),
                format: "Clash YAML".into(),
                options: Options::default(),
                usage: Usage::default(),
                extension: Extension::default(),
            }],
        }
    }
}
pub fn atomic_write(path: &Path, data: &[u8]) -> Result<()> {
    let mut tmp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(Error::Invalid("目录无效"))?)?;
    tmp.write_all(data)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path).map_err(|e| e.error)?;
    Ok(())
}
pub fn read_text(src: impl Read) -> Result<String> {
    let mut bytes = Vec::new();
    src.take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(Error::Invalid("配置不能超过 8 MiB"));
    }
    String::from_utf8(bytes).map_err(|_| Error::Invalid("请导入 UTF-8 编码的配置或规则文本"))
}
// Mihomo 的 DNS 域名树只接受占满一个标签的 *。部分标签内的 * 用
// 本地规则集匹配，限制为一个标签内的字符，不扩展到其他层级。
fn dns_pattern(domain: &str) -> Option<String> {
    if !domain.contains('*')
        || domain.len() > 253
        || !domain
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-_*".contains(&b))
    {
        return None;
    }
    let mut partial = false;
    let mut parts = Vec::new();
    for label in domain.split('.') {
        if label.is_empty() || label.len() > 63 || label.matches('*').count() > 1 {
            return None;
        }
        if label == "*" {
            parts.push("[^.]+".to_string());
        } else {
            partial |= label.contains('*');
            parts.push(label.replace('*', "[^.]*"));
        }
    }
    partial.then(|| format!(r"DOMAIN-REGEX,^{}$", parts.join(r"\.")))
}

fn adapt_dns_policies(cfg: &mut Mapping, logs: &mut Vec<String>) -> Result<()> {
    let mut serial = 0;
    let mut count = 0;
    for field in ["nameserver-policy", "proxy-server-nameserver-policy"] {
        let Some(policies) = cfg
            .get_mut("dns")
            .and_then(|v| v.get_mut(field))
            .and_then(Value::as_mapping_mut)
        else {
            continue;
        };
        let mut rebuilt = Mapping::new();
        let original = std::mem::take(policies);
        for (key, servers) in original {
            let Some(rule) = key.as_str().and_then(dns_pattern) else {
                if rebuilt.insert(key, servers).is_some() {
                    return Err(Error::Invalid("DNS 规则集名称冲突"));
                }
                continue;
            };
            let providers = cfg
                .entry("rule-providers".into())
                .or_insert_with(|| Value::Mapping(Mapping::new()))
                .as_mapping_mut()
                .ok_or(Error::Invalid("规则集合格式不正确"))?;
            let name = loop {
                serial += 1;
                let name = format!("whzhuke-dns-{serial}");
                if !providers.contains_key(&name) {
                    break name;
                }
            };
            let provider = serde_yaml_ng::to_value(serde_json::json!({
               "type":"inline","behavior":"classical","payload":[rule]
            }))?;
            providers.insert(name.clone().into(), provider);
            rebuilt.insert(format!("rule-set:{name}").into(), servers);
            count += 1;
        }
        cfg["dns"][field] = Value::Mapping(rebuilt);
    }
    if count > 0 {
        logs.push(format!(
            "已将 {count} 条 DNS 域名片段通配策略转换为内联规则集"
        ));
    }
    Ok(())
}

impl Profile {
    pub fn new(name: &str, url: Option<String>, yaml: String) -> Result<Self> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 64 {
            return Err(Error::Invalid("配置名称应为 1 到 64 个字符"));
        }
        if yaml.len() as u64 > MAX_BYTES {
            return Err(Error::Invalid("配置不能超过 8 MiB"));
        }
        Ok(Self {
            id: Uuid::new_v4().to_string(),
            name: name.into(),
            url,
            yaml,
            format: String::new(),
            options: Options::default(),
            usage: Usage::default(),
            extension: Extension::default(),
            updated: chrono::Utc::now().timestamp(),
        })
    }
    // 订阅只提供出站和分流策略。监听器、控制端、脚本和文件路径由客户端掌管。
    pub fn render(
        &self,
        settings: &Settings,
        api: &str,
        key: &str,
        tun: bool,
    ) -> Result<(String, Vec<String>)> {
        let port = settings.port;
        let mode = &settings.mode;
        settings.network.validate(port)?;
        let mut doc: Value = serde_yaml_ng::from_str(&self.yaml)?;
        doc.apply_merge()?;
        let mut raw: Mapping = serde_yaml_ng::from_value(doc)?;
        // 仅节点订阅会自动获得默认出口。追加前置规则时也必须保留这个兜底。
        let needs_default = !raw.contains_key("rules")
            && (!settings.global.rules.is_empty() || !self.extension.rules.is_empty());
        let mut logs = settings.global.apply(&mut raw, &self.name)?;
        logs.extend(self.extension.apply(&mut raw, &self.name)?);
        let mut cfg = Mapping::new();
        for k in [
            "proxies",
            "proxy-groups",
            "proxy-providers",
            "rule-providers",
            "rules",
            "sub-rules",
            "hosts",
            "dns",
            "sniffer",
            "ipv6",
        ] {
            if let Some(v) = raw.remove(k) {
                cfg.insert(k.into(), v);
            }
        }
        if let Some(dns) = cfg.get_mut("dns").and_then(Value::as_mapping_mut) {
            dns.remove("listen");
        }
        for field in ["proxy-providers", "rule-providers"] {
            if let Some(providers) = cfg.get_mut(field).and_then(Value::as_mapping_mut) {
                for v in providers.values_mut() {
                    let map = v
                        .as_mapping_mut()
                        .ok_or(Error::Invalid("代理或规则集合格式不正确"))?;
                    if !matches!(
                        map.get("type").and_then(Value::as_str),
                        Some("http" | "inline")
                    ) {
                        return Err(Error::Invalid("仅支持 http 和 inline 类型的集合"));
                    }
                    map.remove("path");
                }
            }
        }
        if !cfg.contains_key("rules")
            && !cfg.contains_key("proxies")
            && !cfg.contains_key("proxy-providers")
        {
            return Err(Error::Invalid(
                "未找到代理节点或规则，请使用 Clash YAML 格式的订阅",
            ));
        }
        if !cfg.contains_key("proxy-groups") {
            let mut names: Vec<_> = cfg
                .get("proxies")
                .and_then(Value::as_sequence)
                .into_iter()
                .flatten()
                .filter_map(|n| n.get("name")?.as_str())
                .collect();
            let providers: Vec<_> = cfg
                .get("proxy-providers")
                .and_then(Value::as_mapping)
                .into_iter()
                .flat_map(|v| v.keys())
                .filter_map(Value::as_str)
                .collect();
            if names.is_empty() && providers.is_empty() {
                names.push("DIRECT")
            }
            let group = serde_json::json!([{"name":"逐科出口","type":"select","proxies":names,"use":providers}]);
            cfg.insert("proxy-groups".into(), serde_yaml_ng::to_value(group)?);
        }
        let has_fallback = cfg
            .get("rules")
            .and_then(Value::as_sequence)
            .is_some_and(|items| {
                items.iter().filter_map(Value::as_str).any(|line| {
                    line.split_once(',')
                        .is_some_and(|(kind, _)| kind.trim().eq_ignore_ascii_case("MATCH"))
                })
            });
        if !cfg.contains_key("rules") || needs_default && !has_fallback {
            let name = cfg
                .get("proxy-groups")
                .and_then(|g| g.get(0))
                .and_then(|g| g.get("name"))
                .and_then(Value::as_str)
                .ok_or(Error::Invalid("需要至少一个策略组"))?;
            let fallback = Value::String(format!("MATCH,{name}"));
            cfg.entry("rules".into())
                .or_insert_with(|| Value::Sequence(vec![]))
                .as_sequence_mut()
                .ok_or(Error::Invalid("规则必须为列表"))?
                .push(fallback);
        }
        let dropped = raw
            .keys()
            .filter_map(|k| k.as_str())
            .take(40)
            .collect::<Vec<_>>();
        if !dropped.is_empty() {
            logs.push(format!("由应用接管或忽略的字段 · {}", dropped.join("、")));
        }
        let managed = serde_json::json!({
         "mixed-port":port,"bind-address":"127.0.0.1","allow-lan":false,"mode":mode,"log-level":"info",
         "external-controller":api,"secret":key,"profile":{"store-selected":true},
         "tun":{"enable":tun,"stack":"mixed","auto-route":true,"auto-detect-interface":true,"dns-hijack":["any:53"]}
        });
        cfg.extend(serde_yaml_ng::from_value::<Mapping>(
            serde_yaml_ng::to_value(managed)?,
        )?);
        settings.network.apply(&mut cfg, tun)?;
        adapt_dns_policies(&mut cfg, &mut logs)?;
        Ok((serde_yaml_ng::to_string(&cfg)?, logs))
    }
}
impl Settings {
    pub fn load(dir: &Path) -> Result<Self> {
        let p = dir.join("profiles.json");
        if !p.try_exists()? {
            return Ok(Self::default());
        }
        Ok(serde_json::from_slice(&fs::read(p)?)?)
    }
    pub fn save(&self, dir: &Path) -> Result<()> {
        self.validate()?;
        if self.backup.on_change && dir.join("profiles.json").try_exists()? {
            crate::backup::snapshot(dir, &Self::load(dir)?)?;
        }
        atomic_write(&dir.join("profiles.json"), &serde_json::to_vec(self)?)
    }
    pub fn find(&self, id: &str) -> Result<&Profile> {
        self.profiles
            .iter()
            .find(|p| p.id == id)
            .ok_or(Error::Invalid("配置不存在"))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn untrusted_settings_are_overridden() -> Result<()> {
        let p=Profile::new("test",None,"rules: [ 'MATCH,DIRECT' ]\nallow-lan: true\nexternal-controller: 0.0.0.0:1234\ntun: {enable: true}\ndns: {listen: '0.0.0.0:53'}\nlisteners: [x]\npost-up: echo".into())?;
        let v: Value = serde_yaml_ng::from_str(
            &p.render(&Settings::default(), "127.0.0.1:9000", "secret", false)?
                .0,
        )?;
        assert_eq!(v["external-controller"], "127.0.0.1:9000");
        assert_eq!(v["allow-lan"], false);
        assert_eq!(v["tun"]["enable"], false);
        for k in ["post-up", "listeners"] {
            assert!(v.get(k).is_none())
        }
        assert!(v["dns"].get("listen").is_none());
        Ok(())
    }
    #[test]
    fn partial_dns_wildcards_preserve_order_and_resolvers() -> Result<()> {
        let yaml = r#"
rules: ['MATCH,DIRECT']
rule-providers:
  whzhuke-dns-1: {type: inline, behavior: domain, payload: [example.org]}
dns:
  enable: true
  nameserver: ['127.0.0.1']
  nameserver-policy:
    '*.example.org': '127.0.0.1'
    '*.media*.test': ['127.0.0.2', '127.0.0.3']
    'rule-set:whzhuke-dns-1': '127.0.0.4'
  proxy-server-nameserver: ['127.0.0.1']
  proxy-server-nameserver-policy:
    'cdn*.test': '127.0.0.5'
"#;
        let profile = Profile::new("test", None, yaml.into())?;
        let (runtime, logs) =
            profile.render(&Settings::default(), "127.0.0.1:9090", "test", false)?;
        let v: Value = serde_yaml_ng::from_str(&runtime)?;
        let policy = &v["dns"]["nameserver-policy"];
        let keys = policy
            .as_mapping()
            .ok_or(Error::Invalid("DNS 策略丢失"))?
            .keys()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>();
        assert_eq!(
            keys,
            [
                "*.example.org",
                "rule-set:whzhuke-dns-2",
                "rule-set:whzhuke-dns-1"
            ]
        );
        assert_eq!(
            policy["rule-set:whzhuke-dns-2"],
            serde_yaml_ng::to_value(["127.0.0.2", "127.0.0.3"])?
        );
        assert_eq!(
            v["dns"]["proxy-server-nameserver-policy"]["rule-set:whzhuke-dns-3"],
            "127.0.0.5"
        );
        let sets = &v["rule-providers"];
        assert_eq!(sets["whzhuke-dns-1"]["payload"][0], "example.org");
        assert_eq!(
            sets["whzhuke-dns-2"]["payload"][0],
            r"DOMAIN-REGEX,^[^.]+\.media[^.]*\.test$"
        );
        assert_eq!(
            sets["whzhuke-dns-3"]["payload"][0],
            r"DOMAIN-REGEX,^cdn[^.]*\.test$"
        );
        assert_eq!(profile.yaml, yaml);
        assert!(logs.iter().any(|s| s.contains("2 条 DNS")));
        assert_eq!(
            profile
                .render(&Settings::default(), "127.0.0.1:9090", "test", false)?
                .0,
            runtime
        );
        Ok(())
    }
    #[test]
    fn standard_and_unsupported_policies_stay_unchanged() {
        for key in [
            "geosite:cn",
            "rule-set:group",
            "*.example.org",
            "test.*.org",
            "+.example.net",
            "test.org",
            "*.x(y)*.test",
            "bad..a*.org",
            "x**.org",
            "example.net,host*.test",
        ] {
            assert!(dns_pattern(key).is_none());
        }
    }
    #[test]
    #[ignore = "需要经校验的内核和本机回环端口"]
    fn dns_policy_routing() -> Result<()> {
        use std::{net::UdpSocket, thread, time::Duration};
        // 每个应答器只返回一个文档地址，实测策略选择不依赖公网 DNS。
        fn resolver(last: u8, requests: usize) -> Result<u16> {
            let socket = UdpSocket::bind(("127.0.0.1", 0))?;
            let port = socket.local_addr()?.port();
            socket.set_read_timeout(Some(Duration::from_secs(12)))?;
            thread::spawn(move || -> std::io::Result<()> {
                for _ in 0..requests {
                    let mut buf = [0u8; 1500];
                    let (n, from) = socket.recv_from(&mut buf)?;
                    if n < 17 {
                        continue;
                    }
                    let Some(end) = buf[12..n]
                        .iter()
                        .position(|b| *b == 0)
                        .map(|i| i + 17)
                        .filter(|end| *end <= n)
                    else {
                        continue;
                    };
                    let mut answer = buf[..end].to_vec();
                    // 原 ID 与问题，成功标志，1 个问题和 1 条 A 记录。
                    answer[2..12].copy_from_slice(&[0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0]);
                    answer.extend_from_slice(&[
                        0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 30, 0, 4, 192, 0, 2, last,
                    ]);
                    socket.send_to(&answer, from)?;
                }
                Ok(())
            });
            Ok(port)
        }
        let dir = tempfile::tempdir()?;
        let mut core = crate::core::Core::new(dir.path())?;
        let mut cfg = Settings {
            port: crate::core::free_port()?,
            ..Settings::default()
        };
        let normal = resolver(1, 2)?;
        let special = resolver(2, 2)?;
        cfg.network.dns = format!(
            "enable: true\nnameserver: [udp://127.0.0.1:{normal}]\nnameserver-policy:\n  '*.media*.test': 'udp://127.0.0.1:{special}'"
        );
        core.start(&cfg)?;
        let api = core.api()?;
        for (host, last) in [
            ("a.media.test", 2),
            ("a.media42.test", 2),
            ("a.b.media42.test", 1),
            ("a.media.bad.test", 1),
        ] {
            let res = api.request(
                reqwest::Method::GET,
                &["dns", "query"],
                &[("name", host), ("type", "A")],
                None,
            )?;
            assert_eq!(
                res["Answer"][0]["data"],
                format!("192.0.2.{last}"),
                "{host}"
            );
        }
        core.stop()
    }
    #[test]
    fn reject_non_clash() {
        let mut p = Settings::default().profiles.remove(0);
        p.yaml = "hello: 1".into();
        assert!(p.render(&Settings::default(), "a", "b", false).is_err());
    }
}
