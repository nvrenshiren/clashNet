use crate::{
    app::{self, Action, State},
    config::{Mode, atomic_write},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_opener::OpenerExt;

pub const TRAY_ICON: tauri::image::Image<'static> = tauri::include_image!("icons/tray.png");

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum TrayClick {
    #[default]
    Open,
    Toggle,
    Cycle,
    Menu,
}
#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum TrayColor {
    #[default]
    Brand,
    #[cfg(target_os = "macos")]
    System,
    White,
    Dark,
}
#[derive(Deserialize, Serialize, Clone)]
#[serde(default)]
pub struct Preferences {
    silent: bool,
    shortcuts: Vec<String>,
    resident: bool,
    click: TrayClick,
    icon: TrayColor,
    speed: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            silent: false,
            shortcuts: vec![String::new(); 8],
            resident: true,
            click: TrayClick::Open,
            #[cfg(target_os = "macos")]
            icon: TrayColor::System,
            #[cfg(not(target_os = "macos"))]
            icon: TrayColor::Brand,
            speed: true,
        }
    }
}
impl Preferences {
    fn normalize(&mut self) {
        self.shortcuts.resize(8, String::new());
    }
}
pub fn close_to_tray(app: &AppHandle) -> bool {
    app.try_state::<Desktop>()
        .is_some_and(|d| d.resident.load(Ordering::Acquire))
        && app.tray_by_id("main").is_some()
}
pub fn left_click(app: &AppHandle) {
    let choice = app
        .state::<Desktop>()
        .prefs
        .try_lock()
        .map(|p| p.click)
        .unwrap_or_default();
    match choice {
        TrayClick::Open => show(app),
        TrayClick::Toggle => dispatch(app, "toggle"),
        TrayClick::Cycle => dispatch(app, "cycle"),
        TrayClick::Menu => {}
    }
}
pub fn apply_tray(app: &AppHandle) {
    if let Ok(p) = app.state::<Desktop>().prefs.try_lock() {
        style_tray(app, &p)
    }
}
fn style_tray(app: &AppHandle, p: &Preferences) {
    let Some(tray) = app.tray_by_id("main") else {
        return;
    };
    let _ = tray.set_show_menu_on_left_click(p.click == TrayClick::Menu);
    let image = TRAY_ICON;
    let mut bytes = image.rgba().to_vec();
    if !matches!(p.icon, TrayColor::Brand) {
        let shade = if matches!(p.icon, TrayColor::White) {
            255
        } else {
            32
        };
        for pixel in bytes.as_chunks_mut::<4>().0 {
            pixel[..3].fill(shade)
        }
    }
    let icon = tauri::image::Image::new_owned(bytes, image.width(), image.height());
    #[cfg(target_os = "macos")]
    let _ = tray.set_icon_with_as_template(Some(icon), matches!(p.icon, TrayColor::System));
    #[cfg(not(target_os = "macos"))]
    let _ = tray.set_icon(Some(icon));
}
pub fn speed(app: &AppHandle) -> bool {
    app.try_state::<Desktop>()
        .is_some_and(|d| d.speed.load(Ordering::Relaxed))
}
pub struct Desktop {
    dir: PathBuf,
    prefs: Mutex<Preferences>,
    pub sleeping: AtomicBool,
    resident: AtomicBool,
    speed: AtomicBool,
    smoke: bool,
    incoming: Mutex<Option<String>>,
    startup: Mutex<Option<(String, crate::startup::Script)>>,
    drafts: Mutex<std::collections::HashMap<String, tempfile::TempPath>>,
}
pub fn setup(app: &AppHandle, dir: PathBuf, smoke: bool) -> Result<(), Box<dyn std::error::Error>> {
    let path = dir.join("desktop.json");
    let mut prefs: Preferences = if path.exists() {
        serde_json::from_slice(&std::fs::read(path)?).unwrap_or_default()
    } else {
        Preferences::default()
    };
    prefs.normalize();
    if prefs.silent
        && std::env::args_os().any(|a| a == "--background")
        && let Some(w) = app.get_webview_window("main")
    {
        w.hide()?
    }
    let keys = prefs.shortcuts.clone();
    app.manage(Desktop {
        dir,
        resident: AtomicBool::new(prefs.resident),
        speed: AtomicBool::new(prefs.speed),
        prefs: Mutex::new(prefs),
        sleeping: AtomicBool::new(false),
        smoke,
        startup: Mutex::default(),
        drafts: Mutex::default(),
        incoming: Mutex::new(
            app.deep_link()
                .get_current()?
                .and_then(|urls| urls.first().map(ToString::to_string)),
        ),
    });
    let handle = app.clone();
    app.deep_link().on_open_url(move |event| {
        if let Some(url) = event.urls().first()
            && matches!(url.scheme(), "flux-desktop" | "whzhuke-clash")
        {
            if let Ok(mut slot) = handle.state::<Desktop>().incoming.lock() {
                *slot = Some(url.to_string());
            }
            show(&handle);
            let _ = handle.emit("incoming-profile", ());
        }
    });
    if let Err(error) = bind(app, &keys) {
        eprintln!("无法加载快捷键 · {error}")
    }
    Ok(())
}
pub fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    } else if let Some(d) = app.try_state::<Desktop>()
        && d.sleeping.swap(false, Ordering::SeqCst)
    {
        let handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let result =
                tauri::WebviewWindowBuilder::from_config(&handle, &handle.config().app.windows[0])
                    .and_then(|b| b.build());
            if let Ok(w) = &result {
                let _ = w.show();
                let _ = w.set_focus();
            }
            if let Err(e) = result {
                handle
                    .state::<Desktop>()
                    .sleeping
                    .store(true, Ordering::SeqCst);
                eprintln!("{e}")
            }
        });
    }
}
pub fn dispatch(app: &AppHandle, id: &str) {
    match id {
        "open" => show(app),
        "exit" => app.exit(0),
        "tests" => {
            show(app);
            let _ = app.emit("desktop-page", "tests");
        }
        "nodes" => {
            show(app);
            let _ = app.emit("desktop-page", "nodes");
        }
        "toggle" => {
            if let Some(w) = app.get_webview_window("main")
                && w.is_visible().unwrap_or(false)
            {
                let _ = w.hide();
            } else {
                show(app)
            }
        }
        "sleep" => {
            if let Some(w) = app.get_webview_window("main") {
                let d = app.state::<Desktop>();
                d.sleeping.store(true, Ordering::SeqCst);
                if w.destroy().is_err() {
                    d.sleeping.store(false, Ordering::SeqCst);
                }
            }
        }
        _ => {
            let state = app.state::<State>().inner().clone();
            let id = id.to_owned();
            let handle = app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let apply = || {
                    if let Some(raw) = id.strip_prefix("node:") {
                        let [group, name]: [String; 2] = serde_json::from_str(raw)?;
                        app::handle(state.clone(), Action::Select { group, name })?;
                        let nodes = app::handle(state.clone(), Action::Nodes)?;
                        let _ = crate::tray::refresh(&handle, &nodes);
                        let _ = handle.emit("desktop-nodes", ());
                        return Ok(nodes);
                    }
                    let status = app::handle(state.clone(), Action::Status)?;
                    let action = match id.as_str() {
                        "core" => {
                            if status["running"] == true {
                                Action::Stop
                            } else {
                                Action::Start
                            }
                        }
                        "system" => Action::System {
                            on: status["system"] != true,
                        },
                        "tun" => Action::Tun {
                            on: status["tun"] != true,
                        },
                        "rule" => Action::Mode { mode: Mode::Rule },
                        "global" => Action::Mode { mode: Mode::Global },
                        "direct" => Action::Mode { mode: Mode::Direct },
                        "cycle" => Action::Mode {
                            mode: match status["mode"].as_str() {
                                Some("rule") => Mode::Global,
                                Some("global") => Mode::Direct,
                                _ => Mode::Rule,
                            },
                        },
                        _ => return Ok(status),
                    };
                    let result = app::handle(state.clone(), action)?;
                    crate::tray::status(&handle, &result);
                    Ok::<_, crate::error::Error>(result)
                };
                if let Err(e) = apply() {
                    show(&handle);
                    let _ = handle.emit("desktop-error", e.to_string());
                }
            });
        }
    }
}
fn bind(app: &AppHandle, keys: &[String]) -> Result<(), String> {
    for (key, id) in keys.iter().zip([
        "toggle", "system", "tun", "cycle", "core", "nodes", "tests", "rule",
    ]) {
        if key.trim().is_empty() {
            continue;
        }
        if !key.contains('+') {
            return Err("快捷键必须包含修饰键".into());
        }
        app.global_shortcut()
            .on_shortcut(key.as_str(), move |app, _, e| {
                if e.state == ShortcutState::Pressed {
                    dispatch(app, id)
                }
            })
            .map_err(|e| format!("{key} · {e}"))?;
    }
    Ok(())
}
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Command {
    Incoming,
    Get,
    Auto {
        on: bool,
    },
    Save {
        #[serde(flatten)]
        prefs: Preferences,
    },
    Quit,
    Machine,
    OpenLog,
    PickScript,
    SetScript {
        selection: Option<String>,
    },
    External {
        yaml: String,
    },
    ReadDraft {
        id: String,
    },
    CloseDraft {
        id: String,
    },
    #[cfg(debug_assertions)]
    Devtools,
    #[cfg(windows)]
    Uwp {
        package: Option<String>,
        on: Option<bool>,
    },
    Open {
        url: String,
    },
    Folder,
    Report,
    Restart,
    Sleep,
}
fn perform(app: AppHandle, cmd: Command) -> Result<Value, String> {
    let d = app.state::<Desktop>();

    match cmd {
        Command::Incoming => {
            return Ok(json!(d.incoming.lock().map_err(|_| "读取链接失败")?.take()));
        }
        Command::Auto { on } => {
            if d.smoke {
                return Err("测试环境禁止更改系统启动项".into());
            }
            let auto = app.autolaunch();
            if on { auto.enable() } else { auto.disable() }.map_err(|e| e.to_string())?;
        }
        Command::Quit => {
            app.exit(0);
            return Ok(Value::Null);
        }
        #[cfg(windows)]
        Command::Uwp { package, on } => {
            if d.smoke && package.is_some() {
                return Err("测试环境禁止更改回环豁免".into());
            }
            return crate::uwp::run(package, on).map_err(|e| e.to_string());
        }
        Command::Machine => return Ok(crate::machine::sample()),
        Command::Save { prefs: mut next } => {
            let mut old = d.prefs.lock().map_err(|_| "读取偏好失败")?;
            next.normalize();
            if d.smoke && next.shortcuts.iter().any(|k| !k.is_empty()) {
                return Err("隔离测试不注册全局快捷键".into());
            }
            let bytes = serde_json::to_vec(&next).map_err(|e| e.to_string())?;
            let manager = app.global_shortcut();
            manager.unregister_all().map_err(|e| e.to_string())?;
            if let Err(e) = bind(&app, &next.shortcuts).and_then(|_| {
                atomic_write(&d.dir.join("desktop.json"), &bytes).map_err(|e| e.to_string())
            }) {
                let _ = manager.unregister_all();
                let _ = bind(&app, &old.shortcuts);
                return Err(e);
            }
            d.resident.store(next.resident, Ordering::Release);
            d.speed.store(next.speed, Ordering::Relaxed);
            *old = next;
            drop(old);
            apply_tray(&app);
        }
        Command::Open { url } => {
            let u = crate::subscription::url(&url).map_err(|e| e.to_string())?;
            if !u.username().is_empty() || u.password().is_some() {
                return Err("网址中不应包含凭据".into());
            }
            app.opener()
                .open_url(u.to_string(), None::<&str>)
                .map_err(|e| e.to_string())?;
            return Ok(Value::Null);
        }
        Command::External { yaml } => {
            use std::io::Write;
            if d.smoke || yaml.len() > 8 * 1024 * 1024 {
                return Err("当前无法创建外部草稿".into());
            }
            let mut temp = tempfile::Builder::new()
                .prefix("edit-")
                .suffix(".yaml")
                .tempfile_in(&d.dir)
                .map_err(|e| e.to_string())?;
            temp.write_all(yaml.as_bytes()).map_err(|e| e.to_string())?;
            let path = temp.into_temp_path();
            let id = uuid::Uuid::new_v4().to_string();
            app.opener()
                .open_path(path.to_string_lossy(), None::<&str>)
                .map_err(|e| e.to_string())?;
            d.drafts
                .lock()
                .map_err(|_| "读取草稿失败")?
                .insert(id.clone(), path);
            return Ok(json!(id));
        }
        Command::ReadDraft { id } => {
            let drafts = d.drafts.lock().map_err(|_| "读取草稿失败")?;
            let path = drafts.get(&id).ok_or("草稿已关闭")?;
            if !path.symlink_metadata().is_ok_and(|v| v.is_file()) {
                return Err("草稿文件无效".into());
            }
            let yaml =
                crate::config::read_text(std::fs::File::open(path).map_err(|e| e.to_string())?)
                    .map_err(|e| e.to_string())?;
            return Ok(json!(yaml));
        }
        Command::CloseDraft { id } => {
            d.drafts.lock().map_err(|_| "读取草稿失败")?.remove(&id);
            return Ok(Value::Null);
        }
        Command::PickScript => {
            if d.smoke {
                return Err("测试环境禁止选择启动脚本".into());
            }
            let Some(script) = crate::startup::Script::pick().map_err(|e| e.to_string())? else {
                return Ok(Value::Null);
            };
            let id = uuid::Uuid::new_v4().to_string();
            let response = json!({"id":id,"path":script.path,"digest":script.digest});
            *d.startup.lock().map_err(|_| "读取选择失败")? = Some((id, script));
            return Ok(response);
        }
        Command::SetScript { selection } => {
            if d.smoke {
                return Err("测试环境禁止更改启动脚本".into());
            }
            let mut chosen = d.startup.lock().map_err(|_| "读取选择失败")?;
            let script = if let Some(id) = selection {
                let (_, script) = chosen
                    .as_ref()
                    .filter(|(token, _)| token == &id)
                    .ok_or("请重新选择脚本")?;
                Some(script)
            } else {
                None
            };
            crate::startup::save(&d.dir, script).map_err(|e| e.to_string())?;
            *chosen = None;
        }
        Command::OpenLog => {
            app.opener()
                .open_path(d.dir.join("app.log").to_string_lossy(), None::<&str>)
                .map_err(|e| e.to_string())?;
            return Ok(Value::Null);
        }
        #[cfg(debug_assertions)]
        Command::Devtools => {
            if let Some(window) = app.get_webview_window("main") {
                window.open_devtools()
            }
            return Ok(Value::Null);
        }
        Command::Folder => {
            app.opener()
                .open_path(d.dir.to_string_lossy(), None::<&str>)
                .map_err(|e| e.to_string())?;
            return Ok(Value::Null);
        }
        Command::Report => {
            let mut v = app::handle(app.state::<State>().inner().clone(), Action::Status)
                .map_err(|e| e.to_string())?;
            if let Some(o) = v.as_object_mut() {
                o.retain(|k, _| {
                    matches!(
                        k.as_str(),
                        "appVersion"
                            | "version"
                            | "platform"
                            | "running"
                            | "tun"
                            | "system"
                            | "uptime"
                            | "mode"
                            | "port"
                            | "memory"
                            | "count"
                    )
                });
            }
            v["arch"] = json!(std::env::consts::ARCH);
            if let Some(path) = rfd::FileDialog::new()
                .set_file_name("flux-diagnostics.json")
                .save_file()
            {
                atomic_write(
                    &path,
                    &serde_json::to_vec_pretty(&v).map_err(|e| e.to_string())?,
                )
                .map_err(|e| e.to_string())?;
                return Ok(json!(true));
            }
            return Ok(Value::Null);
        }
        Command::Restart => {
            let state = app.state::<State>();
            app::lock(&state)
                .map_err(|e| e.to_string())?
                .stop()
                .map_err(|e| e.to_string())?;
            app.restart()
        }
        Command::Sleep => {
            dispatch(&app, "sleep");
            return Ok(Value::Null);
        }
        Command::Get => {}
    }

    let mut value = serde_json::to_value(&*d.prefs.lock().map_err(|_| "读取偏好失败")?)
        .map_err(|e| e.to_string())?;
    value["script"] = json!(crate::startup::read(&d.dir).ok().flatten().map(|s| s.path));
    value["auto"] = json!(!d.smoke && app.autolaunch().is_enabled().map_err(|e| e.to_string())?);
    Ok(value)
}
#[tauri::command]
pub async fn desktop(app: AppHandle, cmd: Command) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || perform(app, cmd))
        .await
        .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn previous_desktop_file_stays_resident() -> Result<(), serde_json::Error> {
        let mut old: Preferences =
            serde_json::from_str(r#"{"silent":true,"shortcuts":["Ctrl+Shift+K","","",""]}"#)?;
        old.normalize();
        assert!(old.resident && old.silent && old.speed);
        assert_eq!(old.shortcuts.len(), 8);
        assert_eq!(old.shortcuts[0], "Ctrl+Shift+K");
        let command: Command = serde_json::from_str(
            r#"{"op":"save","silent":false,"resident":false,"click":"menu","icon":"dark","auto":true}"#,
        )?;
        assert!(matches!(
            command,
            Command::Save {
                prefs: Preferences {
                    resident: false,
                    click: TrayClick::Menu,
                    ..
                }
            }
        ));
        Ok(())
    }
}
