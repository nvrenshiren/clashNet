use super::*;
const KEYS: [(&str, &str); 5] = [
    ("org.gnome.system.proxy.http", "host"),
    ("org.gnome.system.proxy.http", "port"),
    ("org.gnome.system.proxy.https", "host"),
    ("org.gnome.system.proxy.https", "port"),
    ("org.gnome.system.proxy", "mode"),
];
#[derive(PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Snapshot {
    Current([String; 7]),
    Legacy([String; 5]),
}
fn fields() -> [(&'static str, &'static str); 7] {
    [
        KEYS[0],
        KEYS[1],
        KEYS[2],
        KEYS[3],
        ("org.gnome.system.proxy", "ignore-hosts"),
        ("org.gnome.system.proxy", "autoconfig-url"),
        KEYS[4],
    ]
}
impl Snapshot {
    pub fn read() -> Result<Self> {
        let desktop = desktop_name();
        if !desktop.contains("gnome") && !desktop.contains("unity") {
            return Err(Error::System(
                "仅支持 GNOME 系统代理，其他桌面请手动使用混合端口".into(),
            ));
        }
        if run(
            "gsettings",
            &["get", "org.gnome.system.proxy.http", "use-authentication"],
        )? == "true"
        {
            return Err(Error::System("请先停用已有 HTTP 代理认证".into()));
        }
        Self::Current(Default::default()).current()
    }
    pub fn current(&self) -> Result<Self> {
        let mut values = match self {
            Self::Legacy(_) => Self::Legacy(Default::default()),
            Self::Current(_) => Self::Current(Default::default()),
        };
        let (keys, items): (&[_], &mut [String]) = match &mut values {
            Self::Legacy(data) => (&KEYS, data),
            Self::Current(data) => (&fields(), data),
        };
        for ((schema, key), value) in keys.iter().zip(items) {
            *value = run("gsettings", &["get", schema, key])?
        }
        Ok(values)
    }
    pub fn with_proxy(&self, port: u16, bypass: &[String], pac: Option<&str>) -> Self {
        let Self::Current(data) = self else {
            return Self::Legacy(Default::default());
        };
        let mut next = data.clone();
        if let Some(url) = pac {
            next[5] = format!("'{url}'");
            next[6] = "'auto'".into()
        } else {
            next[0] = "'127.0.0.1'".into();
            next[1] = port.to_string();
            next[2] = next[0].clone();
            next[3] = next[1].clone();
            next[6] = "'manual'".into();
            if !bypass.is_empty() {
                next[4] = format!("['{}']", bypass.join("', '"))
            }
        }
        Self::Current(next)
    }
    pub fn apply(&self) -> Result<()> {
        let (keys, items): (&[_], &[String]) = match self {
            Self::Legacy(data) => (&KEYS, data),
            Self::Current(data) => (&fields(), data),
        };
        for ((schema, key), value) in keys.iter().zip(items) {
            run("gsettings", &["set", schema, key, value])?;
        }
        Ok(())
    }
}
