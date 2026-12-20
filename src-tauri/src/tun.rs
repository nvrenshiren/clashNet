//! 按需申请 Windows TUN 权限。每次授权只运行一个内置内核，管道关闭即退出。
use crate::{
    core::{self, job::Job},
    error::{Error, Result},
};
use std::{
    ffi::{OsStr, OsString},
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    ptr, thread,
    time::{Duration, Instant},
};
use uuid::Uuid;
use windows_sys::Win32::{
    Foundation::*,
    Security::{Authorization::*, SECURITY_ATTRIBUTES},
    Storage::FileSystem::*,
    System::{Com::*, Pipes::*, Threading::*},
    UI::Shell::*,
};

pub const WORKER: &str = "--tun-worker";
const MAX_CONFIG: usize = 32 << 20;
const CACHES: [&str; 4] = ["cache.db", "geoip.metadb", "GeoSite.dat", "Country.mmdb"];
const MAX_CACHE: usize = 64 << 20;

pub fn is_admin() -> bool {
    // SAFETY: 仅查询调用者当前有效的管理员组成员身份，无指针参数。
    unsafe { IsUserAnAdmin() != 0 }
}

fn wide(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain([0]).collect()
}

fn pipe_name(id: Uuid) -> String {
    format!(r"\\.\pipe\flux-tun-{id}")
}

fn server(id: Uuid) -> Result<File> {
    let name = wide(OsStr::new(&pipe_name(id)));
    // SAFETY: 名称为有效 UTF-16，使用默认安全属性，单实例、仅本机、只向辅助进程写入。
    let h = unsafe {
        CreateNamedPipeW(
            name.as_ptr(),
            PIPE_ACCESS_OUTBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_NOWAIT | PIPE_REJECT_REMOTE_CLIENTS,
            1,
            65536,
            0,
            0,
            ptr::null(),
        )
    };
    if h == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error().into());
    }
    // SAFETY: 独占接管上面新建的有效管道句柄。
    Ok(unsafe { File::from_raw_handle(h) })
}

fn elevate(id: Uuid) -> Result<OwnedHandle> {
    let path = wide(std::env::current_exe()?.as_os_str());
    let args = wide(OsStr::new(&format!("{WORKER} {id}")));
    let dir = wide(crate::uwp::system_dir()?.as_os_str());
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        lpVerb: windows_sys::w!("runas"),
        lpFile: path.as_ptr(),
        lpParameters: args.as_ptr(),
        lpDirectory: dir.as_ptr(),
        ..Default::default()
    };
    // SAFETY: 专用调用线程初始化 COM，无保留参数；成功的初始化在当前线程配对释放。
    let hr = unsafe {
        CoInitializeEx(
            ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        )
    };
    if hr < 0 {
        return Err(Error::Invalid("Windows 授权组件初始化失败"));
    }
    // SAFETY: 只启动当前程序，参数仅含固定操作与随机 UUID，所有缓冲在调用期间有效。
    let ok = unsafe { ShellExecuteExW(&mut info) };
    let err = io::Error::last_os_error();
    // SAFETY: 与本线程上成功的 CoInitializeEx 对应。
    unsafe { CoUninitialize() };
    if ok == 0 || info.hProcess.is_null() {
        return Err(Error::Invalid(
            if err.raw_os_error() == Some(ERROR_CANCELLED as i32) {
                "已取消 Windows 授权，原代理连接保持不变"
            } else {
                "Windows 未允许启动 TUN 内核，请检查管理员授权策略"
            },
        ));
    }
    // SAFETY: SEE_MASK_NOCLOSEPROCESS 返回归调用方所有的进程句柄。
    Ok(unsafe { OwnedHandle::from_raw_handle(info.hProcess) })
}

pub struct Session {
    process: OwnedHandle,
    pipe: Option<File>,
}

impl Session {
    pub fn request() -> Result<Self> {
        let id = Uuid::new_v4();
        let pipe = server(id)?;
        let process = thread::spawn(move || elevate(id))
            .join()
            .map_err(|_| Error::Invalid("Windows 授权线程异常"))??;
        Self::connect(pipe, process)
    }

