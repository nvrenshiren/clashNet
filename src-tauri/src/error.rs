#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("文件或进程错误 · {0}")]
    Io(#[from] std::io::Error),
    #[error("本地数据格式有误 · {0}")]
    Json(#[from] serde_json::Error),
    #[error("网络请求失败 · {0}")]
    Http(#[from] reqwest::Error),
    #[error("YAML 格式有误，请检查缩进和字段")]
    Yaml(#[from] serde_yaml_ng::Error),
    #[error("内核配置检查失败 · {0}")]
    Config(String),
    #[error("无法应用系统代理 · {0}")]
    System(String),
    #[error("{0}")]
    Invalid(&'static str),
}
pub type Result<T> = std::result::Result<T, Error>;
