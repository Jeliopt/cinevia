#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("red: {0}")]
    Http(#[from] reqwest::Error),
    #[error("base de datos: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("disco: {0}")]
    Io(#[from] std::io::Error),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Msg(String),
}

impl Error {
    pub fn msg(text: impl Into<String>) -> Self {
        Error::Msg(text.into())
    }
}

// Tauri no puede serializar un enum de error sin esto: el front solo necesita
// el texto, y la cadena se pinta tal cual en el banner de error.
impl serde::Serialize for Error {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Error>;
