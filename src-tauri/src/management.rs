use super::*;
use crate::{enhance::Extension, network::Network};
use chrono::Utc;

use sha2::{Digest, Sha256};
use std::time::Instant;

#[derive(serde::Serialize)]
pub(super) struct DelayPlan {
    group: String,
    seconds: u32,
    #[serde(skip)]
    url: String,
    #[serde(skip)]
    timeout: u32,
    #[serde(skip)]
    last: Instant,
}

impl DelayPlan {
    fn new(group: String, url: String, timeout: u32, seconds: u32) -> Result<Self> {
        if !(30..=30000).contains(&seconds) || !(500..=30000).contains(&timeout) {
            return Err(Error::Invalid(
                "间隔应为 30–30000 秒，超时应为 500–30000 毫秒",
            ));
        }
        crate::subscription::url(&url)?;
        Ok(Self {
            group,
            seconds,
            url: url.trim().into(),
            timeout,
            last: Instant::now(),
        })
    }
    fn due(&mut self, now: Instant) -> bool {
        if now.duration_since(self.last).as_secs() < u64::from(self.seconds) {
            return false;
        }
        self.last = now;
        true
    }
}

// 只让一个工作线程访问测速接口，发起请求前释放应用锁。
pub fn watch_delays(state: &State) {
    let weak = Arc::downgrade(state);
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_secs(2));
            let Some(s) = weak.upgrade() else { break };
            let task = s.try_lock().ok().and_then(|mut app| {
                let plan = app.delay_plan.as_mut()?;
                if !plan.due(Instant::now()) {
                    return None;
                }
                let args = (plan.group.clone(), plan.url.clone(), plan.timeout);
                Some((app.core.api().ok()?, args, app.dir.clone()))
            });
            if let Some((api, (group, url, timeout), dir)) = task {
                if api.delay(&group, true, &url, timeout).is_err() {
                    let _ = crate::journal::record(&dir, "后台策略组测速", true);
                } else if let Ok(mut app) = s.lock() {
                    app.revision += 1;
                }
            }
        }
    });
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Request {
    Engines,
    DownloadEngine {
        name: String,
    },
    RemoveEngine {
        name: String,
    },
    ConnectEngine {
        name: String,
        text: String,
    },
    DisconnectEngine,
    ReadImport {
        rules: bool,
    },
    Inspect {
        text: String,
        #[serde(rename = "nodesOnly")]
        nodes_only: bool,
    },
    ConvertRules {
        text: String,
        policy: String,
        force: bool,
    },
    BatchRules {
        id: String,
        stamp: String,
        text: String,
        policy: String,
        force: bool,
    },
    RemoteRules {
        id: String,
        stamp: String,
        name: String,
        url: String,
        format: String,
        behavior: String,
        policy: String,
    },
    Profile {
        id: String,
    },
    Edit {
        profile: Box<Profile>,
        stamp: String,
    },
    Global {
        extension: Option<Extension>,
    },
    Preview {
        profile: Option<Box<Profile>>,
        global: Option<Extension>,
    },
    Export {
        id: String,
    },
    Reorder {
        ids: Vec<String>,
    },
    Remove {
        ids: Vec<String>,
    },
    RefreshAll,
    Network {
        network: Option<Box<Network>>,
        port: Option<u16>,
    },
    Journal {
        clear: bool,
    },
    FreePort,
    Credentials,
    ScheduleDelay {
        group: String,
        url: String,
        timeout: u32,
        seconds: u32,
    },
    RemotePlan {
        hours: u32,
        remote: Option<backup::Remote>,
    },
    Plan {
        plan: backup::Plan,
    },
    Backup {
        action: backup::Op,
        name: Option<String>,
        remote: Option<backup::Remote>,
    },
    Provider {
        kind: String,
        name: Option<String>,
        health: Option<bool>,
    },
    Unfix {
        group: String,
    },
    Test {
        url: String,
        location: bool,
    },
    Update {
        action: crate::update::Op,
        alpha: Option<bool>,
        expected: Option<String>,
    },
    Geo,
    Flush,
    Rule {
        id: String,
        stamp: String,
        rule: String,
        replace: Option<usize>,
    },
}
fn stamp(p: &Profile) -> Result<String> {
    Ok(format!("{:x}", Sha256::digest(serde_json::to_vec(p)?)))
}
pub fn port(state: &State) -> Result<Option<u16>> {
    let app = lock(state)?;
    Ok(app.core.running().then_some(app.cfg.port))
}
pub fn refresh(state: &State, id: &str, route: Option<Route>) -> Result<()> {
    let original = lock(state)?.cfg.find(id)?.clone();
    let mut next = original.clone();
    let response = next.download(route, port(state)?);
    let mut app = lock(state)?;
    if app.cfg.find(id)? != &original {
        return Err(Error::Invalid("配置已改变，本次更新结果已丢弃"));
    }
    let result = response.and_then(|_| app.save_profile(next, true));
    let _ = crate::journal::record(&app.dir, "刷新订阅", result.is_err());
    if result.is_err() {
        app.failures.insert(
            id.into(),
            (
                Utc::now().timestamp(),
                "更新失败，已保留上次可用配置".into(),
            ),
        );
    } else {
        app.failures.remove(id);
    }
    result
}
pub fn schedule(state: &State) {
    let weak = Arc::downgrade(state);
    thread::spawn(move || {
        let mut last = std::time::Instant::now();
        loop {
            thread::sleep(Duration::from_secs(20));
            let Some(s) = weak.upgrade() else { break };
            let remote = s.try_lock().ok().and_then(|mut app| {
                app.remote_plan
                    .as_mut()
                    .and_then(backup::Session::due)
                    .map(|remote| (remote, app.dir.clone(), app.cfg.clone()))
            });
            if let Some((remote, dir, cfg)) = remote {
                let result = backup::process(&dir, backup::Op::Create, None, Some(remote), &cfg);
                let _ = crate::journal::record(&dir, "定时 WebDAV 备份", result.is_err());
                if result.is_err()
                    && let Ok(mut app) = s.lock()
                {
                    app.issue = Some("定时 WebDAV 备份失败，请检查目录与凭据".into())
                }
            }
            let ids = {
                let Ok(mut app) = s.try_lock() else { continue };
                let hours = app.cfg.backup.hours;
                if hours > 0 && last.elapsed().as_secs() >= u64::from(hours) * 3600 {
                    if let Err(e) = backup::snapshot(&app.dir, &app.cfg) {
                        app.issue = Some(e.to_string())
                    }
                    last = std::time::Instant::now();
                }
                let now = Utc::now().timestamp();
                app.cfg
                    .profiles
                    .iter()
                    .filter(|p| {
                        p.next().is_some_and(|t| t <= now)
                            && app.failures.get(&p.id).is_none_or(|(t, _)| now - t >= 300)
                    })
                    .map(|p| p.id.clone())
                    .collect::<Vec<_>>()
            };
            for id in ids {
                let _ = refresh(&s, &id, None);
            }
        }
    });
}
#[test]
fn delay_schedule_respects_interval_and_redacts_url() -> Result<()> {
    let plan = |seconds, timeout| {
        DelayPlan::new(
            "组".into(),
            "https://example.org/check".into(),
            timeout,
            seconds,
        )
    };
    assert!(plan(29, 500).is_err());
    assert!(plan(30, 499).is_err());
    let mut p = plan(30, 500)?;
    let t = p.last;
    assert!(!p.due(t + Duration::from_secs(29)));
    assert!(p.due(t + Duration::from_secs(30)));
    assert!(!p.due(t + Duration::from_secs(31)));
    assert_eq!(json!(p), json!({"seconds":30,"group":"组"}));
    Ok(())
}

