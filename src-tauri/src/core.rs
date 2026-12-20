use crate::{
    config::{Settings, atomic_write},
    error::{Error, Result},
    update::{self, Asset},
};
use reqwest::{Method, Url, blocking::Client};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    fs,
    io::{BufRead, BufReader, Read},
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;

pub const VERSION: &str = env!("CORE_VERSION");
pub const HOST: &str = "127.0.0.1";
type Logs = Arc<Mutex<VecDeque<String>>>;

#[cfg(windows)]
fn unpack(bytes: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let file = std::io::Cursor::new(bytes);
    let mut archive = zip::ZipArchive::new(file).map_err(std::io::Error::from)?;
    archive
        .by_index(0)
        .map_err(std::io::Error::from)?
        .take(150 * 1024 * 1024)
        .read_to_end(&mut out)?;
    Ok(out)
}
#[cfg(unix)]
fn unpack(bytes: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(bytes)
        .take(150 * 1024 * 1024)
        .read_to_end(&mut out)?;
    Ok(out)
}
pub(crate) fn install(dir: &Path, asset: Option<&Asset>) -> Result<PathBuf> {
    atomic_write(
        &dir.join("Mihomo-LICENSE.txt"),
        include_bytes!("../resources/Mihomo-LICENSE.txt"),
    )?;
    let version = asset.map_or(VERSION, |a| a.version.as_str());
    let exe = dir.join(format!("mihomo-{version}{}", std::env::consts::EXE_SUFFIX));
    let bytes = if let Some(a) = asset {
        unpack(&update::archive(dir, a)?)?
    } else {
        unpack(include_bytes!(concat!(
            "../resources/mihomo.",
            env!("CORE_EXT")
        )))?
    };
    if !fs::read(&exe).is_ok_and(|existing| Sha256::digest(existing) == Sha256::digest(&bytes)) {
        atomic_write(&exe, &bytes)?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&exe, fs::Permissions::from_mode(0o700))?;
    }
    Ok(exe)
}

#[derive(Clone)]
pub struct Api {
    base: Url,
    key: String,
    client: Client,
}
impl Api {
    pub fn request(
        &self,
        method: Method,
        path: &[&str],
        query: &[(&str, &str)],
        data: Option<Value>,
    ) -> Result<Value> {
        let mut url = self.base.clone();
        url.path_segments_mut()
            .map_err(|_| Error::Invalid("无效的控制地址"))?
            .extend(path);
        let method_long = method == Method::PUT
            || path.last() == Some(&"healthcheck")
            || path.last() == Some(&"geo");
        let mut req = self
            .client
            .request(method, url)
            .bearer_auth(&self.key)
            .query(query);
        if let Some(body) = data {
            req = req.json(&body)
        }
        let response = req
            .timeout(Duration::from_secs(if path.last() == Some(&"delay") {
                35
            } else if method_long {
                45
            } else {
                9
            }))
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|e| Error::Http(e.without_url()))?;
        let body = response.bytes()?;
        if body.is_empty() {
            Ok(Value::Null)
        } else {
            Ok(serde_json::from_slice(&body)?)
        }
    }
    pub fn get(&self, path: &str) -> Result<Value> {
        self.request(Method::GET, &[path], &[], None)
    }
    #[cfg(windows)]
    pub fn restore_choices(&self, previous: &Value) -> Result<()> {
        let current = self.get("proxies")?;
        for (group, old) in previous["proxies"].as_object().into_iter().flatten() {
            let new = &current["proxies"][group];
            if old["type"] == "Selector"
                && new["type"] == "Selector"
                && old["now"].is_string()
                && old["now"] != new["now"]
                && new["all"]
                    .as_array()
                    .is_some_and(|names| names.contains(&old["now"]))
            {
                self.request(
                    Method::PUT,
                    &["proxies", group],
                    &[],
                    Some(json!({"name":old["now"]})),
                )?;
            }
        }
        Ok(())
    }
    fn stream(&self, route: &str) -> Result<reqwest::blocking::Response> {
        let url = self
            .base
            .join(route)
            .map_err(|_| Error::Invalid("内核订阅地址无效"))?;
        Ok(Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .timeout(None)
            .build()?
            .get(url)
            .bearer_auth(&self.key)
            .send()?
            .error_for_status()?)
    }
    // Mihomo 仅在 /memory 有订阅时采样 RSS。/connections 返回同一份采样缓存。
    fn sample_memory(&self) -> Result<()> {
        let mut response = self.stream("memory")?;
        std::io::copy(&mut response, &mut std::io::sink())?;
        Ok(())
    }
    #[cfg(windows)]
    fn stream_logs(&self, logs: Logs) -> Result<()> {
        let response = self.stream("logs?level=debug")?;
        for line in BufReader::new(response).lines() {
            let row: Value = serde_json::from_str(&line?)?;
            if let (Some(level), Some(message)) = (row["type"].as_str(), row["payload"].as_str()) {
                record(&logs, &format!("level={level} {message}"));
            }
        }
        Ok(())
    }
    pub fn delay(&self, name: &str, group: bool, url: &str, timeout: u32) -> Result<Value> {
        crate::subscription::url(url)?;
        if !(500..=30000).contains(&timeout) {
            return Err(Error::Invalid("测速超时范围为 500–30000 毫秒"));
        }
        self.request(
            Method::GET,
            &[if group { "group" } else { "proxies" }, name, "delay"],
            &[("timeout", &timeout.to_string()), ("url", url)],
            None,
        )
    }
}

