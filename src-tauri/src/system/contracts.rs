//! 使用独立的命令响应测试两套适配，不调用宿主机的系统设置。
use super::{Deserialize, Error, Result, Serialize};
use std::{cell::RefCell, collections::HashMap};
#[path = "linux.rs"]
mod linux;
#[path = "macos.rs"]
mod macos;

thread_local! {
 static STATE:RefCell<HashMap<String,String>>=RefCell::default();
}
fn desktop_name() -> String {
    "gnome".into()
}
fn run(tool: &str, args: &[&str]) -> Result<String> {
    STATE.with_borrow_mut(|m|{
  let mut write=|key:String,val:&str|{m.insert(key,val.to_owned());Ok(String::new())};
  match (tool,args){
   ("/sbin/route",["-n","get","default"])=>Ok(m.get("route").cloned().unwrap_or("interface: en0".into())),
   ("/usr/sbin/networksetup",["-listnetworkserviceorder"])=>Ok("(1) Wi-Fi\n(Hardware Port: Wi-Fi, Device: en0)\n(2) Ethernet\n(Hardware Port: Ethernet, Device: en1)".into()),
   ("/usr/sbin/networksetup",["-getautoproxyurl","Wi-Fi"])=>Ok(format!("URL: {}\nEnabled: {}",m.get("autoproxyurl").map_or("https://previous.example",String::as_str),if m.get("autoproxystate").is_some_and(|s|s=="on"){"Yes"}else{"No"})),
 ("/usr/sbin/networksetup",["-getproxybypassdomains","Wi-Fi"])=>Ok(m.get("proxybypassdomains").cloned().unwrap_or_else(||"localhost".into())),
   ("/usr/sbin/networksetup",[op,"Wi-Fi"]) if op.starts_with("-get")=>{
    let kind=&op[4..];
    let host=m.get(kind).map_or("proxy.example:9000",String::as_str);
    let (server,port)=host.split_once(':').ok_or(Error::Invalid("测试地址无效"))?;
    let enabled=if m.get(&format!("{kind}state")).is_some_and(|v|v=="on"){"Yes"}else{"No"};
    Ok(format!("Enabled: {enabled}\nServer: {server}\nPort: {port}\nAuthenticated Proxy Enabled: 0"))
   }
   ("/usr/sbin/networksetup",[op,"Wi-Fi",host,port])=>write(op[4..].into(),&format!("{host}:{port}")),
   ("/usr/sbin/networksetup",[op,"Wi-Fi",value])=>write(op[4..].into(),value),
   ("gsettings",["get",schema,key])=>Ok(m.get(&format!("{schema}.{key}")).cloned().unwrap_or_default()),
   ("gsettings",["set",schema,key,val])=>write(format!("{schema}.{key}"),val),
   _=>Err(Error::System("未知命令".into()))
  }
 })
}
#[test]
fn macos_restore() -> Result<()> {
    let original = macos::Snapshot::read()?;
    assert!(!original.changed_service()?);
    STATE.with_borrow_mut(|s| s.insert("route".into(), "interface: en1".into()));
    assert!(original.changed_service()?);
    STATE.with_borrow_mut(|s| s.remove("route"));
    let local = original.with_proxy(17890, &["*.example".into()], None);
    local.apply()?;
    assert!(local.current()? == local);
    original.apply()?;
    assert!(local.current()? == original);
    let auto = original.with_proxy(17890, &[], Some("http://127.0.0.1/test.pac"));
    auto.apply()?;
    assert!(auto.current()? == auto);
    original.apply()?;
    assert!(auto.current()? == original);
    Ok(())
}
#[test]
fn gnome_restore() -> Result<()> {
    let original = linux::Snapshot::read()?;
    let local = original.with_proxy(17890, &["*.example".into()], None);
    local.apply()?;
    assert!(local.current()? == local);
    original.apply()?;
    assert!(local.current()? == original);
    let auto = original.with_proxy(17890, &[], Some("http://127.0.0.1/test.pac"));
    auto.apply()?;
    assert!(auto.current()? == auto);
    original.apply()?;
    assert!(auto.current()? == original);
    Ok(())
}
