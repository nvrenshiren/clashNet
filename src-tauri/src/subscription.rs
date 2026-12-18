use crate::{
    config::{Profile, read_text},
    error::{Error, Result},
};
use reqwest::{blocking::Client, header::HeaderMap};
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Default, Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Route {
    #[default]
    Direct,
    System,
    Core,
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Options {
    pub interval: u32,
    pub timeout: u32,
    pub agent: String,
    pub route: Route,
    pub insecure: bool,
    pub nodes_only: bool,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            interval: 0,
            timeout: 25,
            agent: "clash.meta/whzhuke".into(),
            route: Route::Direct,
            insecure: false,
            nodes_only: false,
        }
    }
}
#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Usage {
    pub upload: u64,
    pub download: u64,
    pub total: u64,
    pub expire: u64,
}
impl Usage {
    fn parse(h: &HeaderMap) -> Self {
        let mut data = Self::default();
        if let Some(line) = h.get("subscription-userinfo").and_then(|v| v.to_str().ok()) {
            for (key, value) in line.split(';').filter_map(|pair| pair.split_once('=')) {
                let Ok(n) = value.trim().parse::<u64>() else {
                    continue;
                };
                match key.trim() {
                    "upload" => data.upload = n,
                    "download" => data.download = n,
                    "total" => data.total = n,
                    "expire" => data.expire = n,
                    _ => {}
                }
            }
        }
        data
    }
}
pub fn url(raw: &str) -> Result<reqwest::Url> {
    let u = reqwest::Url::parse(raw.trim()).map_err(|_| Error::Invalid("地址格式不正确"))?;
    if !matches!(u.scheme(), "http" | "https") || u.host().is_none() {
        return Err(Error::Invalid("仅支持 HTTP 或 HTTPS 地址"));
    }
    Ok(u)
}
impl Options {
    pub fn validate(&self) -> Result<()> {
        if !(1..=180).contains(&self.timeout) || self.interval > 525600 {
            return Err(Error::Invalid("超时为 1–180 秒，自动更新最长一年"));
        }
        if self.agent.len() > 512 || self.agent.contains(['\n', '\r']) {
            return Err(Error::Invalid("请求标识不可用"));
        }
        Ok(())
    }
}
impl Profile {
    pub fn next(&self) -> Option<i64> {
        (self.url.is_some() && self.options.interval > 0).then(|| {
            self.updated
                .saturating_add(i64::from(self.options.interval) * 60)
        })
    }
    pub fn download(&mut self, route: Option<Route>, port: Option<u16>) -> Result<()> {
        self.options.validate()?;
        let uri = url(self
            .url
            .as_deref()
            .ok_or(Error::Invalid("本地配置无法在线更新"))?)?;
        let client = Client::builder()
            .timeout(Duration::from_secs(self.options.timeout.into()))
            .user_agent(&self.options.agent)
            .danger_accept_invalid_certs(self.options.insecure);
        let client = match route.as_ref().unwrap_or(&self.options.route) {
            Route::Core => client.proxy(reqwest::Proxy::all(format!(
                "http://127.0.0.1:{}",
                port.ok_or(Error::Invalid("请先启动内核"))?
            ))?),
            Route::Direct => client.no_proxy(),
            Route::System => client,
        };
        let response = client
            .build()?
            .get(uri)
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|e| Error::Http(e.without_url()))?;
        let usage = Usage::parse(response.headers());
        self.normalize(read_text(response)?)?;
        self.usage = usage;
        self.updated = chrono::Utc::now().timestamp();
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };
    #[test]
    fn refresh_reuses_extraction_and_preserves_last_good_config() -> Result<()> {
        use base64::{Engine, engine::general_purpose::STANDARD};
        let server = TcpListener::bind("127.0.0.1:0")?;
        let mut profile = Profile::new(
            "测试",
            Some(format!("http://{}/demo", server.local_addr()?)),
            String::new(),
        )?;
        profile.options.nodes_only = true;
        let worker = std::thread::spawn(move || -> std::io::Result<()> {
            for data in [
                STANDARD.encode("socks5://192.0.2.1:1080#one"),
                "[Proxy]\ntwo = http, 192.0.2.2, 80\n[Script]\nignored = example".into(),
                "<html>login</html>".into(),
            ] {
                let (mut socket, _) = server.accept()?;
                let mut buf = [0; 2048];
                let _ = socket.read(&mut buf)?;
                write!(socket, "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{data}")?;
            }
            Ok(())
        });
        profile.download(None, None)?;
        assert!(profile.format.starts_with("Base64"));
        profile.download(None, None)?;
        assert!(profile.yaml.contains("two") && !profile.yaml.contains("ignored"));
        let saved = profile.clone();
        assert!(profile.download(None, None).is_err());
        assert!(profile == saved);
        worker
            .join()
            .map_err(|_| Error::Invalid("测试服务失败"))??;
        Ok(())
    }
    #[test]
    fn subscription_headers() -> Result<()> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let mut p = Profile::new(
            "测试",
            Some(format!("http://{}/config", listener.local_addr()?)),
            String::new(),
        )?;
        p.options.interval = 60;
        let worker = std::thread::spawn(move || -> std::io::Result<()> {
            let (mut socket, _) = listener.accept()?;
            let mut buf = [0; 2048];
            let _ = socket.read(&mut buf)?;
            socket.write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\nsubscription-userinfo: upload=1; download=20; total=30; expire=7788\r\n\r\nrules: ['MATCH,DIRECT']")
        });
        p.download(None, None)?;
        worker
            .join()
            .map_err(|_| Error::Invalid("测试服务失败"))??;
        assert_eq!(p.usage.download, 20);
        assert_eq!(p.usage.expire, 7788);
        assert_eq!(p.next(), Some(p.updated + 3600));
        Ok(())
    }
}
