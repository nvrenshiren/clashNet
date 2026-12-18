use serde_json::{Value, json};
use std::sync::{LazyLock, Mutex};
use sysinfo::{Networks, System};

pub fn sample() -> Value {
    static STATS: LazyLock<Mutex<System>> = LazyLock::new(|| Mutex::new(System::new()));
    let mut s = STATS.lock().unwrap_or_else(|e| e.into_inner());
    let ready = !s.cpus().is_empty();
    s.refresh_cpu_all();
    s.refresh_memory();
    let interfaces = Networks::new_with_refreshed_list();
    let mut names: Vec<_> = interfaces.keys().collect();
    names.sort();
    json!({"os":System::long_os_version(),"kernel":System::kernel_version(),"arch":std::env::consts::ARCH,
      "cpu":s.cpus().first().map(|c|c.brand()),"cores":s.cpus().len(),"usage":ready.then(||s.global_cpu_usage()),
      "used":s.used_memory(),"total":s.total_memory(),"uptime":System::uptime(),"interfaces":names})
}
#[cfg(test)]
mod tests {
    #[test]
    fn inventory_is_local() {
        let value = super::sample();
        assert!(value["interfaces"].is_array());
        assert!(value["arch"].is_string());
        assert!(value.get("hostname").is_none());
    }
}
