//! 仅使用编译时固定的官方压缩包。每次启用验证摘要，解包到会话临时目录。
use crate::{
    config::{Settings, atomic_write},
    core,
    error::{Error, Result},
    formats,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::{Cursor, Read},
    net::{Ipv4Addr, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;
const MAX: u64 = 150 * 1024 * 1024;
#[derive(Deserialize)]
struct Asset {
    file: String,
    sha256: String,
}
#[derive(Deserialize)]
struct Item {
    repo: String,
    version: String,
    assets: BTreeMap<String, Asset>,
}
fn catalog() -> Result<BTreeMap<String, Item>> {
    Ok(serde_json::from_str(include_str!(
        "../resources/engines.json"
    ))?)
}
fn current(item: &Item) -> Result<&Asset> {
    item.assets
        .get(&format!(
            "{}-{}",
            std::env::consts::OS,
            std::env::consts::ARCH
        ))
        .ok_or(Error::Invalid("当前系统或架构没有可用的引擎包"))
}
pub fn list(dir: &Path) -> Result<Value> {
    let mut items = vec![];
    for (name, item) in catalog()? {
        let asset = current(&item)?;
        items.push(json!({"name":name,"version":item.version,"installed":dir.join(&asset.file).is_file(),"repo":item.repo}));
    }
    Ok(Value::Array(items))
}
fn item(name: &str) -> Result<Item> {
    catalog()?.remove(name).ok_or(Error::Invalid("未知的引擎"))
}
fn read_limited(r: impl Read) -> Result<Vec<u8>> {
    let mut v = Vec::new();
    r.take(MAX + 1).read_to_end(&mut v)?;
    if v.is_empty() || v.len() as u64 > MAX {
        return Err(Error::Invalid("引擎包为空或过大"));
    }
    Ok(v)
}
fn verify(v: &[u8], a: &Asset) -> Result<()> {
    if format!("{:x}", Sha256::digest(v)) != a.sha256 {
        return Err(Error::Invalid("引擎 SHA-256 不匹配，请重新下载"));
    }
    Ok(())
}
pub fn download(dir: &Path, name: &str) -> Result<()> {
    let item = item(name)?;
    let a = current(&item)?;
    let url = format!(
        "https://github.com/{}/releases/download/{}/{}",
        item.repo, item.version, a.file
    );
    let response = reqwest::blocking::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(150))
        .build()?
        .get(url)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| Error::Http(e.without_url()))?;
    let data = read_limited(response)?;
    verify(&data, a)?;
    atomic_write(&dir.join(&a.file), &data)
}
pub fn remove(dir: &Path, name: &str) -> Result<()> {
    let path = dir.join(&current(&item(name)?)?.file);
    if path.try_exists()? {
        fs::remove_file(path)?
    }
    Ok(())
}
fn binary(dir: &Path, name: &str, folder: &Path) -> Result<PathBuf> {
    let item = item(name)?;
    let a = current(&item)?;
    let data = read_limited(
        fs::File::open(dir.join(&a.file)).map_err(|_| Error::Invalid("请先下载此引擎"))?,
    )?;
    verify(&data, a)?;
    let bin = format!("{}{}", name, std::env::consts::EXE_SUFFIX);
    let path = folder.join(&bin);
    let err = || Error::Invalid("未找到引擎可执行文件");
    let bytes = if a.file.ends_with(".zip") {
        let mut archive = zip::ZipArchive::new(Cursor::new(data)).map_err(std::io::Error::from)?;
        if name != "sing-box" {
            for resource in ["geoip.dat", "geosite.dat"] {
                if let Ok(entry) = archive.by_name(resource) {
                    atomic_write(&folder.join(resource), &read_limited(entry)?)?;
                }
            }
        }
        let member = archive
            .file_names()
            .find(|p| p.rsplit('/').next() == Some(bin.as_str()))
            .ok_or_else(err)?
            .to_owned();
        read_limited(archive.by_name(&member).map_err(std::io::Error::from)?)?
    } else {
        #[cfg(unix)]
        {
            let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(Cursor::new(data)));
            let mut bytes = None;
            for entry in archive.entries()? {
                let e = entry?;
                if e.header().entry_type().is_file() && e.path()?.file_name() == Some(bin.as_ref())
                {
                    bytes = Some(read_limited(e)?);
                    break;
                }
            }
            bytes.ok_or_else(err)?
        }
        #[cfg(not(unix))]
        {
            return Err(err());
        }
    };
    atomic_write(&path, &bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700))?;
    }
    Ok(path)
}
fn check_fields(v: &Value) -> Result<()> {
    match v {
        Value::Array(rows) => {
            for child in rows {
                check_fields(child)?
            }
        }
        Value::Object(m) => {
            for (k, child) in m {
                let key = k.to_ascii_lowercase();
                if key.ends_with("file")
                    || key.ends_with("_path") && key != "process_path"
                    || matches!(
                        key.as_str(),
                        "command"
                            | "script"
                            | "exec"
                            | "proxy_protocol"
                            | "sendthrough"
                            | "bind_interface"
                            | "interface_name"
                            | "system_interface"
                            | "listen"
                            | "dialerproxy"
                            | "sockopt"
                            | "external"
                            | "reverse"
                            | "routing_mark"
                            | "auto_detect_interface"
                            | "default_interface"
                            | "default_mark"
                            | "certificate"
                            | "key_path"
                            | "client_key"
                            | "client_certificate"
                            | "download_detour"
                    )
                {
                    return Err(Error::Invalid(
                        "外接配置含本地文件、接口或不受支持的系统选项",
                    ));
                }
                check_fields(child)?
            }
        }
        Value::String(s)
            if ["ext:", "ext-ip:", "ext-domain:", "file:"]
                .iter()
                .any(|pre| s.to_ascii_lowercase().starts_with(pre)) =>
        {
            return Err(Error::Invalid("不允许引用本地文件"));
        }
        _ => {}
    }
    Ok(())
}
fn isolated(name: &str, text: &str, port: u16, password: &str) -> Result<Value> {
    if text.len() > formats::LIMIT {
        return Err(Error::Invalid("配置超过 8 MiB"));
    }
    let doc = formats::json::parse(text)?;
    let sing = name == "sing-box";
    let list = doc["outbounds"]
        .as_array()
        .filter(|a| !a.is_empty())
        .ok_or(Error::Invalid("请提供包含 outbounds 的 JSON 配置"))?;
    for outbound in list {
        let protocol = outbound[if sing { "type" } else { "protocol" }]
            .as_str()
            .unwrap_or_default();
        if !matches!(
            protocol,
            "direct"
                | "block"
                | "dns"
                | "selector"
                | "urltest"
                | "socks"
                | "http"
                | "shadowsocks"
                | "vmess"
                | "vless"
                | "trojan"
                | "hysteria"
                | "hysteria2"
                | "tuic"
                | "anytls"
                | "ssh"
                | "shadowtls"
                | "freedom"
                | "blackhole"
                | "loopback"
                | "naive"
        ) {
            return Err(Error::Invalid("出站类型不受支持，请核对引擎和配置"));
        }
    }
    let mut config = json!({"outbounds":list});
    let route = if sing { "route" } else { "routing" };
    if let Some(v) = doc.get(route) {
        if sing && v.get("rule_set").is_some() && !v["rule_set"].is_array() {
            return Err(Error::Invalid("规则集需要使用数组"));
        }
        if let Some(sets) = v["rule_set"].as_array() {
            for s in sets {
                if s["type"] != "inline"
                    && (s["type"] != "remote"
                        || !s["url"].as_str().is_some_and(|v| {
                            crate::subscription::url(v).is_ok_and(|u| u.scheme() == "https")
                        }))
                {
                    return Err(Error::Invalid("仅接受内联或 HTTPS 远程规则集"));
                }
            }
        }
        config[route] = v.clone()
    }
    if doc.get("endpoints").is_some()
        || doc.get("reverse").is_some()
        || doc.get("services").is_some()
    {
        return Err(Error::Invalid(
            "外接会话不运行系统端点、反向服务或额外监听器",
        ));
    }
    check_fields(&config)?;
    let inbound = if sing {
        json!({"type":"socks","tag":"whzhuke-in","listen":"127.0.0.1","listen_port":port,"users":[{"username":"whzhuke","password":password}]})
    } else {
        json!({"protocol":"socks","tag":"whzhuke-in","listen":"127.0.0.1","port":port,"settings":{"auth":"password","accounts":[{"user":"whzhuke","pass":password}],"udp":true}})
    };
    config["inbounds"] = json!([inbound]);
    Ok(config)
}
pub struct Bridge {
    pub name: String,
    child: Child,
    port: u16,
    password: String,
    #[cfg(windows)]
    _job: core::job::Job,
    _temp: tempfile::TempDir,
}
impl Drop for Bridge {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Bridge {
    pub fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
    pub fn launch(dir: &Path, name: String, text: &str) -> Result<Self> {
        let port = core::free_port()?;
        let password = Uuid::new_v4().simple().to_string();
        let doc = isolated(&name, text, port, &password)?;
        let temp = tempfile::Builder::new().prefix("engine-").tempdir_in(dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(temp.path(), fs::Permissions::from_mode(0o700))?;
        }
        let exe = binary(dir, &name, temp.path())?;
        let cfg = temp.path().join("route.json");
        atomic_write(&cfg, &serde_json::to_vec(&doc)?)?;
        let mut cmd = Command::new(exe);
        cmd.env("XRAY_LOCATION_ASSET", temp.path())
            .env("v2ray.location.asset", temp.path())
            .env("V2RAY_LOCATION_ASSET", temp.path());
        cmd.current_dir(temp.path())
            .args(["run", "-c"])
            .arg(cfg)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let child = cmd.spawn()?;
        #[cfg(windows)]
        let (child, job) = {
            let mut child = child;
            match core::job::Job::attach(&child) {
                Ok(job) => (child, job),
                Err(e) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(e.into());
                }
            }
        };
        let mut session = Self {
            name,
            child,
            port,
            password,
            _temp: temp,
            #[cfg(windows)]
            _job: job,
        };
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(15) {
            if !session.alive() {
                return Err(Error::Invalid(
                    "引擎校验或启动失败，请检查原生出站与路由格式、规则资源和版本",
                ));
            }
            if TcpStream::connect_timeout(
                &(Ipv4Addr::LOCALHOST, port).into(),
                Duration::from_millis(100),
            )
            .is_ok()
            {
                return Ok(session);
            }
            thread::sleep(Duration::from_millis(100))
        }
        Err(Error::Invalid("等待外接引擎超时"))
    }
    pub fn settings(&self, base: &Settings) -> Result<Settings> {
        let mut runtime = Settings {
            port: base.port,
            network: base.network.clone(),
            mode: base.mode.clone(),
            ..Settings::default()
        };
        let proxy = json!({"name":self.name,"type":"socks5","server":"127.0.0.1","port":self.port,"username":"whzhuke","password":self.password,"udp":true});
        runtime.profiles[0].yaml = serde_yaml_ng::to_string(
            &json!({"proxies":[proxy],"proxy-groups":[{"name":"外接引擎","type":"select","proxies":[self.name]}],"rules":["MATCH,外接引擎"]}),
        )?;
        Ok(runtime)
    }
}
// 仅将用户选定的内容复制到临时目录。外部进程只接收固定参数和文件名。
fn rules_command(dir: &Path, exe: &Path, args: &[&str], output: &Path) -> Result<bool> {
    let mut cmd = Command::new(exe);
    cmd.current_dir(dir)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd.spawn()?;
    let now = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(status.success() && fs::metadata(output).is_ok_and(|m| m.len() > 0));
        }
        if now.elapsed() > Duration::from_secs(15)
            || fs::metadata(output).is_ok_and(|m| m.len() > formats::LIMIT as u64)
        {
            let _ = child.kill();
            let _ = child.wait();
            return Err(Error::Invalid("规则集过大或解码超时，请改用远程规则集"));
        }
        thread::sleep(Duration::from_millis(25));
    }
}