pub struct Core {
    dir: PathBuf,
    pub selection: Option<Asset>,
    binary: Option<PathBuf>,
    child: Option<Child>,
    since: Instant,
    addr: String,
    api: Api,
    pub logs: Logs,
    #[cfg(windows)]
    job: Option<job::Job>,
    #[cfg(windows)]
    helper: Option<(crate::tun::Session, String)>,
}
fn record(logs: &Logs, line: &str) {
    let mut items = logs.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if items.len() >= 500 {
        items.pop_front();
    }
    items.push_back(line.chars().take(2048).collect());
}
fn collect(reader: impl Read + Send + 'static, logs: Logs) {
    thread::spawn(move || {
        for line in BufReader::new(reader)
            .lines()
            .map_while(std::result::Result::ok)
        {
            record(&logs, &line);
        }
    });
}
pub fn free_port() -> Result<u16> {
    Ok(TcpListener::bind((HOST, 0))?.local_addr()?.port())
}
impl Core {
    pub fn new(dir: &Path) -> Result<Self> {
        let addr = format!("{HOST}:{}", free_port()?);
        let base =
            Url::parse(&format!("http://{addr}")).map_err(|_| Error::Invalid("控制端口无效"))?;
        let api = Api {
            base,
            key: Uuid::new_v4().to_string(),
            client: Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(9))
                .build()?,
        };
        Ok(Self {
            dir: dir.into(),
            selection: update::selected(dir).unwrap_or_default(),
            binary: None,
            child: None,
            since: Instant::now(),
            addr,
            api,
            logs: Logs::default(),
            #[cfg(windows)]
            job: None,
            #[cfg(windows)]
            helper: None,
        })
    }
    #[cfg(windows)]
    pub fn uses_helper(&self) -> bool {
        self.helper.is_some()
    }
    pub fn version(&self) -> &str {
        #[cfg(windows)]
        if self.helper.is_some() {
            return VERSION;
        }
        self.selection
            .as_ref()
            .map_or(VERSION, |a| a.version.as_str())
    }
    pub fn select(&mut self, a: Option<Asset>) {
        self.selection = a;
        self.binary = None
    }
    pub fn api(&self) -> Result<Api> {
        if !self.running() {
            return Err(Error::Invalid("请先启动内核"));
        }
        Ok(self.api.clone())
    }
    pub fn running(&self) -> bool {
        #[cfg(windows)]
        if self.helper.is_some() {
            return true;
        }
        self.child.is_some()
    }
    pub fn uptime(&self) -> u64 {
        if self.running() {
            self.since.elapsed().as_secs()
        } else {
            0
        }
    }
    pub fn crashed(&mut self) -> Result<bool> {
        #[cfg(windows)]
        if let Some((helper, _)) = &self.helper
            && helper.exited(0)?
        {
            self.helper = None;
            return Ok(true);
        }
        if let Some(child) = &mut self.child
            && child.try_wait()?.is_some()
        {
            self.child = None;
            return Ok(true);
        }
        Ok(false)
    }
    fn command(&mut self, path: &Path) -> Result<Command> {
        if self.binary.is_none() {
            self.binary = Some(install(&self.dir, self.selection.as_ref())?)
        }
        let mut cmd = Command::new(self.binary.as_ref().ok_or(Error::Invalid("未找到内核"))?);
        cmd.current_dir(&self.dir)
            .arg("-d")
            .arg(&self.dir)
            .arg("-f")
            .arg(path)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        Ok(cmd)
    }
    pub fn render(&self, s: &Settings, tun: bool) -> Result<String> {
        Ok(s.find(&s.active)?
            .render(s, &self.addr, &self.api.key, tun)?
            .0)
    }
    pub fn credentials(&self) -> Result<Value> {
        self.api()?;
        #[cfg(windows)]
        if self.helper.is_some() {
            return Err(Error::Invalid(
                "TUN 授权会话期间不对外提供管理密钥，请先关闭 TUN",
            ));
        }
        Ok(json!({"address":self.addr,"key":self.api.key}))
    }
    pub fn live_yaml(&self) -> Result<String> {
        #[cfg(windows)]
        if let Some((_, yaml)) = &self.helper {
            return Ok(yaml.clone());
        }
        Ok(fs::read_to_string(self.dir.join("runtime.yaml"))?)
    }
    fn write(&self, content: &str) -> Result<PathBuf> {
        let path = self.dir.join("runtime.yaml");
        atomic_write(&path, content.as_bytes())?;
        Ok(path)
    }
    pub fn validate(&mut self, content: &str) -> Result<()> {
        let tmp = tempfile::Builder::new()
            .suffix(".yaml")
            .tempfile_in(&self.dir)?;
        // 普通权限校验进程不需要授权会话的控制密钥。
        #[cfg(windows)]
        let redacted;
        #[cfg(windows)]
        let content = if self.helper.is_some() {
            redacted = content.replace(&self.api.key, "verify");
            redacted.as_str()
        } else {
            content
        };
        fs::write(tmp.path(), content)?;
        let mut child = self.command(tmp.path())?.arg("-t").spawn()?;
        let logs = Logs::default();
        if let Some(r) = child.stdout.take() {
            collect(r, logs.clone());
        }
        if let Some(r) = child.stderr.take() {
            collect(r, logs.clone());
        }
        let begin = Instant::now();
        loop {
            if let Some(status) = child.try_wait()? {
                if status.success() {
                    return Ok(());
                }
                let lines = logs.lock().unwrap_or_else(|e| e.into_inner());
                let detail = lines
                    .iter()
                    .rev()
                    .find(|s| s.contains("error") || s.contains("fatal"))
                    .cloned()
                    .unwrap_or_else(|| "请检查节点、策略组、规则和地理数据".into());
                return Err(Error::Config(detail));
            }
            if begin.elapsed() > Duration::from_secs(35) {
                let _ = child.kill();
                let _ = child.wait();
                return Err(Error::Invalid("内核校验超时，请检查网络或规则资源"));
            }
            thread::sleep(Duration::from_millis(50));
        }
    }
    pub fn reload(&mut self, content: &str) -> Result<()> {
        #[cfg(windows)]
        if let Some((_, yaml)) = &mut self.helper {
            self.api.request(
                Method::PUT,
                &["configs"],
                &[("force", "true")],
                Some(json!({"payload":content})),
            )?;
            content.clone_into(yaml);
            return Ok(());
        }
        let path = self.write(content)?;
        self.api()?.request(
            Method::PUT,
            &["configs"],
            &[("force", "true")],
            Some(json!({"path":path})),
        )?;
        Ok(())
    }
    fn prepare(&mut self, s: &Settings) -> Result<String> {
        s.network.probe(s.port)?;
        let host = if s.network.ipv6_control { "::1" } else { HOST };
        let ctl = if s.network.controller == 0 {
            TcpListener::bind((host, 0))?.local_addr()?.port()
        } else {
            s.network.controller
        };
        self.addr = if s.network.ipv6_control {
            format!("[::1]:{ctl}")
        } else {
            format!("{HOST}:{ctl}")
        };
        self.api.base = Url::parse(&format!("http://{}", self.addr))
            .map_err(|_| Error::Invalid("控制端口无效"))?;
        self.api.key = Uuid::new_v4().to_string();
        self.render(s, false)
    }
    #[cfg(windows)]
    pub fn start_helper(&mut self, s: &Settings, mut session: crate::tun::Session) -> Result<()> {
        if self.running() {
            return Err(Error::Invalid("请先停止普通内核"));
        }
        let content = self.prepare(s)?;
        session.start(&self.dir, &content)?;
        self.helper = Some((session, content));
        self.ready(s.port)?;
        let api = self.api.clone();
        let logs = self.logs.clone();
        thread::spawn(move || {
            let _ = api.stream_logs(logs);
        });
        Ok(())
    }
    pub fn start(&mut self, s: &Settings) -> Result<()> {
        if self.running() {
            return Ok(());
        }
        let content = self.prepare(s)?;
        let path = self.write(&content)?;
        let mut child = self.command(&path)?.spawn()?;
        if let Some(r) = child.stdout.take() {
            collect(r, self.logs.clone())
        }
        if let Some(r) = child.stderr.take() {
            collect(r, self.logs.clone())
        }
        #[cfg(windows)]
        {
            match job::Job::attach(&child) {
                Ok(job) => self.job = Some(job),
                Err(e) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(e.into());
                }
            }
        }
        self.child = Some(child);
        self.ready(s.port)
    }
    fn ready(&mut self, port: u16) -> Result<()> {
        self.since = Instant::now();
        while self.uptime() < 30 {
            if self.crashed()? {
                return Err(Error::Invalid("内核启动失败，请查看运行日志"));
            }
            if self.api.get("version").is_ok()
                && std::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port)).is_ok()
            {
                let api = self.api.clone();
                thread::spawn(move || {
                    let _ = api.sample_memory();
                });
                return Ok(());
            }
            thread::sleep(Duration::from_millis(100));
        }
        self.stop()?;
        Err(Error::Invalid("内核启动超时，请检查端口和规则资源"))
    }
    pub fn stop(&mut self) -> Result<()> {
        #[cfg(windows)]
        if let Some((helper, _)) = &mut self.helper {
            helper.stop()?;
            self.helper = None;
        }
        if let Some(c) = &mut self.child {
            if c.try_wait()?.is_none() {
                c.kill()?;
            }
            c.wait()?;
        }
        self.child = None;
        #[cfg(windows)]
        {
            self.job = None;
        }
        let path = self.dir.join("runtime.yaml");
        if path.try_exists()? {
            fs::remove_file(path)?;
        }
        Ok(())
    }
}
impl Drop for Core {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

#[cfg(windows)]
pub(crate) mod job {
    use std::{
        io,
        os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
        ptr,
    };
    use windows_sys::Win32::System::JobObjects::*;
    pub struct Job {
        _handle: OwnedHandle,
    }
    impl Job {
        pub fn attach(child: &std::process::Child) -> io::Result<Self> {
            // SAFETY: 无名字的本地作业，使用默认安全属性，成功后立即转交 OwnedHandle。
            let raw = unsafe { CreateJobObjectW(ptr::null(), ptr::null()) };
            if raw.is_null() {
                return Err(io::Error::last_os_error());
            }
            // SAFETY: raw 是本函数唯一持有的有效作业句柄。
            let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            // SAFETY: 结构指针和大小匹配，调用期间句柄、子进程与结构均有效。
            if unsafe {
                SetInformationJobObject(
                    raw,
                    JobObjectExtendedLimitInformation,
                    ptr::from_ref(&info).cast(),
                    size_of_val(&info) as u32,
                )
            } == 0
            {
                return Err(io::Error::last_os_error());
            }
            // SAFETY: 已创建作业，子进程句柄来自仍处于借用期的 Child。
            if unsafe { AssignProcessToJobObject(raw, child.as_raw_handle()) } == 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(Self { _handle: handle })
        }
    }
}
