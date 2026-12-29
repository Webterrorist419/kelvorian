pub mod ads;
pub mod analytics;
pub mod net;
pub mod server;
use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use openssl::{hash::MessageDigest, memcmp, pkcs5, rand::rand_bytes, sha::sha256};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::Path,
    sync::Mutex,
    time::{Duration, Instant},
};
pub const MAX_IMAGE: usize = 8 * 1024 * 1024;
#[derive(Debug, Clone, Copy)]
pub struct Error(pub u16, pub &'static str);
pub type Result<T> = std::result::Result<T, Error>;
pub const INVALID: Error = Error(400, "invalidInput");
pub const FAIL: Error = Error(502, "apiError");
pub const BUSY: Error = Error(429, "rateLimit");
pub const MISSING: Error = Error(404, "Не найдено.");
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let mut r = (
            StatusCode::from_u16(self.0).unwrap(),
            Json(json!({"error":self.1})),
        )
            .into_response();
        if self.0 == 429 {
            r.headers_mut().insert("retry-after", "60".parse().unwrap());
        }
        r
    }
}
impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        FAIL
    }
}
impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        FAIL
    }
}
pub fn env(key: &str, default: &str) -> String {
    std::env::var(key)
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default.into())
}
pub fn string<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
pub fn token() -> String {
    let mut b = [0; 32];
    rand_bytes(&mut b).expect("OS RNG");
    URL_SAFE_NO_PAD.encode(b)
}
pub fn id() -> String {
    let mut b = [0; 16];
    rand_bytes(&mut b).expect("OS RNG");
    hex::encode(b)
}
pub fn valid_id(s: &str) -> bool {
    s.len() == 32
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
pub fn equal(a: &str, b: &str) -> bool {
    memcmp::eq(&sha256(a.as_bytes()), &sha256(b.as_bytes()))
}
pub fn verify(password: &str, encoded: &str) -> bool {
    let v: Vec<_> = encoded.split('$').collect();
    let ["pbkdf2_sha256", n, salt, expected] = v.as_slice() else {
        return false;
    };
    let (Ok(n), Ok(salt), Ok(expected)) = (
        n.parse::<usize>(),
        STANDARD.decode(salt),
        STANDARD.decode(expected),
    ) else {
        return false;
    };
    if !(600000..=2000000).contains(&n)
        || salt.len() < 16
        || expected.len() != 32
        || password.chars().count() > 256
    {
        return false;
    }
    let mut output = [0; 32];
    pkcs5::pbkdf2_hmac(
        password.as_bytes(),
        &salt,
        n,
        MessageDigest::sha256(),
        &mut output,
    )
    .is_ok()
        && memcmp::eq(&expected, &output)
}
pub fn atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    temp.persist(path)?;
    Ok(())
}
#[derive(Default)]
pub struct Limits(Mutex<HashMap<&'static str, HashMap<[u8; 32], (Instant, u32)>>>);
impl Limits {
    pub fn allow(&self, group: &'static str, key: &str, max: u32) -> bool {
        let mut all = self.0.lock().unwrap();
        let m = all.entry(group).or_default();
        let k = sha256(key.as_bytes());
        if m.len() >= 10000 {
            m.retain(|_, (time, _)| time.elapsed() < Duration::from_secs(60));
            if m.len() >= 10000 && !m.contains_key(&k) {
                return false;
            }
        }
        let pair = m.entry(k).or_insert((Instant::now(), 0));
        if pair.0.elapsed().as_secs() >= 60 {
            *pair = (Instant::now(), 0);
        }
        if pair.1 >= max {
            return false;
        }
        pair.1 += 1;
        true
    }
}
pub async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tokio::task::spawn_blocking(f).await.map_err(|_| FAIL)?
}