    fn connect(pipe: File, process: OwnedHandle) -> Result<Self> {
        let raw = pipe.as_raw_handle();
        let session = Self {
            process,
            pipe: Some(pipe),
        };
        let start = Instant::now();
        loop {
            // SAFETY: raw 是尚未关闭的同步非阻塞管道，无需 OVERLAPPED。
            let ok = unsafe { ConnectNamedPipe(raw, ptr::null_mut()) };
            if ok == 0 {
                match io::Error::last_os_error().raw_os_error().map(|v| v as u32) {
                    Some(ERROR_PIPE_CONNECTED) => break,
                    Some(ERROR_PIPE_LISTENING) => (),
                    _ => return Err(Error::Invalid("无法连接 TUN 辅助进程")),
                }
            }
            if session.exited(0)? || start.elapsed() > Duration::from_secs(30) {
                return Err(Error::Invalid(
                    "TUN 辅助进程未就绪，请检查 Windows 授权和安全软件",
                ));
            }
            thread::sleep(Duration::from_millis(30));
        }
        let mut pid = 0;
        // SAFETY: 两个句柄均由 session 持有，pid 是可写的本地变量。
        if unsafe {
            GetNamedPipeClientProcessId(raw, &mut pid) == 0
                || pid == 0
                || pid != GetProcessId(session.process.as_raw_handle())
        } {
            return Err(Error::Invalid("TUN 辅助进程身份验证失败"));
        }
        // SAFETY: 连接已核对，切换同步字节管道为阻塞写以发送完整配置。
        if unsafe { SetNamedPipeHandleState(raw, &PIPE_WAIT, ptr::null(), ptr::null()) } == 0 {
            return Err(io::Error::last_os_error().into());
        }
        Ok(session)
    }

    pub fn start(&mut self, dir: &Path, yaml: &str) -> Result<()> {
        let pipe = self.pipe.as_mut().ok_or(Error::Invalid("TUN 会话已关闭"))?;
        send(pipe, yaml.as_bytes(), MAX_CONFIG)?;
        for name in CACHES {
            let data = File::open(dir.join(name)).ok().and_then(|file| {
                let mut bytes = Vec::new();
                file.take(MAX_CACHE as u64 + 1)
                    .read_to_end(&mut bytes)
                    .ok()?;
                (bytes.len() <= MAX_CACHE).then_some(bytes)
            });
            send(pipe, data.as_deref().unwrap_or_default(), MAX_CACHE)?;
        }
        Ok(())
    }

    pub fn exited(&self, millis: u32) -> Result<bool> {
        // SAFETY: 只等待当前持有的进程句柄，不使用外部 PID 终止进程。
        match unsafe { WaitForSingleObject(self.process.as_raw_handle(), millis) } {
            WAIT_OBJECT_0 => Ok(true),
            WAIT_TIMEOUT => Ok(false),
            _ => Err(io::Error::last_os_error().into()),
        }
    }

    pub fn stop(&mut self) -> Result<()> {
        self.pipe = None;
        if !self.exited(8000)? {
            return Err(Error::Invalid("TUN 内核仍在退出，请稍后重试"));
        }
        Ok(())
    }
}

fn send(w: &mut impl Write, bytes: &[u8], limit: usize) -> Result<()> {
    if bytes.len() > limit {
        return Err(Error::Invalid("TUN 配置超过大小限制"));
    }
    w.write_all(&(bytes.len() as u32).to_le_bytes())?;
    w.write_all(bytes)?;
    Ok(())
}

fn receive(mut r: impl Read, limit: usize) -> Result<Vec<u8>> {
    let mut len = [0; 4];
    r.read_exact(&mut len)?;
    let n = u32::from_le_bytes(len) as usize;
    if n > limit {
        return Err(Error::Invalid("TUN 数据超过大小限制"));
    }
    let mut buf = vec![0; n];
    r.read_exact(&mut buf)?;
    Ok(buf)
}

fn client(id: Uuid) -> Result<File> {
    // 不允许普通权限管道服务端模拟当前令牌。
    let pipe = OpenOptions::new()
        .read(true)
        .security_qos_flags(SECURITY_ANONYMOUS | SECURITY_SQOS_PRESENT)
        .open(pipe_name(id))?;
    let mut pid = 0;
    // SAFETY: pipe 是有效的本地客户端句柄，pid 由系统写入。
    if unsafe { GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut pid) } == 0 {
        return Err(io::Error::last_os_error().into());
    }
    // SAFETY: 仅申请查询管道服务端映像路径所需权限。
    let raw = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if raw.is_null() {
        return Err(io::Error::last_os_error().into());
    }
    // SAFETY: 接管刚打开的有效进程句柄。
    let process = unsafe { OwnedHandle::from_raw_handle(raw) };
    let mut path = vec![0u16; 32768];
    let mut len = path.len() as u32;
    // SAFETY: 缓冲容量以 UTF-16 字符计数，进程句柄在调用期间有效。
    if unsafe {
        QueryFullProcessImageNameW(process.as_raw_handle(), 0, path.as_mut_ptr(), &mut len)
    } == 0
        || PathBuf::from(OsString::from_wide(&path[..len as usize])).canonicalize()?
            != std::env::current_exe()?.canonicalize()?
    {
        return Err(Error::Invalid("TUN 请求来源不符"));
    }
    Ok(pipe)
}

