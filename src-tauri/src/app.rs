use crate::{
    backup,
    subscription::{Options, Route},
};
use crate::{
    config::{self, Mode, Profile, Settings},
    core::{Api, Core},
    error::{Error, Result},
    system,
};
use reqwest::Method;
#[path = "management.rs"]
mod management;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard},
    thread,
    time::Duration,
};

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Manage {
        request: Box<management::Request>,
    },
    Status,
    Boot,
    Start,
    Stop,
    System {
        on: bool,
    },
    Tun {
        on: bool,
    },
    Port {
        port: u16,
    },
    Mode {
        mode: Mode,
    },
    Import {
        name: String,
        url: Option<String>,
        yaml: Option<String>,
        options: Option<Options>,
    },
    Refresh {
        id: String,
        route: Option<Route>,
    },
    Activate {
        id: String,
    },
    Delete {
        id: String,
    },
    Nodes,
    Rules,
    Connections,
    Logs,
    Clear,
    Delay {
        name: String,
        group: bool,
        url: Option<String>,
        timeout: Option<u32>,
    },
    Select {
        group: String,
        name: String,
    },
    Disconnect {
        id: Option<String>,
    },
}
pub struct App {
    pub(crate) dir: PathBuf,
    pub(crate) core: Core,
    pub(crate) cfg: Settings,
    tun: bool,
    issue: Option<String>,
    failures: std::collections::HashMap<String, (i64, String)>,
    pac: Option<system::Pac>,
    guarding: bool,
    remote_plan: Option<backup::Session>,
    delay_plan: Option<management::DelayPlan>,
    bridge: Option<crate::engine::Bridge>,
    booted: bool,
    revision: u64,
}
pub type State = Arc<Mutex<App>>;
pub fn lock(state: &State) -> Result<MutexGuard<'_, App>> {
    state
        .lock()
        .map_err(|_| Error::Invalid("内部状态异常，请重启应用"))
}
impl App {
    pub fn open(dir: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?;
        }
        system::release(&dir)?;
        let _ = crate::journal::record(&dir, "应用已启动", false);
        let cfg = Settings::load(&dir)?;
        cfg.find(&cfg.active)?;
        Ok(Self {
            core: Core::new(&dir)?,
            dir,
            cfg,
            tun: false,
            issue: None,
            failures: Default::default(),
            pac: None,
            guarding: false,
            remote_plan: None,
            delay_plan: None,
            bridge: None,
            booted: false,
            revision: 0,
        })
    }
    fn monitor(&mut self) -> Result<()> {
        if self.bridge.as_mut().is_some_and(|b| !b.alive()) {
            self.issue = Some("外接引擎意外退出，转发已停止".into());
            self.stop()?;
        }
        if self.core.crashed()? {
            self.bridge = None;
            let _ = crate::journal::record(&self.dir, "内核意外退出", true);
            self.guarding = false;
            self.delay_plan = None;
            self.pac = None;
            self.tun = false;
            self.issue = Some("内核意外退出，请检查日志后重新启动".into());
            system::release(&self.dir)?;
        }
        Ok(())
    }
    fn enable(&mut self) -> Result<()> {
        if system::active(&self.dir)? {
            return Ok(());
        }
        let options = &self.cfg.network;
        let pac = if options.pac {
            Some(system::Pac::start(self.cfg.port, &options.bypass)?)
        } else {
            None
        };
        system::enable(
            &self.dir,
            self.cfg.port,
            &options.bypass,
            pac.as_ref().map(|p| p.url.as_str()),
        )?;
        self.pac = pac;
        self.guarding = options.guard;
        Ok(())
    }
    fn disable(&mut self) -> Result<()> {
        self.guarding = false;
        system::release(&self.dir)?;
        self.pac = None;
        Ok(())
    }
    fn close_tun(&self) -> Result<()> {
        if self.tun && self.core.running() {
            // 先由 Mihomo 移除虚拟网卡和路由，再结束进程。
            let _ = self.core.api()?.request(
                Method::PATCH,
                &["configs"],
                &[],
                Some(json!({"tun":{"enable":false}})),
            );
        }
        Ok(())
    }
    pub fn stop(&mut self) -> Result<()> {
        self.disable()?;
        self.close_tun()?;
        self.revision += 1;
        self.tun = false;
        if self.core.running() {
            let _ = crate::journal::record(&self.dir, "停止内核", false);
        }
        self.delay_plan = None;
        self.bridge = None;
        self.core.stop()
    }
    #[cfg(windows)]
    fn restore_user_core(&mut self) -> Result<()> {
        // 授权会话的缓存目录是临时的。只恢复仍存在的手动选择，不回写整个高权限缓存。
        let choices = if self.tun {
            self.core.api().and_then(|api| api.get("proxies")).ok()
        } else {
            None
        };
        self.close_tun()?;
        self.core.stop()?;
        self.tun = false;
        self.revision += 1;
        if let Err(e) = self.core.start(&self.cfg) {
            self.issue = Some("普通内核恢复失败，请检查端口和配置后重新启动".into());
            self.stop()?;
            return Err(e);
        }
        if let Some(choices) = choices
            && let Err(e) = self.core.api()?.restore_choices(&choices)
        {
            self.issue = Some(format!("已关闭 TUN，部分节点选择未能恢复 · {e}"));
        }
        Ok(())
    }
    #[cfg(windows)]
    fn switch_tun(&mut self, session: Option<crate::tun::Session>) -> Result<Value> {
        if let Some(session) = session {
            self.core.stop()?;
            let started = self.core.start_helper(&self.cfg, session).and_then(|_| {
                // 控制端口可用时，Mihomo 的首次网卡初始化可能仍未完成。
                // 在普通监听就绪后同步重载，等待驱动返回并读回实际状态。
                let yaml = self.core.render(&self.cfg, true)?;
                self.core.reload(&yaml)?;
                let api = self.core.api()?;
                for _ in 0..20 {
                    if api.get("configs")?["tun"]["enable"] == true {
                        return Ok(());
                    }
                    thread::sleep(Duration::from_millis(150));
                }
                Err(Error::Invalid(
                    "TUN 未开启，请检查运行日志中的驱动或路由错误",
                ))
            });
            if let Err(e) = started {
                let _ = crate::journal::record(&self.dir, "启动 TUN 失败，恢复普通内核", true);
                self.restore_user_core()?;
                return Err(e);
            }
            self.tun = true;
            self.revision += 1;
            let _ = crate::journal::record(&self.dir, "已启动 TUN 授权会话", false);
        } else {
            self.restore_user_core()?;
            let _ = crate::journal::record(&self.dir, "已退出 TUN 授权会话", false);
        }
        self.status()
    }
    fn switch_engine(&mut self, next: Option<crate::engine::Bridge>) -> Result<()> {
        self.monitor()?;
        if !self.core.running() {
            return Err(Error::Invalid("请先启动内核"));
        }
        if next.is_some() && (self.bridge.is_some() || self.cfg.mode != Mode::Rule || self.tun) {
            return Err(Error::Invalid(
                "请先断开其他外接引擎、关闭 TUN 并切换为规则模式",
            ));
        }
        let overlay = next.as_ref().map(|b| b.settings(&self.cfg)).transpose()?;
        let yaml = self
            .core
            .render(overlay.as_ref().unwrap_or(&self.cfg), false)?;
        self.core.validate(&yaml)?;
        let old = self.core.live_yaml()?;
        if let Err(e) = self.core.reload(&yaml) {
            if self.core.reload(&old).is_err() {
                self.stop()?
            }
            return Err(e);
        }
        self.delay_plan = None;
        self.bridge = next;
        self.revision += 1;
        Ok(())
    }
    pub(crate) fn status(&mut self) -> Result<Value> {
        self.monitor()?;
        let mut info = json!({"running":self.core.running(),"uptime":self.core.uptime(),"version":self.core.version(),"bundled":self.core.selection.is_none(),
   "appVersion":env!("CARGO_PKG_VERSION"),"platform":std::env::consts::OS,"system":system::active(&self.dir)?,
   "port":self.cfg.port,"active":self.cfg.active,"mode":self.cfg.mode,"tun":self.tun,"issue":self.issue,
   "bridge":self.bridge.as_ref().map(|b|&b.name),"delayPlan":self.delay_plan,"revision":self.revision,"backup": self.cfg.backup,"remoteHours":self.remote_plan.as_ref().map(|p|p.hours),
   "profiles":self.cfg.profiles.iter().map(|p|json!({"id":p.id,"name":p.name,"format":p.format,"updated":p.updated,"remote":p.url.is_some(),"usage":p.usage,"next":p.next().map(|next|self.failures.get(&p.id).map_or(next,|(at,_)|next.max(at+300))),"failure":self.failures.get(&p.id).map(|(_,message)|message),"chain":p.extension.connected})).collect::<Vec<_>>(),
   "download":0,"upload":0,"count":0,"memory":0});
        #[cfg(windows)]
        {
            info["tunNeedsApproval"] = json!(!crate::tun::is_admin());
            if self.core.uses_helper() {
                info["bundled"] = json!(true);
            }
        }
        if let Ok(api) = self.core.api() {
            let mut v = api.get("connections")?;
            info["download"] = v["downloadTotal"].clone();
            info["upload"] = v["uploadTotal"].clone();
            info["count"] = json!(v["connections"].as_array().map_or(0, Vec::len));
            info["memory"] = v["memory"].take();
            info["connections"] = v["connections"].take();
        }
        Ok(info)
    }
    fn commit(&mut self, next: Settings, tun: bool) -> Result<()> {
        if self.bridge.is_some() {
            return Err(Error::Invalid("正在使用外接引擎，请先断开再更改运行配置"));
        }
        next.validate()?;
        let yaml = self.core.render(&next, tun)?;
        self.core.validate(&yaml)?;
        if self.core.running() {
            let mut old_doc: serde_yaml_ng::Mapping =
                serde_yaml_ng::from_str(&self.core.live_yaml()?)?;
            old_doc.insert("mode".into(), serde_yaml_ng::to_value(&self.cfg.mode)?);
            let old = serde_yaml_ng::to_string(&old_doc)?;
            let update = self.core.reload(&yaml).and_then(|_| {
                let live = self.core.api()?.get("configs")?;
                if live["tun"]["enable"].as_bool().unwrap_or(false) != tun {
                    return Err(Error::Invalid("TUN 切换失败，请检查网络权限"));
                }
                next.save(&self.dir)
            });
            if let Err(e) = update {
                let _ = crate::journal::record(&self.dir, "配置应用失败，回退运行配置", true);
                if self.core.reload(&old).is_err() {
                    self.stop()?;
                    return Err(Error::Invalid("恢复原配置失败，已停止内核"));
                }
                return Err(e);
            }
        } else {
            next.save(&self.dir)?;
        }
        let _ = crate::journal::record(&self.dir, "应用配置并保存", false);
        if self.cfg.active != next.active {
            self.delay_plan = None;
        }
        self.cfg = next;
        self.revision += 1;
        self.tun = tun;
        Ok(())
    }
    fn save_profile(&mut self, p: Profile, replace: bool) -> Result<()> {
        let mut next = self.cfg.clone();
        let id = p.id.clone();
        if replace {
            let item = next
                .profiles
                .iter_mut()
                .find(|old| old.id == p.id)
                .ok_or(Error::Invalid("配置已经删除"))?;
            *item = p;
        } else {
            next.profiles.push(p)
        }
        if next.active == id {
            return self.commit(next, self.tun);
        }
        let profile = next.find(&id)?;
        let yaml = profile.render(&next, "127.0.0.1:9090", "verify", false)?.0;
        self.core.validate(&yaml)?;
        next.save(&self.dir)?;
        self.cfg = next;
        Ok(())
    }
    fn operate(&mut self, a: Action) -> Result<Value> {
        self.monitor()?;
        match a {
            Action::Boot if self.booted => {}
            Action::Boot | Action::Start => {
                self.booted = true;
                let result = self.core.start(&self.cfg);
                let _ = crate::journal::record(&self.dir, "启动内核", result.is_err());
                result?;
                self.issue = None;
            }
            Action::Stop => self.stop()?,
            Action::System { on } => {
                if on {
                    self.core.api()?.get("version")?;
                    self.enable()?;
                } else {
                    self.disable()?
                }
            }
            Action::Tun { on } => {
                self.core.api()?;
                self.commit(self.cfg.clone(), on)?;
            }
            Action::Port { port } => {
                if self.core.running() {
                    return Err(Error::Invalid("请先停止内核再修改端口"));
                }
                self.cfg.network.probe(port)?;
                self.commit(
                    Settings {
                        port,
                        ..self.cfg.clone()
                    },
                    false,
                )?;
            }
            Action::Mode { mode } => {
                if self.bridge.is_some() {
                    return Err(Error::Invalid("请先断开外接引擎再切换模式"));
                }
                let next = Settings {
                    mode,
                    ..self.cfg.clone()
                };
                if let Ok(api) = self.core.api() {
                    let patch = |mode: &Mode| {
                        api.request(Method::PATCH, &["configs"], &[], Some(json!({"mode":mode})))
                    };
                    patch(&next.mode)?;
                    if let Err(e) = next.save(&self.dir) {
                        patch(&self.cfg.mode)?;
                        return Err(e);
                    }
                } else {
                    next.save(&self.dir)?;
                }
                self.cfg = next;
            }
            Action::Activate { id } => self.commit(
                Settings {
                    active: id,
                    ..self.cfg.clone()
                },
                self.tun,
            )?,
            Action::Delete { id } => {
                if id == "local" || id == self.cfg.active {
                    return Err(Error::Invalid("请先切换到其他配置，内置配置不可删除"));
                }
                let mut next = self.cfg.clone();
                next.profiles.retain(|p| p.id != id);
                next.save(&self.dir)?;
                self.cfg = next;
            }
            Action::Logs => {
                return Ok(json!(
                    self.core
                        .logs
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .iter()
                        .rev()
                        .collect::<Vec<_>>()
                ));
            }
            Action::Clear => {
                self.core
                    .logs
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clear();
                return Ok(Value::Null);
            }
            Action::Status => {}
            _ => return Err(Error::Invalid("操作不受支持")),
        }
        self.status()
    }
}
fn query(api: Api, a: Action) -> Result<Value> {
    match a {
        Action::Nodes => api.get("proxies"),
        Action::Rules => api.get("rules"),
        Action::Connections => api.get("connections"),
        Action::Delay {
            name,
            group,
            url,
            timeout,
        } => api.delay(
            &name,
            group,
            url.as_deref()
                .unwrap_or("https://www.gstatic.com/generate_204"),
            timeout.unwrap_or(5000),
        ),
        Action::Select { group, name } => api.request(
            Method::PUT,
            &["proxies", &group],
            &[],
            Some(json!({"name":name})),
        ),
        Action::Disconnect { id } => match id {
            Some(id) if !id.is_empty() => {
                api.request(Method::DELETE, &["connections", &id], &[], None)
            }
            None => api.request(Method::DELETE, &["connections"], &[], None),
            _ => Err(Error::Invalid("连接编号无效")),
        },
        _ => Err(Error::Invalid("操作不受支持")),
    }
}
#[cfg(windows)]
fn windows_tun(
    state: &State,
    on: bool,
    request: impl FnOnce() -> Result<crate::tun::Session>,
) -> Result<Value> {
    static SWITCH: Mutex<()> = Mutex::new(());
    let _guard = SWITCH
        .try_lock()
        .map_err(|_| Error::Invalid("正在切换 TUN，请勿重复操作"))?;
    let revision = {
        let mut app = lock(state)?;
        app.monitor()?;
        app.core.api()?;
        if app.tun == on {
            return app.status();
        }
        if !on {
            return app.switch_tun(None);
        }
        if app.bridge.is_some() {
            return Err(Error::Invalid("请先断开外接引擎再开启 TUN"));
        }
        let yaml = app.core.render(&app.cfg, true)?;
        app.core.validate(&yaml)?;
        app.revision
    };
    // 授权窗口等待期间保持普通代理工作，允许用户正常停止、退出或切换配置。
    let session = request()?;
    let mut app = lock(state)?;
    app.monitor()?;
    if !app.core.running() || app.revision != revision || app.tun || app.bridge.is_some() {
        return Err(Error::Invalid("授权期间内核或配置已变化，请重新开启 TUN"));
    }
    app.switch_tun(Some(session))
}
pub fn handle(state: State, a: Action) -> Result<Value> {
    match a {
        #[cfg(windows)]
        Action::Tun { on } if !crate::tun::is_admin() => {
            windows_tun(&state, on, crate::tun::Session::request)
        }
        Action::Manage { request } => management::run(state, *request),
        Action::Import {
            name,
            url,
            yaml,
            options,
        } => {
            let text = match (url.as_deref(), yaml) {
                (Some(_), _) => String::new(),
                (_, Some(content)) => content,
                _ => {
                    let Some(path) = rfd::FileDialog::new()
                        .add_filter("代理配置或订阅", crate::formats::FILES)
                        .pick_file()
                    else {
                        return Ok(Value::Null);
                    };
                    config::read_text(std::fs::File::open(path)?)?
                }
            };
            let mut p = Profile::new(&name, url, text)?;
            if let Some(opt) = options {
                p.options = opt;
            }
            if p.url.is_some() {
                let port = management::port(&state)?;
                p.download(None, port)?;
            } else {
                let text = std::mem::take(&mut p.yaml);
                p.normalize(text)?;
            }
            let mut app = lock(&state)?;
            app.save_profile(p, false)?;
            app.status()
        }
        Action::Refresh { id, route } => {
            management::refresh(&state, &id, route)?;
            lock(&state)?.status()
        }
        Action::Nodes
        | Action::Rules
        | Action::Connections
        | Action::Select { .. }
        | Action::Delay { .. }
        | Action::Disconnect { .. } => {
            let api = lock(&state)?.core.api()?;
            query(api, a)
        }
        _ => lock(&state)?.operate(a),
    }
}
pub fn watch(state: &State) {
    management::schedule(state);
    management::watch_delays(state);
    let weak = Arc::downgrade(state);
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_secs(2));
            let Some(state) = weak.upgrade() else { break };
            if let Ok(mut app) = state.try_lock()
                && let Err(e) = app.monitor().and_then(|_| {
                    if app.guarding && app.core.running() {
                        #[cfg(target_os = "macos")]
                        system::follow_default_service(&app.dir)?;
                        app.enable()
                    } else {
                        Ok(())
                    }
                })
            {
                app.issue = Some(e.to_string())
            }
        }
    });
}
impl Drop for App {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn tun_cancel_stale_request_and_rollback() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut app = App::open(dir.path().to_owned())?;
        app.cfg.port = crate::core::free_port()?;
        let state = Arc::new(Mutex::new(app));
        handle(state.clone(), Action::Start)?;
        let original = lock(&state)?.core.credentials()?;
        let cancel = windows_tun(&state, true, || {
            assert!(state.try_lock().is_ok());
            Err(Error::Invalid("取消"))
        });
        assert!(matches!(cancel, Err(Error::Invalid("取消"))));
        assert_eq!(original, lock(&state)?.core.credentials()?);
        let stale = windows_tun(&state, true, || {
            handle(state.clone(), Action::Stop)?;
            handle(state.clone(), Action::Start)?;
            crate::tun::test_session(true)
        });
        assert!(matches!(stale, Err(Error::Invalid(message)) if message.starts_with("授权期间")));
        let result = windows_tun(&state, true, || crate::tun::test_session(true));
        assert!(result.is_err());
        let status = handle(state.clone(), Action::Status)?;
        assert_eq!(status["running"], true);
        assert_eq!(status["tun"], false);
        lock(&state)?.core.api()?.get("version")?;
        handle(state, Action::Stop)?;
        Ok(())
    }

    #[test]
    #[ignore = "需要 WHZHUKE_ENGINE_CACHE 指向三个官方压缩包目录和空闲回环端口"]
    fn engine_sessions() -> Result<()> {
        use std::{
            io::{Read, Write},
            net::TcpListener,
        };
        let cache = std::env::var_os("WHZHUKE_ENGINE_CACHE").ok_or(Error::Invalid(
            "请设置 WHZHUKE_ENGINE_CACHE 指向已校验的外接引擎归档目录",
        ))?;
        let root = tempfile::tempdir()?;
        let mut app = App::open(root.path().to_owned())?;
        app.cfg.port = crate::core::free_port()?;
        let state = Arc::new(Mutex::new(app));
        let call = |action| handle(state.clone(), action);
        let manage = |request| {
            call(serde_json::from_value(
                json!({"type":"manage","request":request}),
            )?)
        };
        call(Action::Start)?;
        let catalog: Value = serde_json::from_str(include_str!("../resources/engines.json"))?;
        let platform = format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH);
        for name in ["sing-box", "xray", "v2ray"] {
            let filename = catalog[name]["assets"][&platform]["file"]
                .as_str()
                .ok_or(Error::Invalid("当前平台不支持"))?;
            let file = root.path().join(filename);
            std::fs::copy(PathBuf::from(&cache).join(filename), &file)?;
            let outbound = if name == "sing-box" {
                json!({"type":"direct","tag":"test"})
            } else {
                json!({"protocol":"freedom","tag":"test"})
            };
            let mut config = json!({"outbounds":[outbound]});
            if name != "sing-box" {
                config["routing"] =
                    json!({"rules":[{"type":"field","ip":["geoip:private"],"outboundTag":"test"}]});
            }
            let text = config.to_string();
            let status = manage(json!({"op":"connectEngine","name":name,"text":text}))?;
            assert_eq!(status["bridge"], name);
            assert!(call(Action::Mode { mode: Mode::Direct }).is_err());
            let listener = TcpListener::bind(("127.0.0.1", 0))?;
            let addr = listener.local_addr()?;
            thread::spawn(move || -> std::io::Result<()> {
                let (mut stream, _) = listener.accept()?;
                let mut buf = [0; 2048];
                stream.set_read_timeout(Some(Duration::from_secs(5)))?;
                stream.read(&mut buf).map(|_| ())?;
                stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
                )
            });
            let resp = reqwest::blocking::Client::builder()
                .timeout(Duration::from_secs(10))
                .proxy(reqwest::Proxy::all(format!(
                    "http://127.0.0.1:{}",
                    lock(&state)?.cfg.port
                ))?)
                .build()?
                .get(format!("http://{addr}/test"))
                .send()?;
            assert_eq!(resp.text()?, "ok", "{name}");
            println!("{name} forwarded loopback HTTP through Mihomo");
            manage(json!({"op":"disconnectEngine"}))?;
            assert_eq!(call(Action::Rules)?["rules"][0]["proxy"], "本地出口");
            manage(json!({"op":"removeEngine","name":name}))?;
            assert!(!file.exists());
        }
        call(Action::Stop)?;
        Ok(())
    }

    #[test]
    #[ignore = "需要经校验的内核和本机回环端口"]
    fn lifecycle() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut app = App::open(dir.path().to_owned())?;
        app.cfg.port = crate::core::free_port()?;
        let s = Arc::new(Mutex::new(app));
        let call = |a| handle(s.clone(), a);
        assert_eq!(call(Action::Start)?["running"], true);
        assert_eq!(call(Action::Mode { mode: Mode::Global })?["mode"], "global");
        assert_eq!(call(Action::Mode { mode: Mode::Rule })?["mode"], "rule");
        assert!(
            call(Action::Import {
                name: "broken".into(),
                options: None,
                url: None,
                yaml: Some("rules: ['MATCH,missing']".into())
            })
            .is_err()
        );
        let good=call(Action::Import{name:"test".into(),options:None,url:None,yaml:Some("proxy-groups: [{name: 出口, type: select, proxies: [DIRECT, REJECT]}]\nrules: ['MATCH,出口']".into())})?;
        let id = good["profiles"][1]["id"]
            .as_str()
            .ok_or(Error::Invalid("缺少编号"))?
            .to_string();
        call(Action::Activate { id: id.clone() })?;
        call(Action::Select {
            group: "出口".into(),
            name: "REJECT".into(),
        })?;
        assert_eq!(call(Action::Nodes)?["proxies"]["出口"]["now"], "REJECT");
        assert_eq!(call(Action::Rules)?["rules"][0]["proxy"], "出口");
        call(Action::Connections)?;
        let manage = |v: Value| -> Result<Value> {
            call(serde_json::from_value(
                json!({"type":"manage","request":v}),
            )?)
        };
        let original = manage(json!({"op":"profile","id":id}))?;
        let mut p = original["profile"].clone();
        p["extension"]["merge"] = json!("+rules: ['DOMAIN,merge.example,DIRECT']");
        p["extension"]["script"] = json!("function main(c){console.log('ok');return c}");
        let preview = manage(json!({"op":"preview","profile":p}))?;
        assert_eq!(preview["logs"][0], "ok");
        manage(json!({"op":"edit","profile":p,"stamp":original["stamp"]}))?;
        assert_eq!(call(Action::Rules)?["rules"][0]["payload"], "merge.example");
        assert!(manage(json!({"op":"edit","profile":p,"stamp":original["stamp"]})).is_err());
        let edited = manage(json!({"op":"profile","id":id}))?;
        p["extension"]["merge"] = json!("rules: ['MATCH,missing-node']");
        assert!(manage(json!({"op":"edit","profile":p,"stamp":edited["stamp"]})).is_err());
        assert_eq!(call(Action::Rules)?["rules"][0]["payload"], "merge.example");
        manage(
            json!({"op":"rule","id":id,"stamp":edited["stamp"],"rule":"DOMAIN,quick.example,REJECT"}),
        )?;
        assert_eq!(call(Action::Rules)?["rules"][0]["payload"], "quick.example");
        for kind in ["rules", "proxies"] {
            manage(json!({"op":"provider","kind":kind}))?;
        }
        manage(json!({"op":"flush"}))?;
        manage(json!({"op":"backup","action":"create"}))?;
        let backups = manage(json!({"op":"backup","action":"list"}))?;
        assert!(manage(json!({"op":"backup","action":"restore","name":backups[0]})).is_err());
        call(Action::Activate { id: "local".into() })?;
        call(Action::Delete { id: id.clone() })?;
        assert_eq!(call(Action::Stop)?["running"], false);
        assert_eq!(call(Action::Boot)?["running"], false);
        assert_eq!(
            manage(json!({"op":"backup","action":"restore","name":backups[0]}))?["active"],
            id
        );
        assert!(!dir.path().join("runtime.yaml").exists());
        Ok(())
    }
}
