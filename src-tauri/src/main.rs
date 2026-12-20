#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod app;
mod backup;
mod client_update;
mod config;
mod core;
mod desktop;
use desktop::show;
mod engine;
mod enhance;
mod error;
mod formats;
mod journal;
mod machine;
mod network;
mod probe;
mod startup;
mod subscription;
mod system;
mod tray;
#[cfg(windows)]
mod tun;
mod update;
#[cfg(windows)]
mod uwp;

use app::{Action, App, State};
use tauri::{
    Manager,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

#[tauri::command]
async fn execute(
    handle: tauri::AppHandle,
    state: tauri::State<'_, State>,
    action: Action,
) -> std::result::Result<serde_json::Value, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let res = app::handle(state, action)?;
        if res.get("profiles").is_some() {
            tray::status(&handle, &res);
        }
        if res.get("proxies").is_some() || res["running"] == false {
            let _ = tray::refresh(&handle, &res);
        }
        Ok::<_, error::Error>(res)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}
fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    // 授权进程不初始化 WebView、单实例插件、启动脚本或托盘。
    #[cfg(windows)]
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new(tun::WORKER)) {
        return Ok(tun::worker()?);
    }
    #[cfg(all(windows, debug_assertions))]
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--test-windows-tun")) {
        return Ok(tun::smoke_test()?);
    }
    let mut context = tauri::generate_context!();
    if std::env::args_os().any(|a| a == "--smoke-test" || a == "--resident") {
        context.config_mut().app.windows[0].visible = false
    }
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg("--background")
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(client_update::ClientUpdate::default())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .on_window_event(|win, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event
                && win.label() == "main"
                && desktop::close_to_tray(win.app_handle())
                && win.hide().is_ok()
            {
                api.prevent_close();
            }
        })
        .invoke_handler(tauri::generate_handler![
            execute,
            desktop::desktop,
            client_update::client_update
        ])
        .setup(|app| {
            let smoke = std::env::args_os().any(|a| a == "--smoke-test");
            let dir = if smoke {
                let tmp = tempfile::Builder::new().prefix("flux-smoke-").tempdir()?;
                let path = tmp.path().to_owned();
                app.manage(tmp);
                path
            } else {
                app.path().app_local_data_dir()?
            };
            desktop::setup(app.handle(), dir.clone(), smoke)?;
            let state = State::new(std::sync::Mutex::new(App::open(dir.clone())?));
            app::watch(&state);
            app.manage(state);
            let open = MenuItem::with_id(app, "open", "打开逐科流光", true, None::<&str>)?;
            let exit = MenuItem::with_id(app, "exit", "退出并恢复代理", true, None::<&str>)?;
            let menu = Menu::new(app)?;
            menu.append(&open)?;
            tray::attach(app.handle(), &menu)?;
            for (id, name) in [
                ("core", "启动 / 停止内核"),
                ("system", "切换系统代理"),
                ("tun", "切换 TUN"),
                ("rule", "规则模式"),
                ("global", "全局模式"),
                ("direct", "直连模式"),
                ("sleep", "进入轻量模式"),
            ] {
                menu.append(&MenuItem::with_id(app, id, name, true, None::<&str>)?)?;
            }
            menu.append(&exit)?;
            TrayIconBuilder::with_id("main")
                .icon(desktop::TRAY_ICON)
                .tooltip("逐科流光")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| desktop::dispatch(app, e.id.as_ref()))
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        desktop::left_click(tray.app_handle())
                    }
                })
                .build(app)?;
            desktop::apply_tray(app.handle());
            tray::watch(app.handle());
            if !smoke {
                startup::launch(dir);
            }
            Ok(())
        })
        .build(context)?;
    app.run(|handle, event| {
        if let tauri::RunEvent::ExitRequested {
            code: None,
            ref api,
            ..
        } = event
            && handle
                .state::<desktop::Desktop>()
                .sleeping
                .load(std::sync::atomic::Ordering::SeqCst)
        {
            api.prevent_exit()
        }
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            show(handle)
        }
        if let tauri::RunEvent::Exit = event
            && let Some(state) = handle.try_state::<State>()
        {
            let mut app = state.lock().unwrap_or_else(|e| e.into_inner());
            if let Err(e) = app.stop() {
                eprintln!("{e}")
            }
        }
    });
    Ok(())
}