// 仅系统和管理员可访问。避免以管理员身份执行用户缓存目录中的程序或加载同目录 DLL。
struct Workspace(PathBuf);
impl Drop for Workspace {
    fn drop(&mut self) {
        // 仅清理由本次 CreateDirectoryW 成功新建、限定管理员访问的随机子目录。
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn workspace() -> Result<Workspace> {
    let mut base = [0u16; MAX_PATH as usize];
    // SAFETY: 使用系统已知目录，输出缓冲至少为 MAX_PATH。
    if unsafe {
        SHGetFolderPathW(
            ptr::null_mut(),
            CSIDL_PROGRAM_FILES as i32,
            ptr::null_mut(),
            0,
            base.as_mut_ptr(),
        )
    } != 0
    {
        return Err(Error::Invalid("无法定位 Windows 程序目录"));
    }
    let len = base
        .iter()
        .position(|c| *c == 0)
        .ok_or(Error::Invalid("程序目录无效"))?;
    let dir = PathBuf::from(OsString::from_wide(&base[..len]))
        .join(format!("FluxTun-{}", Uuid::new_v4()));
    let path = wide(dir.as_os_str());
    let mut security = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        ..Default::default()
    };
    // SAFETY: 使用固定 DACL，成功后由 LocalFree 释放系统分配的安全描述符。
    if unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            windows_sys::w!("D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)"),
            SDDL_REVISION_1,
            &mut security.lpSecurityDescriptor,
            ptr::null_mut(),
        )
    } == 0
    {
        return Err(io::Error::last_os_error().into());
    }
    // SAFETY: 路径与安全属性均有效，CreateDirectoryW 不会复用已存在的目录。
    let ok = unsafe { CreateDirectoryW(path.as_ptr(), &security) };
    let error = io::Error::last_os_error();
    // SAFETY: 描述符已使用完毕且只在此处释放。
    unsafe { LocalFree(security.lpSecurityDescriptor) };
    if ok == 0 {
        return Err(error.into());
    }
    Ok(Workspace(dir))
}

pub fn worker() -> Result<()> {
    let mut args = std::env::args_os().skip(2);
    let id = args
        .next()
        .and_then(|a| a.to_str().and_then(|v| Uuid::parse_str(v).ok()))
        .ok_or(Error::Invalid("无效的 TUN 会话"))?;
    if args.next().is_some() || !is_admin() {
        return Err(Error::Invalid("TUN 辅助进程未获授权"));
    }
    let dir = workspace()?;
    serve(id, &dir.0)
}

fn serve(id: Uuid, dir: &Path) -> Result<()> {
    let exe = core::install(dir, None)?;
    let mut pipe = client(id)?;
    let config = receive(&mut pipe, MAX_CONFIG)?;
    let path = dir.join("runtime.yaml");
    fs::write(&path, config)?;
    for name in CACHES {
        let data = receive(&mut pipe, MAX_CACHE)?;
        if !data.is_empty() {
            fs::write(dir.join(name), data)?;
        }
    }
    let mut child = Command::new(exe)
        .current_dir(dir)
        .arg("-d")
        .arg(dir)
        .arg("-f")
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()?;
    let _job = Job::attach(&child).inspect_err(|_| {
        let _ = child.kill();
        let _ = child.wait();
    })?;
    while child.try_wait()?.is_none() {
        // SAFETY: 同步管道只作存活检查，发送端关闭（包括客户端崩溃）即终止子进程。
        if unsafe {
            PeekNamedPipe(
                pipe.as_raw_handle(),
                ptr::null_mut(),
                0,
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null_mut(),
            )
        } == 0
        {
            child.kill()?;
            child.wait()?;
            break;
        }
        thread::sleep(Duration::from_millis(100));
    }
    Ok(())
}

