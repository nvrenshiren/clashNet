use super::*;
const TOOL: &str = "/usr/sbin/networksetup";
#[derive(PartialEq, Serialize, Deserialize)]
struct Endpoint {
    host: String,
    port: u16,
    enabled: bool,
}
#[derive(PartialEq, Serialize, Deserialize)]
pub struct Snapshot {
    service: String,
    http: Endpoint,
    https: Endpoint,
    #[serde(default)]
    bypass: Option<Vec<String>>,
    #[serde(default)]
    pac: Option<(String, bool)>,
}
fn endpoint(service: &str, what: &str) -> Result<Endpoint> {
    let info = run(TOOL, &[what, service])?;
    let get = |k: &str| {
        info.lines()
            .find_map(|s| s.strip_prefix(k))
            .map(str::trim)
            .ok_or_else(|| Error::System("无法读取网络服务的代理设置".into()))
    };
    if get("Authenticated Proxy Enabled:")? == "1" {
        return Err(Error::System("请先停用已有的代理认证".into()));
    }
    Ok(Endpoint {
        host: get("Server:")?.into(),
        port: get("Port:")?
            .parse()
            .map_err(|_| Error::System("无法读取代理端口".into()))?,
        enabled: get("Enabled:")? == "Yes",
    })
}
impl Snapshot {
    fn capture(service: &str) -> Result<Self> {
        let list = run(TOOL, &["-getproxybypassdomains", service])?;
        let bypass = if list.starts_with("There aren't") {
            vec![]
        } else {
            list.lines().map(str::to_owned).collect()
        };
        let auto = run(TOOL, &["-getautoproxyurl", service])?;
        let url = auto
            .lines()
            .find_map(|l| l.strip_prefix("URL: "))
            .filter(|s| *s != "(null)")
            .unwrap_or_default();
        Ok(Self {
            bypass: Some(bypass),
            pac: Some((url.to_owned(), auto.contains("Enabled: Yes"))),
            http: endpoint(service, "-getwebproxy")?,
            https: endpoint(service, "-getsecurewebproxy")?,
            service: service.into(),
        })
    }
    pub fn read() -> Result<Self> {
        let service = Self::primary()?;
        if run(TOOL, &["-getautoproxyurl", &service])?.contains("Enabled: Yes") {
            return Err(Error::System("请先停用自动代理脚本".into()));
        }
        Self::capture(&service)
    }
    pub fn changed_service(&self) -> Result<bool> {
        Ok(Self::primary()? != self.service)
    }
    fn primary() -> Result<String> {
        let route = run("/sbin/route", &["-n", "get", "default"])?;
        let iface = route
            .lines()
            .find_map(|s| s.trim().strip_prefix("interface:"))
            .map(str::trim)
            .ok_or_else(|| Error::System("找不到默认网络接口".into()))?;
        let services = run(TOOL, &["-listnetworkserviceorder"])?;
        let mut last = "";
        for line in services.lines() {
            if line.ends_with(&format!("Device: {iface})")) {
                let service = last
                    .split_once(") ")
                    .map(|(_, s)| s)
                    .ok_or_else(|| Error::System("无法识别网络服务".into()))?;
                return Ok(service.into());
            }
            last = line;
        }
        Err(Error::System("找不到默认网络服务".into()))
    }
    pub fn current(&self) -> Result<Self> {
        let mut current = Self::capture(&self.service)?;
        if self.bypass.is_none() {
            current.bypass = None
        }
        if self.pac.is_none() {
            current.pac = None
        }
        Ok(current)
    }
    pub fn with_proxy(&self, port: u16, bypass: &[String], pac: Option<&str>) -> Self {
        let local = || Endpoint {
            host: "127.0.0.1".into(),
            port,
            enabled: pac.is_none(),
        };
        Self {
            service: self.service.clone(),
            bypass: if bypass.is_empty() || pac.is_some() {
                self.bypass.clone()
            } else {
                Some(bypass.to_vec())
            },
            pac: pac.map(|u| (u.into(), true)).or_else(|| self.pac.clone()),
            http: local(),
            https: local(),
        }
    }
    pub fn apply(&self) -> Result<()> {
        if let Some(list) = &self.bypass {
            let mut args = vec!["-setproxybypassdomains", &self.service];
            if list.is_empty() {
                args.push("Empty")
            } else {
                args.extend(list.iter().map(String::as_str))
            }
            run(TOOL, &args)?;
        }
        if let Some((url, enabled)) = &self.pac {
            if !url.is_empty() {
                run(TOOL, &["-setautoproxyurl", &self.service, url])?;
            }
            run(
                TOOL,
                &[
                    "-setautoproxystate",
                    &self.service,
                    if *enabled { "on" } else { "off" },
                ],
            )?;
        }
        for (kind, ep) in [("webproxy", &self.http), ("securewebproxy", &self.https)] {
            if !ep.host.is_empty() {
                run(
                    TOOL,
                    &[
                        &format!("-set{kind}"),
                        &self.service,
                        &ep.host,
                        &ep.port.to_string(),
                    ],
                )?;
            }
            run(
                TOOL,
                &[
                    &format!("-set{kind}state"),
                    &self.service,
                    if ep.enabled { "on" } else { "off" },
                ],
            )?;
        }
        Ok(())
    }
}
