use thiserror::Error;

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum CoreError {
    #[error("invalid JSON: {0}")]
    InvalidJson(String),

    #[error("invalid URL: {0}")]
    InvalidUrl(String),

    #[error("invalid allowed host: {0}")]
    InvalidHost(String),

    #[error("invalid locale code: {0}")]
    InvalidLocale(String),

    #[error("invalid Template IR: {0}")]
    InvalidIr(String),

    #[error("unsafe script output: {0}")]
    UnsafeScript(String),

    #[error("internal error: {0}")]
    Internal(String),
}

impl From<serde_json::Error> for CoreError {
    fn from(err: serde_json::Error) -> Self {
        Self::InvalidJson(err.to_string())
    }
}