pub fn unpack_rules(cache: &Path, path: &Path, ext: &str) -> Result<String> {
    let temp = tempfile::Builder::new()
        .prefix("rules-")
        .tempdir_in(cache)?;
    let dir = temp.path();
    let mut data = Vec::new();
    fs::File::open(path)?
        .take(formats::LIMIT as u64 + 1)
        .read_to_end(&mut data)?;
    if data.is_empty() || data.len() > formats::LIMIT {
        return Err(Error::Invalid("二进制规则文件应非空且不超过 8 MiB"));
    }
    fs::write(dir.join("source"), data)?;
    let output = dir.join("rules.txt");
    let ok = match ext {
        "mrs" => {
            let exe = core::install(dir, None)?;
            rules_command(
                dir,
                &exe,
                &["convert-ruleset", "domain", "mrs", "source", "rules.txt"],
                &output,
            )? || rules_command(
                dir,
                &exe,
                &["convert-ruleset", "ipcidr", "mrs", "source", "rules.txt"],
                &output,
            )?
        }
        "srs" => {
            let exe = binary(cache, "sing-box", dir).map_err(|_| {
                Error::Invalid("请先在应用设置中下载或重新校验 sing-box，再读取 SRS")
            })?;
            rules_command(
                dir,
                &exe,
                &["rule-set", "decompile", "source", "-o", "rules.txt"],
                &output,
            )?
        }
        _ => false,
    };
    if !ok {
        return Err(Error::Invalid("规则集无法还原，请检查格式和内核版本"));
    }
    crate::config::read_text(fs::File::open(output)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restricted_native_configuration() -> Result<()> {
        let input = json!({"inbounds":[{"listen":"0.0.0.0"}],"log":{"output":"file"},"dns":{},"outbounds":[{"type":"direct"}],"route":{"rule_set":[{"type":"remote","tag":"domains","format":"binary","url":"https://example.org/test.srs"}]}});
        let projected = isolated("sing-box", &input.to_string(), 1234, "local")?;
        assert_eq!(projected["inbounds"][0]["listen"], "127.0.0.1");
        assert!(projected.get("dns").is_none());
        for extra in [
            json!({"endpoints":[{}]}),
            json!({"route":{"rule_set":[{"type":"local","path":"/tmp/file"}]}}),
            json!({"route":{"rule_set":[{"type":"remote","url":"http://example.org"}]}}),
            json!({"outbounds":[{"type":"ssh","private_key_path":"/tmp/file"}]}),
            json!({"outbounds":[{"type":"direct","bind_interface":"en0"}]}),
        ] {
            let mut doc = input.clone();
            if let (Some(target), Some(m)) = (doc.as_object_mut(), extra.as_object()) {
                target.extend(m.clone())
            }
            assert!(isolated("sing-box", &doc.to_string(), 1234, "local").is_err())
        }
        Ok(())
    }
    #[test]
    #[ignore = "需要已验证的 Mihomo"]
    fn mihomo_binary_rule_sets() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let dir = tmp.path();
        let exe = core::install(dir, None)?;
        for (kind, example, expected) in [
            (
                "domain",
                "+.example.org",
                "DOMAIN-SUFFIX,example.org,REJECT",
            ),
            ("ipcidr", "192.0.2.0/24", "IP-CIDR,192.0.2.0/24,REJECT"),
        ] {
            fs::write(dir.join("input.txt"), example)?;
            let name = format!("{kind}.mrs");
            let path = dir.join(&name);
            assert!(rules_command(
                dir,
                &exe,
                &["convert-ruleset", kind, "text", "input.txt", &name],
                &path
            )?);
            let text = unpack_rules(dir, &path, "mrs")?;
            assert_eq!(formats::rules::convert(&text, "REJECT", false)?, [expected]);
        }
        Ok(())
    }

    #[test]
    #[ignore = "需要 WHZHUKE_ENGINE_CACHE 指向 sing-box 官方归档目录"]
    fn sing_box_binary_rule_set() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let dir = tmp.path();
        let cache = PathBuf::from(std::env::var_os("WHZHUKE_ENGINE_CACHE").ok_or(
            Error::Invalid("请设置 WHZHUKE_ENGINE_CACHE 指向已校验的 sing-box 归档目录"),
        )?);
        let exe = binary(&cache, "sing-box", dir)?;
        fs::write(
            dir.join("input.json"),
            r#"{"version":3,"rules":[{"domain_suffix":["example.org"]}]}"#,
        )?;
        let path = dir.join("test.srs");
        assert!(rules_command(
            dir,
            &exe,
            &["rule-set", "compile", "input.json", "-o", "test.srs"],
            &path
        )?);
        let text = unpack_rules(&cache, &path, "srs")?;
        assert_eq!(
            formats::rules::convert(&text, "REJECT", false)?,
            ["DOMAIN-SUFFIX,example.org,REJECT"]
        );
        Ok(())
    }
}
