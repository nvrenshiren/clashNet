//! 发行源和公钥绑定在构建中，订阅、备份和页面均不能指定更新包。
use serde::Deserialize;
use serde_json::{Value, json};
use std::{sync::Mutex, time::Duration};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::watch;

#[derive(Default)]
struct Pending {
    cancel: Option<watch::Sender<bool>>,
    release: Option<Update>,
    verified: Option<Vec<u8>>,
}
#[derive(Default)]
pub struct ClientUpdate(Mutex<Pending>);
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Step {
    Status,
    Check,
    Download,
    Cancel,
    Install,
    OpenRelease,
}
const RELEASE_PAGE: &str = "https://github.com/nvrenshiren/clashNet/releases/latest";

fn summary(p: &Pending) -> Value {
    json!({"configured":true,"version":p.release.as_ref().map(|r|&r.version),
      "notes":p.release.as_ref().and_then(|r|r.body.as_deref()),"working":p.cancel.is_some(),"ready":p.verified.is_some()})
}
impl ClientUpdate {
    fn lock(&self) -> std::sync::MutexGuard<'_, Pending> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}
#[tauri::command]
pub async fn client_update(
    app: AppHandle,
    step: Step,
    expected: Option<String>,
) -> Result<Value, String> {
    let state = app.state::<ClientUpdate>();
    if matches!(step, Step::OpenRelease) {
        app.opener()
            .open_url(RELEASE_PAGE, None::<&str>)
            .map_err(|e| e.to_string())?;
        return Ok(summary(&state.lock()));
    }
    let (send, mut receive) = watch::channel(false);
    let (release, package) = {
        let mut p = state.lock();
        if matches!(step, Step::Status) {
            return Ok(summary(&p));
        }
        if matches!(step, Step::Cancel) {
            if let Some(tx) = &p.cancel {
                let _ = tx.send(true);
            } else {
                p.verified = None;
            }
            return Ok(summary(&p));
        }
        if p.cancel.is_some() {
            return Err("已有更新任务".into());
        }
        if !matches!(step, Step::Check)
            && (expected.is_none() || p.release.as_ref().map(|v| &v.version) != expected.as_ref())
        {
            return Err("版本已变化，请重新检查".into());
        }
        if matches!(step, Step::Install) && p.verified.is_none() {
            return Err("请先下载并验证更新".into());
        }
        if matches!(step, Step::Check) {
            p.release = None;
        }
        p.cancel = Some(send);
        (p.release.clone(), p.verified.take())
    };
    let outcome = async {
        if matches!(step, Step::Check) {
            // 使用 tauri.conf.json 中绑定的官方发行地址和公钥。
            let updater = app
                .updater_builder()
                .timeout(Duration::from_secs(60))
                .build()
                .map_err(|e| e.to_string())?;
            let item = tokio::select! {
              _=receive.changed()=>return Err("检查已取消".to_string()),
              result=updater.check()=>result.map_err(|e|e.to_string())?
            };
            if item.as_ref().is_some_and(|v| {
                v.download_url.scheme() != "https" || v.signature.trim().is_empty()
            }) {
                return Err("更新包缺少 HTTPS 或签名".into());
            }
            state.lock().release = item;
        } else if let Some(item) = release {
            if let Some(data) = package.filter(|_| matches!(step, Step::Install)) {
                let handle = app.clone();
                tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
                    let core = handle.state::<crate::State>();
                    let mut runtime = crate::app::lock(&core).map_err(|e| e.to_string())?;
                    runtime.stop().map_err(|e| e.to_string())?;
                    item.install(&data).map_err(|e| e.to_string())?;
                    drop(runtime);
                    handle.restart()
                })
                .await
                .map_err(|e| e.to_string())??;
            } else {
                let mut bytes = 0;
                let report = |n: usize, total: Option<u64>| {
                    bytes += n;
                    let _ = app.emit("client-progress", json!({"bytes":bytes,"total":total}));
                };
                let data = tokio::select! {
                   biased;
                   _=receive.changed()=>return Err("下载已取消".to_string()),
                   result=item.download(report,||{})=>result.map_err(|e|e.to_string())?
                };
                if !*receive.borrow() {
                    state.lock().verified = Some(data);
                }
            }
        }
        Ok::<(), String>(())
    }
    .await;
    let mut p = state.lock();
    p.cancel = None;
    outcome?;
    Ok(summary(&p))
}