pub fn run(state: State, request: Request) -> Result<Value> {
    use Request::*;
    match request {
        Engines => return crate::engine::list(&lock(&state)?.dir),
        DownloadEngine { name } => {
            let dir = lock(&state)?.dir.clone();
            crate::engine::download(&dir, &name)?;
            return crate::engine::list(&dir);
        }
        RemoveEngine { name } => {
            let app = lock(&state)?;
            if app.bridge.as_ref().is_some_and(|b| b.name == name) {
                return Err(Error::Invalid("请先断开此引擎"));
            }
            crate::engine::remove(&app.dir, &name)?;
            return crate::engine::list(&app.dir);
        }
        ConnectEngine { name, text } => {
            let (base, rev) = {
                let app = lock(&state)?;
                (app.dir.clone(), app.revision)
            };
            let bridge = crate::engine::Bridge::launch(&base, name, &text)?;
            let mut app = lock(&state)?;
            if rev != app.revision {
                return Err(Error::Invalid("运行配置已改变，请重新连接"));
            }
            app.switch_engine(Some(bridge))?;
        }
        DisconnectEngine => {
            let mut app = lock(&state)?;
            if app.bridge.is_some() {
                app.switch_engine(None)?
            }
        }
        ReadImport { rules } => {
            let filter = if rules {
                &[
                    "list", "txt", "yaml", "yml", "json", "jsonc", "rules", "conf", "hosts", "ini",
                    "mrs", "srs",
                ][..]
            } else {
                crate::formats::FILES
            };
            let Some(path) = rfd::FileDialog::new()
                .add_filter(
                    if rules {
                        "分流规则"
                    } else {
                        "UTF-8 配置"
                    },
                    filter,
                )
                .pick_file()
            else {
                return Ok(Value::Null);
            };
            let name = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("本地配置");
            let ext = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase();
            let text = if rules && matches!(ext.as_str(), "mrs" | "srs") {
                let dir = lock(&state)?.dir.clone();
                crate::engine::unpack_rules(&dir, &path, &ext)?
            } else {
                config::read_text(std::fs::File::open(&path)?)?
            };
            return Ok(json!({"text":text,"name":name}));
        }
        Inspect { text, nodes_only } => {
            return crate::formats::convert(&text, nodes_only)?.summary();
        }
        ConvertRules {
            text,
            policy,
            force,
        } => {
            let list = crate::formats::rules::convert(&text, &policy, force)?;
            return Ok(
                json!({"count":list.len(),"items":list.iter().take(20).collect::<Vec<_>>(),"catchAll":list.iter().any(|s|s.starts_with("MATCH,"))}),
            );
        }
        BatchRules {
            id,
            stamp: origin,
            text,
            policy,
            force,
        } => {
            let list = crate::formats::rules::convert(&text, &policy, force)?;
            let mut app = lock(&state)?;
            let mut p = app.cfg.find(&id)?.clone();
            if id != app.cfg.active || stamp(&p)? != origin {
                return Err(Error::Invalid("配置已变更，请重新预览"));
            }
            if p.extension.connected || app.cfg.global.connected {
                return Err(Error::Invalid("请先断开代理链，再应用分流规则"));
            }
            let uniq = list.iter().collect::<std::collections::HashSet<_>>();
            p.extension.rules.retain(|s| !uniq.contains(s));
            p.extension.rules.splice(..0, list);
            app.save_profile(p, true)?;
        }
        RemoteRules {
            id,
            stamp: origin,
            name,
            url,
            format,
            behavior,
            policy,
        } => {
            let mut app = lock(&state)?;
            let mut p = app.cfg.find(&id)?.clone();
            if id != app.cfg.active || stamp(&p)? != origin {
                return Err(Error::Invalid("配置已变更，请重新打开"));
            }
            if p.extension.connected || app.cfg.global.connected {
                return Err(Error::Invalid("请先断开代理链，再关联规则集"));
            }
            if name.is_empty()
                || name.len() > 80
                || !name
                    .chars()
                    .all(|c| c.is_alphanumeric() || "_-.".contains(c))
                || !matches!(format.as_str(), "yaml" | "text" | "mrs")
                || !matches!(behavior.as_str(), "domain" | "ipcidr" | "classical")
                || format == "mrs" && behavior == "classical"
            {
                return Err(Error::Invalid(
                    "请检查规则集名称和格式，MRS 仅支持域名或网段",
                ));
            }
            crate::subscription::url(&url)?;
            let mut patch = if p.extension.merge.trim().is_empty() {
                serde_yaml_ng::Mapping::new()
            } else {
                serde_yaml_ng::from_str(&p.extension.merge)?
            };
            let compiled = p.render(&app.cfg, "127.0.0.1:9090", "preview", false)?.0;
            let doc = serde_yaml_ng::from_str::<serde_yaml_ng::Value>(&compiled)?;
            if doc["rule-providers"].get(&name).is_some() {
                return Err(Error::Invalid("规则集名称已占用"));
            }
            let entries = patch
                .entry("rule-providers".into())
                .or_insert_with(|| serde_yaml_ng::Value::Mapping(Default::default()))
                .as_mapping_mut()
                .ok_or(Error::Invalid("规则集合格式错误"))?;
            entries.insert(name.clone().into(),serde_yaml_ng::to_value(json!({"type":"http","url":url,"format":format,"behavior":behavior,"interval":86400}))?);
            p.extension.merge = serde_yaml_ng::to_string(&patch)?;
            p.extension.rules.insert(
                0,
                format!(
                    "RULE-SET,{name},{}",
                    crate::formats::rules::target(&policy)?
                ),
            );
            app.save_profile(p, true)?;
        }
        Provider { kind, name, health } => {
            let api = lock(&state)?.core.api()?;
            if !matches!(kind.as_str(), "proxies" | "rules") {
                return Err(Error::Invalid("集合类型无效"));
            }
            if let Some(n) = name {
                if health == Some(true) {
                    return api.request(
                        Method::GET,
                        &["providers", "proxies", &n, "healthcheck"],
                        &[],
                        None,
                    );
                }
                return api.request(Method::PUT, &["providers", &kind, &n], &[], None);
            }
            return api.request(Method::GET, &["providers", &kind], &[], None);
        }
        Test { url, location } => {
            return crate::probe::site(
                port(&state)?.ok_or(Error::Invalid("请先启动内核"))?,
                &url,
                location,
            );
        }
        Update {
            action,
            alpha,
            expected,
        } => return crate::update::run(state, action, alpha.unwrap_or(false), expected),
        Geo | Flush => {
            let api = lock(&state)?.core.api()?;
            if matches!(request, Geo) {
                api.request(Method::POST, &["configs", "geo"], &[], None)?;
            } else {
                api.request(Method::POST, &["cache", "dns", "flush"], &[], None)?;
            }
        }
        Unfix { group } => {
            let api = lock(&state)?.core.api()?;
            api.request(Method::DELETE, &["proxies", &group], &[], None)?;
        }
        RefreshAll => {
            let ids = lock(&state)?
                .cfg
                .profiles
                .iter()
                .filter(|p| p.url.is_some())
                .map(|p| p.id.clone())
                .collect::<Vec<_>>();
            let failures = ids
                .iter()
                .filter(|id| refresh(&state, id, None).is_err())
                .count();
            if failures > 0 {
                return Err(Error::Config(format!(
                    "{failures} 个订阅更新失败，已保留原配置"
                )));
            }
        }
        ScheduleDelay {
            group,
            url,
            timeout,
            seconds,
        } => {
            let mut app = lock(&state)?;
            if seconds == 0 {
                app.delay_plan = None;
            } else {
                let plan = DelayPlan::new(group, url, timeout, seconds)?;
                let list = app.core.api()?.get("proxies")?;
                if !list["proxies"][&plan.group]["all"].is_array() {
                    return Err(Error::Invalid("策略组不存在，请重新选择"));
                }
                app.delay_plan = Some(plan);
            }
        }
        RemotePlan { hours, remote } => {
            if hours > 720 {
                return Err(Error::Invalid("请填写 1 到 720 小时"));
            }
            let plan = if hours == 0 {
                None
            } else {
                let remote = remote.ok_or(Error::Invalid("请填写 WebDAV 配置"))?;
                let (dir, cfg) = {
                    let app = lock(&state)?;
                    (app.dir.clone(), app.cfg.clone())
                };
                backup::process(&dir, backup::Op::List, None, Some(remote.clone()), &cfg)?;
                Some(backup::Session {
                    hours,
                    remote,
                    last: std::time::Instant::now(),
                })
            };
            lock(&state)?.remote_plan = plan;
        }
        Export { id } => {
            let p = lock(&state)?.cfg.find(&id)?.clone();
            if let Some(file) = rfd::FileDialog::new()
                .set_file_name("profile.yaml")
                .save_file()
            {
                config::atomic_write(&file, p.yaml.as_bytes())?;
            } else {
                return Ok(Value::Null);
            }
        }
        Backup {
            action,
            name,
            remote,
        } => {
            let (cfg, dir) = {
                let a = lock(&state)?;
                (a.cfg.clone(), a.dir.clone())
            };
            match backup::process(&dir, action, name, remote, &cfg)? {
                backup::Outcome::Done(v) => return Ok(v),
                backup::Outcome::Restore(snapshot) => {
                    let mut app = lock(&state)?;
                    if app.core.running() {
                        return Err(Error::Invalid("请先停止内核再恢复备份"));
                    }
                    if serde_json::to_vec(&cfg)? != serde_json::to_vec(&app.cfg)? {
                        return Err(Error::Invalid("恢复期间配置已改变，请重试"));
                    }
                    backup::snapshot(&dir, &cfg)?;
                    app.commit(*snapshot, false)?;
                    app.failures.clear();
                }
            }
        }
        other => {
            let mut app = lock(&state)?;
            let tun = app.tun;
            match other {
                Profile { id } => {
                    let p = app.cfg.find(&id)?;
                    return Ok(json!({"profile":p,"stamp":stamp(p)?}));
                }
                Edit {
                    mut profile,
                    stamp: origin,
                } => {
                    let old = app.cfg.find(&profile.id)?;
                    if stamp(old)? != origin {
                        return Err(Error::Invalid("订阅已更新，请重新打开后编辑"));
                    }
                    if old.id == "local"
                        && (old.yaml != profile.yaml
                            || profile.url.is_some()
                            || profile.name != old.name)
                    {
                        return Err(Error::Invalid("内置配置只允许编辑扩展"));
                    }
                    if old.url.is_some() != profile.url.is_some() {
                        return Err(Error::Invalid("不能切换配置类型"));
                    }
                    profile.updated = old.updated;
                    profile.usage = old.usage.clone();
                    if profile.url != old.url {
                        profile.usage = Default::default();
                        profile.updated = 0;
                    }
                    app.failures.remove(&profile.id);
                    app.save_profile(*profile, true)?;
                }
                Global { extension } => {
                    let Some(ext) = extension else {
                        return Ok(json!(app.cfg.global));
                    };
                    let mut next = app.cfg.clone();
                    next.global = ext;
                    app.commit(next, tun)?;
                }
                Preview { profile, global } => {
                    let live_request = profile.is_none() && global.is_none();
                    let mut staged = app.cfg.clone();
                    if let Some(extension) = global {
                        staged.global = extension
                    }
                    let p = profile.as_deref().unwrap_or(app.cfg.find(&app.cfg.active)?);
                    let (mut yaml, logs) = p.render(&staged, "127.0.0.1:9090", "***", tun)?;
                    if app.core.running() && live_request {
                        let mut live: serde_yaml_ng::Mapping =
                            serde_yaml_ng::from_str(&app.core.live_yaml()?)?;
                        live.insert("secret".into(), "***".into());
                        live.insert("mode".into(), serde_yaml_ng::to_value(&app.cfg.mode)?);
                        yaml = serde_yaml_ng::to_string(&live)?;
                    } else {
                        app.core.validate(&yaml)?
                    }
                    return Ok(json!({"yaml":yaml,"logs":logs}));
                }
                Reorder { ids } => {
                    let mut next = app.cfg.clone();
                    if ids.len() != next.profiles.len() {
                        return Err(Error::Invalid("配置列表已变化"));
                    }
                    next.profiles = ids
                        .iter()
                        .map(|id| app.cfg.find(id).cloned())
                        .collect::<Result<_>>()?;
                    next.save(&app.dir)?;
                    app.cfg = next;
                }
                Remove { ids } => {
                    if ids.iter().any(|id| id == "local" || *id == app.cfg.active) {
                        return Err(Error::Invalid("不能删除内置或正在使用的配置"));
                    }
                    let mut next = app.cfg.clone();
                    next.profiles.retain(|p| !ids.contains(&p.id));
                    next.save(&app.dir)?;
                    app.cfg = next;
                }
                Network { network, port } => {
                    let Some(network) = network else {
                        return Ok(json!(&app.cfg.network));
                    };
                    let mut next = app.cfg.clone();
                    next.port = port.unwrap_or(app.cfg.port);
                    let old = &app.cfg.network;
                    if (old.pac != network.pac
                        || old.guard != network.guard
                        || old.bypass != network.bypass)
                        && system::active(&app.dir)?
                    {
                        return Err(Error::Invalid("请先关闭系统代理再更改接管设置"));
                    }
                    let changed = (
                        old.http,
                        old.socks,
                        old.redir,
                        old.tproxy,
                        old.controller,
                        old.ipv6_control,
                        old.lan,
                        app.cfg.port,
                    ) != (
                        network.http,
                        network.socks,
                        network.redir,
                        network.tproxy,
                        network.controller,
                        network.ipv6_control,
                        network.lan,
                        next.port,
                    );
                    if changed && app.core.running() {
                        return Err(Error::Invalid("修改监听端口或局域网设置前请先停止内核"));
                    }
                    if changed {
                        network.probe(next.port)?
                    }
                    next.network = *network;
                    app.commit(next, tun)?;
                }
                Plan { plan } => {
                    let mut next = app.cfg.clone();
                    next.backup = plan;
                    next.save(&app.dir)?;
                    app.cfg = next;
                }
                Journal { clear } => return Ok(json!(crate::journal::lines(&app.dir, clear)?)),
                FreePort => return Ok(json!(crate::core::free_port()?)),
                Credentials => return app.core.credentials(),
                Rule {
                    rule,
                    replace,
                    id,
                    stamp: origin,
                } => {
                    if id != app.cfg.active || stamp(app.cfg.find(&id)?)? != origin {
                        return Err(Error::Invalid("配置已改变，请重新打开规则编辑器"));
                    }
                    let mut p = app.cfg.find(&app.cfg.active)?.clone();
                    if rule.contains(['\r', '\n']) || rule.len() > 4096 {
                        return Err(Error::Invalid("规则格式不正确"));
                    }
                    if let Some(i) = replace {
                        let r = p
                            .extension
                            .rules
                            .get_mut(i)
                            .ok_or(Error::Invalid("规则已变更"))?;
                        if rule.is_empty() {
                            p.extension.rules.remove(i);
                        } else {
                            *r = rule;
                        }
                    } else {
                        p.extension.rules.insert(0, rule);
                    }
                    app.save_profile(p, true)?;
                }
                _ => return Err(Error::Invalid("未知操作")),
            }
        }
    }
    lock(&state)?.status()
}
