use crate::*;
use analytics::Analytics;
use axum::{
    body::{to_bytes, Body, Bytes},
    extract::{ConnectInfo, Request, State},
    http::{request::Parts, HeaderMap},
    response::{Html, Redirect},
    Router,
};
use futures_util::StreamExt;
use regex::Regex;
use std::{
    net::{IpAddr, SocketAddr},
    path::PathBuf,
    sync::{Arc, LazyLock},
};
use tokio::{sync::Semaphore, time::timeout};

const FORBIDDEN: Error = Error(403, "Недопустимый источник запроса.");
const CSP:&str="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self' https://api.ipify.org https://api6.ipify.org https://api64.ipify.org; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'";
struct Session {
    csrf: String,
    created: Instant,
    used: Instant,
}
pub struct App {
    analytics: Mutex<Analytics>,
    ads: ads::Store,
    network: net::Network,
    sessions: Mutex<HashMap<[u8; 32], Session>>,
    limits: Limits,
    rate: u32,
    origin: String,
    bot_key: String,
    username: String,
    password: String,
    cookie: &'static str,
    secure: bool,
    proxies: Vec<ipnet::IpNet>,
    upload: Semaphore,
}
fn header<'a>(h: &'a HeaderMap, key: &str) -> &'a str {
    h.get(key).and_then(|v| v.to_str().ok()).unwrap_or_default()
}
fn arg(p: &Parts, key: &str, default: &str) -> String {
    url::form_urlencoded::parse(p.uri.query().unwrap_or("").as_bytes())
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
        .unwrap_or_else(|| default.into())
}
fn client(peer: IpAddr, xff: &str, trusted: &[ipnet::IpNet]) -> IpAddr {
    let mut ip = peer.to_canonical();
    let parts: Vec<_> = xff.split(',').collect();
    if parts.len() > 16 || parts.iter().any(|s| s.trim().parse::<IpAddr>().is_err()) {
        return ip;
    }
    for s in parts.into_iter().rev() {
        if !trusted.iter().any(|net| net.contains(&ip)) {
            break;
        }
        let Ok(addr) = s.trim().parse::<IpAddr>() else {
            return peer.to_canonical();
        };
        ip = addr.to_canonical();
    }
    ip
}
async fn bytes(body: Body, max: usize) -> Result<Bytes> {
    timeout(Duration::from_secs(15), to_bytes(body, max))
        .await
        .map_err(|_| Error(408, "timeout"))?
        .map_err(|_| Error(413, "Превышен допустимый размер запроса."))
}
async fn object(body: Body, max: usize) -> Result<Value> {
    let v: Value = serde_json::from_slice(&bytes(body, max).await?).map_err(|_| INVALID)?;
    if !v.is_object() {
        return Err(INVALID);
    }
    Ok(v)
}
impl App {
    pub fn init() -> Result<Self> {
        let dir = PathBuf::from(env("KELVORIAN_DATA_DIR", ".local-data"));
        let secure = env("ADMIN_COOKIE_SECURE", "1") != "0";
        Ok(Self {
            analytics: Mutex::new(Analytics::new(&dir)?),
            ads: ads::Store::new(dir),
            network: net::Network::new(),
            sessions: Mutex::default(),
            limits: Limits::default(),
            rate: env("API_RATE_LIMIT", "30").parse().unwrap_or(30),
            origin: env("PUBLIC_ORIGIN", "https://kelvorian.com")
                .trim_end_matches('/')
                .into(),
            bot_key: env("TELEGRAM_INTERNAL_KEY", ""),
            username: env("ADMIN_USERNAME", "admin"),
            password: env("ADMIN_PASSWORD_HASH", ""),
            cookie: if secure {
                "__Host-kelvorian_admin"
            } else {
                "kelvorian_admin_dev"
            },
            secure,
            proxies: env("TRUSTED_PROXIES", "")
                .split(',')
                .filter(|v| !v.trim().is_empty())
                .map(|v| v.trim().parse().expect("TRUSTED_PROXIES"))
                .collect(),
            upload: Semaphore::new(1),
        })
    }
    pub fn router(self) -> Router {
        Router::new()
            .fallback(handle)
            .layer(tower::limit::ConcurrencyLimitLayer::new(64))
            .with_state(Arc::new(self))
    }
    fn cookie_value<'a>(&self, h: &'a HeaderMap) -> &'a str {
        header(h, "cookie")
            .split(';')
            .filter_map(|s| s.trim().split_once('='))
            .find(|(k, _)| *k == self.cookie)
            .map(|(_, v)| v)
            .unwrap_or("")
    }
    fn with_cookie(&self, v: Value, t: &str) -> Response {
        let mut r = Json(v).into_response();
        r.headers_mut().insert(
            "set-cookie",
            format!(
                "{}={t}; Path=/; Max-Age={}; HttpOnly; SameSite=Strict{}",
                self.cookie,
                if t.is_empty() { 0 } else { 28800 },
                if self.secure { "; Secure" } else { "" }
            )
            .parse()
            .unwrap(),
        );
        r
    }
    fn check_origin(&self, h: &HeaderMap) -> Result<()> {
        if h.contains_key("origin") && header(h, "origin").trim_end_matches('/') != self.origin {
            return Err(FORBIDDEN);
        }
        Ok(())
    }
    fn require(&self, h: &HeaderMap, write: bool, logout: bool) -> Result<String> {
        let key = sha256(self.cookie_value(h).as_bytes());
        let mut sessions = self.sessions.lock().unwrap();
        sessions.retain(|_, s| {
            s.created.elapsed().as_secs() < 28800 && s.used.elapsed().as_secs() < 1800
        });
        let s = sessions
            .get_mut(&key)
            .ok_or(Error(401, "Войдите в кабинет администратора."))?;
        if write {
            self.check_origin(h)?;
            if !equal(&s.csrf, header(h, "x-csrf-token")) {
                return Err(Error(
                    403,
                    "Сессия устарела. Обновите страницу и повторите действие.",
                ));
            }
        }
        s.used = Instant::now();
        let csrf = s.csrf.clone();
        if logout {
            sessions.remove(&key);
        }
        Ok(csrf)
    }
    async fn login(self: Arc<Self>, body: Body, ip: &str) -> Result<Response> {
        let data = object(body, 4096).await?;
        if data.as_object().unwrap().len() != 2
            || !(1..=64).contains(&string(&data, "username").chars().count())
            || !(1..=256).contains(&string(&data, "password").chars().count())
        {
            return Err(Error(400, "Проверьте логин и пароль."));
        }
        if self.password.is_empty() {
            return Err(Error(
                503,
                "Кабинет не настроен. Задайте пароль администратора в установщике.",
            ));
        }
        if !self.limits.allow("login", ip, 5) || !self.limits.allow("login_all", "all", 30) {
            return Err(BUSY);
        }
        let a = self.clone();
        if !blocking(move || {
            Ok(verify(string(&data, "password"), &a.password)
                && equal(string(&data, "username"), &a.username))
        })
        .await?
        {
            return Err(Error(401, "Неверный логин или пароль."));
        }
        let t = token();
        let csrf = token();
        let mut sessions = self.sessions.lock().unwrap();
        if sessions.len() >= 20 {
            let k = *sessions.iter().min_by_key(|(_, s)| s.created).unwrap().0;
            sessions.remove(&k);
        }
        sessions.insert(
            sha256(t.as_bytes()),
            Session {
                csrf: csrf.clone(),
                created: Instant::now(),
                used: Instant::now(),
            },
        );
        Ok(self.with_cookie(json!({"username":self.username,"csrf":csrf}), &t))
    }
    async fn db(
        self: Arc<Self>,
        f: impl FnOnce(&mut Analytics) -> Result<Value> + Send + 'static,
    ) -> Result<Response> {
        let v = blocking(move || f(&mut *self.analytics.lock().map_err(|_| FAIL)?)).await?;
        Ok(if v.is_null() {
            StatusCode::NO_CONTENT.into_response()
        } else {
            Json(v).into_response()
        })
    }
    async fn route(self: Arc<Self>, peer: IpAddr, p: Parts, body: Body) -> Result<Response> {
        let h = &p.headers;
        let path = p.uri.path();
        let method = p.method.as_str();
        let ip = client(peer, header(h, "x-forwarded-for"), &self.proxies);
        let address = ip.to_string();
        if let Some(action) = path.strip_prefix("/api/speedtest/") {
            return speed(&self.limits, &address, action, &p, body).await;
        }
        if let Some(action) = path.strip_prefix("/api/analytics/") {
            if method != "POST" || !matches!(action, "challenge" | "confirm" | "event") {
                return Err(MISSING);
            }
            if header(h, "origin") != self.origin || !same_site(h) {
                return Err(FORBIDDEN);
            }
            let data = object(body, if action == "challenge" { 4096 } else { 512 }).await?;
            if !self.cookie_value(h).is_empty() {
                return Ok(if action == "challenge" {
                    StatusCode::NO_CONTENT.into_response()
                } else {
                    Json(json!({"accepted":false})).into_response()
                });
            }
            let ua = header(h, "user-agent").to_owned();
            let action = action.to_owned();
            let origin = self.origin.clone();
            return self
                .db(move |db| db.track(&action, &data, &address, &ua, &origin))
                .await;
        }
        if let Some(action) = path.strip_prefix("/api/internal/telegram/") {
            if !peer.to_canonical().is_loopback()
                || self.bot_key.is_empty()
                || !equal(header(h, "x-kelvorian-bot-key"), &self.bot_key)
            {
                return Err(MISSING);
            }
            return self.manage(action, &p, body, true).await;
        }
        if path.starts_with("/api/") && !self.limits.allow("api", &address, self.rate) {
            return Err(BUSY);
        }
        if let Some(action) = path.strip_prefix("/api/admin/") {
            if action == "login" && method == "POST" {
                self.check_origin(h)?;
                return self.login(body, &address).await;
            }
            let csrf = self.require(h, method != "GET", method == "POST" && action == "logout")?;
            match (method, action) {
                ("GET", "session") => {
                    return Ok(Json(json!({"username":self.username,"csrf":csrf})).into_response())
                }
                ("POST", "logout") => return Ok(self.with_cookie(json!({"ok":true}), "")),
                _ => return self.manage(action, &p, body, false).await,
            }
        }
        if !matches!(method, "GET" | "HEAD") {
            return Err(MISSING);
        }
        match path {
            "/api/health" => Ok(Json(json!({"status":"ok"})).into_response()),
            "/api/ip" => {
                Ok(Json(json!({"ip":address,"version":if ip.is_ipv4(){4}else{6}})).into_response())
            }
            "/api/dns" | "/api/mx" | "/api/ssl" => Ok(Json(
                self.network
                    .query(
                        &path[5..],
                        &arg(&p, "domain", ""),
                        &arg(&p, "type", "A").to_ascii_uppercase(),
                        &self.limits,
                        &address,
                    )
                    .await?,
            )
            .into_response()),
            _ if path.starts_with("/api/") => Err(MISSING),
            _ => blocking(move || self.page(&p)).await,
        }
    }
    async fn manage(
        self: Arc<Self>,
        action: &str,
        p: &Parts,
        body: Body,
        bot: bool,
    ) -> Result<Response> {
        match (p.method.as_str(), action) {
            ("GET", "ads") => Ok(Json(blocking(move || self.ads.read()).await?).into_response()),
            ("PUT", "ads") => {
                let v = object(body, 512000).await?;
                Ok(Json(blocking(move || self.ads.save(v)).await?).into_response())
            }
            ("POST", "upload") => {
                if !matches!(
                    header(&p.headers, "content-type").split(';').next(),
                    Some("image/png" | "image/jpeg" | "image/webp")
                ) {
                    return Err(Error(400, "Выберите изображение PNG, JPEG или WebP."));
                }
                let _permit = self.upload.try_acquire().map_err(|_| BUSY)?;
                let data = bytes(body, MAX_IMAGE).await?;
                let a = self.clone();
                Ok(Json(blocking(move || a.ads.upload(&data)).await?).into_response())
            }
            ("GET", "analytics") => {
                let days = arg(p, "days", "1").parse().map_err(|_| INVALID)?;
                self.db(move |db| db.summary(days)).await
            }
            ("GET", "notifications/settings") if bot => self.db(|db| db.settings(None)).await,
            ("PUT", "notifications/settings") if bot => {
                let v = object(body, 512).await?;
                let on = v["enabled"].as_bool().ok_or(INVALID)?;
                self.db(move |db| db.settings(Some(on))).await
            }
            ("GET", "notifications") if bot => self.db(|db| db.notifications()).await,
            ("POST", s) if bot => {
                let id = s
                    .strip_prefix("notifications/")
                    .and_then(|s| s.strip_suffix("/ack"))
                    .ok_or(MISSING)?
                    .to_owned();
                self.db(move |db| db.ack(&id)).await
            }
            _ => Err(MISSING),
        }
    }

    fn page(&self, p: &Parts) -> Result<Response> {
        let path = p.uri.path();
        if let Some(name) = path.strip_prefix("/media/ads/") {
            return file(&self.ads.image_path(name)?, "image/webp");
        }
        if let Some(ad) = path.strip_prefix("/_ads/") {
            let (lang, pos) = ad.trim_end_matches('/').split_once('/').ok_or(MISSING)?;
            return Ok(Html(self.ads.render(lang, pos)).into_response());
        }
        if !path.starts_with('/')
            || path.contains("//")
            || path.contains("..")
            || path.contains(['\\', ':', '%'])
            || path.split('/').any(|v| v.starts_with('.'))
        {
            return Err(MISSING);
        }
        match path {
            "/admin/login/" => {
                return file(
                    Path::new("dist/admin/login/index.html"),
                    "text/html; charset=utf-8",
                )
            }
            "/admin/" if self.require(&p.headers, false, false).is_ok() => {
                return file(
                    Path::new("dist/admin/index.html"),
                    "text/html; charset=utf-8",
                )
            }
            "/admin/" => return Ok(Redirect::to("/admin/login/").into_response()),
            _ if path == "/admin" || path.starts_with("/admin/") => {
                return Ok(Redirect::to(if path.starts_with("/admin/login") {
                    "/admin/login/"
                } else {
                    "/admin/"
                })
                .into_response())
            }
            _ => {}
        }
        let mut target = path
            .strip_suffix("/index.html")
            .map_or(path, |s| &path[..=s.len()]);
        if target == "/en/" {
            target = "/";
        }
        let mut f = Path::new("dist").join(&target[1..]);
        let slash = if f.is_dir() && !target.ends_with('/') {
            "/"
        } else {
            ""
        };
        if path != target || !slash.is_empty() {
            let loc = format!(
                "{target}{slash}{}",
                p.uri.query().map(|q| format!("?{q}")).unwrap_or_default()
            );
            return Ok((StatusCode::MOVED_PERMANENTLY, [("location", loc)]).into_response());
        }
        if f.is_dir() {
            f.push("index.html")
        }
        if !f.is_file() {
            let lang = path.split('/').nth(1).unwrap_or_default();
            let localized = Path::new("dist").join(lang).join("404/index.html");
            let mut r = file(
                if localized.is_file() {
                    &localized
                } else {
                    Path::new("dist/en/404/index.html")
                },
                "text/html; charset=utf-8",
            )?;
            *r.status_mut() = StatusCode::NOT_FOUND;
            return Ok(r);
        }
        if f.extension().is_some_and(|ext| ext == "html") {
            static SSI: LazyLock<Regex> = LazyLock::new(|| {
                Regex::new(r#"<!--# include virtual="/_ads/([a-z]{2})/([a-z]+)/" -->"#).unwrap()
            });
            let html = std::fs::read_to_string(f)?;
            return Ok(Html(
                SSI.replace_all(&html, |m: &regex::Captures| self.ads.render(&m[1], &m[2]))
                    .into_owned(),
            )
            .into_response());
        }
        file(
            &f,
            mime_guess::from_path(&f).first_or_octet_stream().as_ref(),
        )
    }
}
fn file(path: &Path, kind: &str) -> Result<Response> {
    let f = std::fs::File::open(path).map_err(|_| MISSING)?;
    let len = f.metadata()?.len().to_string();
    let body = Body::from_stream(tokio_util::io::ReaderStream::new(
        tokio::fs::File::from_std(f),
    ));
    Ok(([("content-type", kind), ("content-length", &len)], body).into_response())
}
fn same_site(h: &HeaderMap) -> bool {
    !h.contains_key("sec-fetch-site") || header(h, "sec-fetch-site") == "same-origin"
}
async fn speed(limits: &Limits, ip: &str, action: &str, p: &Parts, body: Body) -> Result<Response> {
    const MAX: usize = 4 * 1024 * 1024;
    let h = &p.headers;
    if header(h, "x-kelvorian-test") != "1" || !same_site(h) {
        return Err(BUSY);
    }
    match (p.method.as_str(), action) {
        ("GET", "ping") if limits.allow("ping", ip, 18) => {
            Ok(StatusCode::NO_CONTENT.into_response())
        }
        ("GET", "download") if limits.allow("download", ip, 27) => {
            let size: usize = arg(p, "size", "").parse().map_err(|_| INVALID)?;
            if !(1..=MAX).contains(&size) {
                return Err(INVALID);
            }
            static BLOCK: LazyLock<Bytes> = LazyLock::new(|| {
                let mut b = vec![0; 256 * 1024];
                rand_bytes(&mut b).unwrap();
                Bytes::from(b)
            });
            let chunks = (0..size)
                .step_by(BLOCK.len())
                .map(move |i| Ok::<_, std::io::Error>(BLOCK.slice(..BLOCK.len().min(size - i))));
            Ok((
                [
                    ("content-type", "application/octet-stream"),
                    ("content-length", &size.to_string()),
                ],
                Body::from_stream(futures_util::stream::iter(chunks)),
            )
                .into_response())
        }
        ("POST", "upload") if limits.allow("upload", ip, 27) => {
            if header(h, "content-type") != "application/octet-stream"
                || h.contains_key("content-encoding")
            {
                return Err(Error(415, "invalidInput"));
            }
            if h.contains_key("content-length")
                && header(h, "content-length")
                    .parse::<usize>()
                    .unwrap_or(MAX + 1)
                    > MAX
            {
                return Err(Error(413, "invalidInput"));
            }
            timeout(Duration::from_secs(15), async {
                let mut stream = body.into_data_stream();
                let mut size = 0;
                while let Some(b) = stream.next().await {
                    size += b.map_err(|_| INVALID)?.len();
                    if size > MAX {
                        return Err(Error(413, "invalidInput"));
                    }
                }
                if size == 0 {
                    return Err(INVALID);
                }
                Ok(Json(json!({"bytes":size})).into_response())
            })
            .await
            .map_err(|_| Error(408, "timeout"))?
        }
        _ => Err(BUSY),
    }
}
async fn handle(
    State(app): State<Arc<App>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    req: Request,
) -> Response {
    let path = req.uri().path().to_owned();
    let (parts, body) = req.into_parts();
    let mut r = app
        .route(peer.ip(), parts, body)
        .await
        .unwrap_or_else(IntoResponse::into_response);
    let admin = path.starts_with("/admin") || path.starts_with("/api/admin");
    let api = path.starts_with("/api/");
    let hidden = admin || api || r.status() == StatusCode::NOT_FOUND;
    let h = r.headers_mut();
    let mut csp = CSP.to_string();
    if admin {
        csp = csp.replace("frame-ancestors 'self'", "frame-ancestors 'none'")
    }
    static WASM: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^/assets/(?:extended-worker-[A-Z0-9]+\.js$|runtime/[a-f0-9]{16}/(?:tesseract|ort|pdf)/)").unwrap()
    });
    if WASM.is_match(&path) {
        csp = csp.replace(
            "script-src 'self';",
            "script-src 'self' 'wasm-unsafe-eval';",
        )
    }
    h.insert("content-security-policy", csp.parse().unwrap());
    h.insert("x-content-type-options", "nosniff".parse().unwrap());
    h.insert("referrer-policy", "no-referrer".parse().unwrap());
    h.insert(
        "permissions-policy",
        "camera=(), microphone=(), geolocation=()".parse().unwrap(),
    );
    if hidden {
        h.insert(
            "x-robots-tag",
            "noindex, nofollow, noarchive".parse().unwrap(),
        );
    }
    let cache = if admin || api || path.starts_with("/_ads/") {
        for k in ["cdn-cache-control", "surrogate-control"] {
            h.insert(k, "no-store".parse().unwrap());
        }
        if path.starts_with("/api/speedtest/") {
            "no-store, private, no-transform"
        } else {
            "no-store, private"
        }
    } else if path.starts_with("/media/ads/")
        || path.starts_with("/assets/")
            && !path.starts_with("/assets/fonts/")
            && path.rsplit('/').next().unwrap().contains('-')
    {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    h.insert("cache-control", cache.parse().unwrap());
    r
}

#[test]
fn proxy_trust_boundary() {
    let peer = "127.0.0.1".parse().unwrap();
    let trusted = ["127.0.0.1/32".parse().unwrap()];
    assert_eq!(client(peer, "bad, 2001:db8::123", &trusted), peer);
    assert_eq!(client(peer, "8.8.8.8", &[]), peer);
    assert_eq!(
        client(peer, "6.6.6.6, 8.8.8.8, 127.0.0.1", &trusted).to_string(),
        "8.8.8.8"
    );
}
