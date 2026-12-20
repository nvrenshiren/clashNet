use crate::{
    config::{Settings, atomic_write},
    error::{Error, Result},
};
use reqwest::{Method, blocking::Client};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};
const MAX: u64 = 64 * 1024 * 1024;
#[derive(Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Plan {
    pub hours: u32,
    pub on_change: bool,
}

#[derive(Deserialize, Clone)]
pub struct Remote {
    pub url: String,
    pub user: String,
    pub password: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Op {
    List,
    Create,
    Delete,
    Restore,
    Import,
    Export,
}
fn valid(file: &str) -> bool {
    file.len() <= 100
        && (file.starts_with("flux-") || file.starts_with("whzhuke-"))
        && file.ends_with(".json")
        && file
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}
fn backup_key(file: &str) -> (&str, &str) {
    // 按时间倒序混排新版与旧版备份，同名时间保留不同前缀的文件。
    (
        file.split_once('-').map_or(file, |(_, suffix)| suffix),
        file,
    )
}
fn folder(dir: &Path) -> Result<PathBuf> {
    let p = dir.join("backups");
    fs::create_dir_all(&p)?;
    Ok(p)
}
fn filename() -> String {
    format!(
        "flux-{}-{}.json",
        chrono::Utc::now().format("%Y%m%d-%H%M%S"),
        &uuid::Uuid::new_v4().simple().to_string()[..8]
    )
}
fn local_files(dir: &Path) -> Result<Vec<String>> {
    let mut files = Vec::new();
    for item in fs::read_dir(folder(dir)?)? {
        let f = item?;
        let name = f.file_name().to_string_lossy().into_owned();
        if f.file_type()?.is_file() && valid(&name) {
            files.push(name);
        }
    }
    files.sort_unstable_by(|a, b| backup_key(b).cmp(&backup_key(a)));
    Ok(files)
}
pub fn snapshot(dir: &Path, cfg: &Settings) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(cfg)?;
    if bytes.len() as u64 > MAX {
        return Err(Error::Invalid("备份超过 64 MiB"));
    }
    atomic_write(&folder(dir)?.join(filename()), &bytes)
}
pub fn read(src: impl Read) -> Result<Vec<u8>> {
    let mut data = vec![];
    src.take(MAX + 1).read_to_end(&mut data)?;
    if data.len() as u64 > MAX {
        return Err(Error::Invalid("备份超过 64 MiB"));
    }
    Ok(data)
}
fn dav_files(bytes: &[u8]) -> Result<Vec<String>> {
    use quick_xml::{Reader, events::Event};
    let mut reader = Reader::from_reader(bytes);
    let mut files = vec![];
    let mut href = false;
    loop {
        match reader
            .read_event()
            .map_err(|_| Error::Invalid("WebDAV 列表格式无效"))?
        {
            Event::Start(e) => href = e.local_name().as_ref() == "href",
            Event::Text(text) if href => {
                let s: &str = text.as_ref();
                if let Some(name) = s.trim().rsplit('/').next().filter(|n| valid(n)) {
                    files.push(name.to_string())
                }
            }
            Event::End(_) => href = false,
            Event::Eof => break,
            _ => {}
        }
    }
    files.sort_unstable_by(|a, b| backup_key(b).cmp(&backup_key(a)));
    files.dedup();
    Ok(files)
}
impl Remote {
    fn request(&self, verb: &str, file: &str, body: Vec<u8>) -> Result<Vec<u8>> {
        let mut addr = crate::subscription::url(&self.url)?;
        if addr.scheme() != "https"
            && !matches!(addr.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
        {
            return Err(Error::Invalid("远程备份需要 HTTPS 或本机回环服务"));
        }
        if !file.is_empty() {
            addr.path_segments_mut()
                .map_err(|_| Error::Invalid("远程路径无效"))?
                .pop_if_empty()
                .push(file);
        }
        let client = Client::builder();
        let client = if matches!(addr.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")) {
            client.no_proxy()
        } else {
            client
        };
        let client = client
            .timeout(Duration::from_secs(45))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let mut req = client
            .request(
                Method::from_bytes(verb.as_bytes()).map_err(|_| Error::Invalid("请求类型无效"))?,
                addr,
            )
            .basic_auth(&self.user, Some(&self.password));
        if verb == "PROPFIND" {
            req = req.header("Depth", "1");
        }
        let resp = req
            .body(body)
            .send()
            .map_err(|e| Error::Http(e.without_url()))?;
        if !resp.status().is_success() {
            return Err(Error::System(format!("WebDAV HTTP {}", resp.status())));
        }
        read(resp)
    }
}
pub struct Session {
    pub remote: Remote,
    pub hours: u32,
    pub last: std::time::Instant,
}
impl Session {
    pub fn due(&mut self) -> Option<Remote> {
        if self.last.elapsed().as_secs() < u64::from(self.hours) * 3600 {
            return None;
        }
        self.last = std::time::Instant::now();
        Some(self.remote.clone())
    }
}
pub enum Outcome {
    Restore(Box<Settings>),
    Done(Value),
}
pub fn process(
    dir: &Path,
    op: Op,
    name: Option<String>,
    remote: Option<Remote>,
    cfg: &Settings,
) -> Result<Outcome> {
    let name = name.unwrap_or_default();
    if !matches!(op, Op::List | Op::Create | Op::Import) && !valid(&name) {
        return Err(Error::Invalid("备份文件名无效"));
    }
    let path = folder(dir)?.join(&name);
    let mut out = Value::Bool(true);
    match op {
        Op::List => {
            out = json!(if let Some(r) = remote {
                dav_files(&r.request("PROPFIND", "", vec![])?)?
            } else {
                local_files(dir)?
            })
        }
        Op::Create => {
            if let Some(r) = remote {
                let bytes = serde_json::to_vec(cfg)?;
                if bytes.len() as u64 > MAX {
                    return Err(Error::Invalid("备份超过 64 MiB"));
                }
                r.request("PUT", &filename(), bytes)?;
            } else {
                snapshot(dir, cfg)?
            }
        }
        Op::Delete => {
            if let Some(r) = remote {
                r.request("DELETE", &name, vec![])?;
            } else {
                fs::remove_file(path)?;
            }
        }
        Op::Import => {
            let Some(p) = rfd::FileDialog::new()
                .add_filter("逐科流光备份", &["json"])
                .pick_file()
            else {
                return Ok(Outcome::Done(Value::Null));
            };
            let config: Settings = serde_json::from_slice(&read(fs::File::open(p)?)?)?;
            config.validate()?;
            snapshot(dir, &config)?;
        }
        Op::Restore | Op::Export => {
            let data = if let Some(r) = remote {
                r.request("GET", &name, vec![])?
            } else {
                read(fs::File::open(path)?)?
            };
            let restored: Settings = serde_json::from_slice(&data)?;
            restored.validate()?;
            if matches!(op, Op::Restore) {
                return Ok(Outcome::Restore(Box::new(restored)));
            }
            if let Some(p) = rfd::FileDialog::new().set_file_name(&name).save_file() {
                atomic_write(&p, &data)?;
            } else {
                out = Value::Null;
            }
        }
    }
    Ok(Outcome::Done(out))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dav_cycle() -> Result<()> {
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
        };
        let d = tempfile::tempdir()?;
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let url = format!("http://{}/dav/", listener.local_addr()?);
        let remote = || {
            Some(Remote {
                url: url.clone(),
                user: "local".into(),
                password: "test".into(),
            })
        };
        let server = std::thread::spawn(move || -> Result<()> {
            let mut path = String::new();
            let mut stored = Vec::new();
            for verb in ["PUT", "PROPFIND", "GET", "DELETE"] {
                let (mut conn, _) = listener.accept()?;
                conn.set_read_timeout(Some(Duration::from_secs(4)))?;
                let mut reader = BufReader::new(&mut conn);
                let mut line = String::new();
                reader.read_line(&mut line)?;
                assert!(line.starts_with(verb));
                let target = line
                    .split_whitespace()
                    .nth(1)
                    .ok_or(Error::Invalid("测试请求错误"))?;
                let mut size = 0;
                loop {
                    let mut header = String::new();
                    if reader.read_line(&mut header)? == 0 || header == "\r\n" {
                        break;
                    }
                    if let Some(n) = header.to_ascii_lowercase().strip_prefix("content-length: ") {
                        size = n.trim().parse().unwrap_or_default()
                    }
                }
                let mut payload = vec![0; size];
                reader.read_exact(&mut payload)?;
                let body=match verb{
 "PUT"=>{path=target.to_string();stored=payload;vec![]},
 "PROPFIND"=>format!(r#"<D:multistatus xmlns:D="DAV:"><D:response><D:href>{path}</D:href></D:response></D:multistatus>"#).into_bytes(),
 "GET"=>{assert_eq!(target,path);stored.clone()},
 _=>{assert_eq!(target,path);vec![]}
 };
                write!(
                    conn,
                    "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {}\r\n\r\n",
                    body.len()
                )?;
                conn.write_all(&body)?;
            }
            Ok(())
        });
        let cfg = Settings::default();
        let call = |op, name| process(d.path(), op, name, remote(), &cfg);
        call(Op::Create, None)?;
        let Outcome::Done(files) = call(Op::List, None)? else {
            return Err(Error::Invalid("WebDAV 列表错误"));
        };
        let file = files[0].as_str().map(str::to_owned);
        assert!(
            matches!(call(Op::Restore,file.clone())?,Outcome::Restore(r) if r.active==cfg.active)
        );
        call(Op::Delete, file)?;
        server
            .join()
            .map_err(|_| Error::Invalid("WebDAV 回环测试异常"))??;
        Ok(())
    }
    #[test]
    fn backup_cycle() -> Result<()> {
        let d = tempfile::tempdir()?;
        let cfg = Settings::default();
        snapshot(d.path(), &cfg)?;
        let f = local_files(d.path())?.remove(0);
        assert!(f.starts_with("flux-"));
        let legacy = "whzhuke-20200101-000000-12345678.json".to_owned();
        let dir = folder(d.path())?;
        fs::copy(dir.join(&f), dir.join(&legacy))?;
        assert_eq!(local_files(d.path())?, [f.clone(), legacy.clone()]);
        assert!(matches!(
            process(d.path(), Op::Restore, Some(legacy), None, &cfg)?,
            Outcome::Restore(_)
        ));
        assert!(matches!(
            process(d.path(), Op::Restore, Some(f.clone()), None, &cfg)?,
            Outcome::Restore(_)
        ));
        assert!(
            process(
                d.path(),
                Op::Delete,
                Some("../profiles.json".into()),
                None,
                &cfg
            )
            .is_err()
        );
        let xml = format!(
            "<d:multistatus><d:href>/backup/{f}</d:href><d:href>/x.txt</d:href></d:multistatus>"
        );
        assert_eq!(dav_files(xml.as_bytes())?, [f]);
        Ok(())
    }
}
#[cfg(test)]
mod session_tests {
    use super::*;
    #[test]
    fn schedule_only_returns_credentials_when_due() {
        let mut s = Session {
            remote: Remote {
                url: "https://example.org".into(),
                user: String::new(),
                password: String::new(),
            },
            hours: 2,
            last: std::time::Instant::now(),
        };
        assert!(s.due().is_none());
        s.last -= Duration::from_secs(7201);
        assert!(s.due().is_some());
        assert!(s.due().is_none());
    }
}