// 仅供 Windows 本机手动验收。无 WebView、用户配置、系统代理、默认路由或 DNS 劫持。
#[cfg(debug_assertions)]
pub fn smoke_test() -> Result<()> {
    use crate::app::{self, Action, App, State};
    if is_admin() {
        return Err(Error::Invalid("请用普通权限测试"));
    }
    let dir = tempfile::tempdir()?;
    let mut app = App::open(dir.path().to_path_buf())?;
    app.cfg.port = core::free_port()?;
    let device = format!("FluxQA{}", &Uuid::new_v4().simple().to_string()[..6]);
    app.cfg.network.ipv6 = Some(false);
    app.cfg.network.dns = "enable: true\nenhanced-mode: fake-ip\nfake-ip-range: 192.0.2.1/24\nnameserver: [127.0.0.1]".into();
    app.cfg.network.tun = format!(
        "device: {device}\nauto-route: false\nauto-detect-interface: false\nstrict-route: false\ndns-mode: disabled\ndns-hijack: []"
    );
    let state = State::new(std::sync::Mutex::new(app));
    let call = |action| app::handle(state.clone(), action);
    let started = call(Action::Start)?;
    println!("ordinary client started, test device {device}, requesting UAC");
    let enabled = call(Action::Tun { on: true }).inspect_err(|_| {
        if let Ok(lines) = call(Action::Logs) {
            for line in lines
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str())
            {
                if line.contains("TUN") || line.contains("level=error") {
                    eprintln!("{line}");
                }
            }
        }
    })?;
    let live = app::lock(&state)?.core.api()?.get("configs")?;
    if enabled["tun"] != true
        || live["tun"]["device"] != device
        || live["tun"]["auto-route"] != false
        || live["tun"]["dns-hijack"]
            .as_array()
            .is_some_and(|a| !a.is_empty())
        || enabled["system"] != false
        || is_admin()
    {
        return Err(Error::Invalid("临时网卡状态与测试条件不符"));
    }
    println!("TUN enabled on {device}, normal UI token, no auto-route or DNS hijack");
    thread::sleep(Duration::from_secs(8));
    let off = call(Action::Tun { on: false })?;
    if off["tun"] != false || off["running"] != true || off["port"] != started["port"] {
        return Err(Error::Invalid("未恢复普通内核"));
    }
    call(Action::Stop)?;
    println!("TUN disabled, ordinary core restored on the same port and stopped");
    Ok(())
}

#[cfg(test)]
pub(crate) fn test_session(fail: bool) -> Result<Session> {
    let id = Uuid::new_v4();
    let pipe = server(id)?;
    let child = Command::new(std::env::current_exe()?)
        .args(["--exact", "tun::tests::isolated_worker"])
        .env("FLUX_TEST_PIPE", id.to_string())
        .env("FLUX_TEST_ABORT", if fail { "1" } else { "0" })
        .spawn()?;
    Session::connect(pipe, child.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isolated_worker() -> Result<()> {
        let Ok(id) = std::env::var("FLUX_TEST_PIPE") else {
            return Ok(());
        };
        let id = Uuid::parse_str(&id).map_err(|_| Error::Invalid("测试会话无效"))?;
        if std::env::var("FLUX_TEST_ABORT").as_deref() == Ok("1") {
            let mut pipe = client(id)?;
            return match receive(&mut pipe, MAX_CONFIG) {
                // 过期请求会在发送配置前关闭管道。
                Err(Error::Io(e)) if e.kind() == io::ErrorKind::UnexpectedEof => Ok(()),
                other => other.map(|_| ()),
            };
        }
        let dir = tempfile::tempdir()?;
        serve(id, dir.path())
    }

    #[test]
    fn rejects_bad_frames() {
        assert!(receive(&u32::MAX.to_le_bytes()[..], MAX_CONFIG).is_err());
        assert!(receive(&[8u8, 0, 0, 0, 1][..], MAX_CONFIG).is_err());
        assert!(send(&mut Vec::new(), b"abcd", 3).is_err());
    }

    #[test]
    fn helper_lifetime_and_reload() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut core = core::Core::new(dir.path())?;
        let cfg = crate::config::Settings {
            port: core::free_port()?,
            ..Default::default()
        };
        let session = test_session(false)?;
        // 同一协议和真实内核，但在普通权限进程里关闭 TUN，不接管测试机网络。
        core.start_helper(&cfg, session)?;
        assert!(core.running());
        assert!(core.credentials().is_err());
        assert!(!dir.path().join("runtime.yaml").exists());
        let yaml = core
            .live_yaml()?
            .replace("本地出口", "测试出口")
            .replace("- DIRECT", "- DIRECT\n  - REJECT");
        core.reload(&yaml)?;
        let api = core.api()?;
        let mut choices = api.get("proxies")?;
        assert_eq!(choices["proxies"]["测试出口"]["now"], "DIRECT");
        choices["proxies"]["测试出口"]["now"] = serde_json::json!("REJECT");
        api.restore_choices(&choices)?;
        assert_eq!(api.get("proxies")?["proxies"]["测试出口"]["now"], "REJECT");
        core.stop()?;
        assert!(!core.running());
        core.start(&cfg)?;
        assert!(core.credentials().is_ok());
        core.stop()
    }
}
