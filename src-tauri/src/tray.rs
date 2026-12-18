use serde_json::Value;
use std::{sync::Mutex, time::Instant};
use tauri::{
    AppHandle, Manager, Wry,
    menu::{Menu, MenuItem, Submenu},
};
struct Sample {
    at: Instant,
    down: u64,
    up: u64,
}
struct Live {
    traffic: MenuItem<Wry>,
    groups: Submenu<Wry>,
    previous: Mutex<Option<Sample>>,
    choices: Mutex<String>,
}
pub fn attach(app: &AppHandle, menu: &Menu<Wry>) -> tauri::Result<()> {
    let traffic = MenuItem::with_id(app, "speed", "逐科 Clash", false, None::<&str>)?;
    let groups = Submenu::with_id(app, "groups", "切换策略组节点", true)?;
    menu.append(&traffic)?;
    menu.append(&groups)?;
    app.manage(Live {
        traffic,
        groups,
        previous: Mutex::new(None),
        choices: Mutex::new(String::new()),
    });
    Ok(())
}
// 隐藏、失焦暂停或销毁 WebView 后仍让托盘独立采样。
pub fn watch(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        let mut revision = None;
        loop {
            std::thread::sleep(std::time::Duration::from_secs(2));
            if handle
                .get_webview_window("main")
                .is_some_and(|w| w.is_focused().unwrap_or(false))
            {
                revision = None;
                continue;
            }
            let Some(s) = handle.try_state::<crate::State>() else {
                break;
            };
            let snapshot = s.try_lock().ok().and_then(|mut a| a.status().ok());
            if let Some(v) = snapshot {
                status(&handle, &v);
                let changed = Some((v["running"].as_bool(), v["revision"].as_u64()));
                if changed != revision {
                    if v["running"] != true {
                        let _ = refresh(&handle, &v);
                    } else if let Ok(nodes) =
                        crate::app::handle(s.inner().clone(), crate::Action::Nodes)
                    {
                        let _ = refresh(&handle, &nodes);
                    } else {
                        continue;
                    }
                    revision = changed;
                }
            }
        }
    });
}
pub fn status(app: &AppHandle, v: &Value) {
    let Some(live) = app.try_state::<Live>() else {
        return;
    };
    let label = {
        let Ok(mut prev) = live.previous.lock() else {
            return;
        };
        if !crate::desktop::speed(app) {
            *prev = None;
            if v["running"] == true {
                "内核运行中".into()
            } else {
                "内核已停止".into()
            }
        } else if v["running"] != true {
            *prev = None;
            "内核已停止".to_string()
        } else {
            let s = Sample {
                at: Instant::now(),
                down: v["download"].as_u64().unwrap_or_default(),
                up: v["upload"].as_u64().unwrap_or_default(),
            };
            let text = if let Some(p) = &*prev {
                let delta = s.at.duration_since(p.at).as_secs_f64();
                if delta < 0.7 {
                    return;
                }
                let rate = |n: u64| {
                    let k = n as f64 / 1024. / delta;
                    if k > 1024. {
                        format!("{:.1} MB/s", k / 1024.)
                    } else {
                        format!("{k:.0} KB/s")
                    }
                };
                format!(
                    "↓ {}    ↑ {}",
                    rate(s.down.saturating_sub(p.down)),
                    rate(s.up.saturating_sub(p.up))
                )
            } else {
                "内核运行中".to_string()
            };
            *prev = Some(s);
            text
        }
    };
    let _ = live.traffic.set_text(&label);
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(format!("逐科 Clash · {label}")));
    }
}
pub fn refresh(app: &AppHandle, v: &Value) -> tauri::Result<()> {
    let Some(live) = app.try_state::<Live>() else {
        return Ok(());
    };
    let Ok(mut cached) = live.choices.try_lock() else {
        return Ok(());
    };
    let mut groups = Vec::new();
    if let Some(map) = v["proxies"].as_object() {
        let mut budget = 300;
        for (group, node) in map {
            if node["type"] != "Selector" || budget == 0 {
                continue;
            }
            let Some(all) = node["all"].as_array() else {
                continue;
            };
            let names = all
                .iter()
                .filter_map(Value::as_str)
                .take(budget.min(60))
                .collect::<Vec<_>>();
            budget -= names.len();
            groups.push((group, node["now"].as_str().unwrap_or_default(), names))
        }
    }
    let key = serde_json::json!(groups).to_string();
    if key == *cached {
        return Ok(());
    }
    for item in live.groups.items()? {
        live.groups.remove(&item)?;
    }
    for (group, now, names) in groups {
        let sub = Submenu::new(app, group, true)?;
        for name in names {
            let label = if name == now {
                format!("✓ {name}")
            } else {
                name.to_owned()
            };
            let id = format!("node:{}", serde_json::json!([group, name]));
            sub.append(&MenuItem::with_id(app, id, label, true, None::<&str>)?)?;
        }
        live.groups.append(&sub)?;
    }
    *cached = key;
    Ok(())
}
