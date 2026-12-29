use crate::*;
use chrono::Utc;
use openssl::{pkey::PKey, sign::Signer};
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension};
use std::sync::LazyLock;
use url::Url;

const UNKNOWN: &str = "Не определено";
static BOT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(include_str!("bots.regex").trim()).unwrap());
static PAGE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^/(?:en|ru|de|es|fr|pt|tr|pl|id|hi|it)/(?:[a-z-]+/)?$").unwrap());
static NAMES: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../frontend/locales/ru.json")).unwrap());
fn name(tool: &str) -> &str {
    NAMES[format!("tool.{tool}.name")].as_str().unwrap_or(tool)
}
fn agent(ua: &str) -> (String, &'static str) {
    let device = if ua.contains("iPad") || ua.contains("Macintosh") && ua.contains("Mobile/") {
        "Планшет · iPadOS"
    } else if ua.contains("iPhone") {
        "Смартфон · iOS"
    } else if ua.contains("Android") {
        if ua.contains("Mobile") {
            "Смартфон · Android"
        } else {
            "Планшет · Android"
        }
    } else if ua.contains("CrOS") {
        "Компьютер · ChromeOS"
    } else if ua.contains("Windows") {
        "Компьютер · Windows"
    } else if ua.contains("Macintosh") {
        "Компьютер · macOS"
    } else if ua.contains("Linux") {
        "Компьютер · Linux"
    } else {
        UNKNOWN
    };
    for (key, n) in [
        ("EdgA", "Edge"),
        ("EdgiOS", "Edge"),
        ("Edg", "Edge"),
        ("OPR", "Opera"),
        ("OPT", "Opera"),
        ("SamsungBrowser", "Samsung Internet"),
        ("Firefox", "Firefox"),
        ("FxiOS", "Firefox"),
        ("Chrome", "Chrome"),
        ("CriOS", "Chrome"),
        ("Version", "Safari"),
    ] {
        if let Some((_, v)) = ua.split_once(&format!("{key}/")) {
            let major = v.split(|c: char| !c.is_ascii_digit()).next().unwrap_or("");
            if !major.is_empty() && (n != "Safari" || ua.contains("Safari/")) {
                return (
                    format!(
                        "{n} {major}{}",
                        if ua.contains("; wv)") {
                            " · WebView"
                        } else {
                            ""
                        }
                    ),
                    device,
                );
            }
        }
    }
    (UNKNOWN.into(), device)
}
fn source(data: &Value, origin: &str) -> String {
    let c = string(data, "campaign");
    if (1..=60).contains(&c.chars().count())
        && c.chars().all(|v| v.is_alphanumeric() || " .-_".contains(v))
    {
        return format!("utm: {c}");
    }
    if let Ok(url) = Url::parse(string(data, "referrer")) {
        if matches!(url.scheme(), "http" | "https") && url.as_str().len() <= 2048 {
            if let Some(host) = url.host_str() {
                if Url::parse(origin)
                    .ok()
                    .is_some_and(|u| u.host_str() == Some(host))
                {
                    return "Внутренний переход".into();
                }
                return host.chars().take(253).collect();
            }
        }
    }
    "Прямой переход".into()
}
struct Ticket {
    time: Instant,
    identity: String,
    session: String,
    path: String,
    source: String,
}
type Tickets = HashMap<[u8; 32], Ticket>;
fn prune(map: &mut Tickets, ttl: u64) {
    if map.len() >= 20000 {
        map.retain(|_, t| t.time.elapsed().as_secs() < ttl);
        if map.len() >= 20000 {
            if let Some(k) = map.iter().min_by_key(|(_, t)| t.time).map(|(k, _)| *k) {
                map.remove(&k);
            }
        }
    }
}
pub struct Analytics {
    db: Connection,
    secret: String,
    notify: bool,
    pruned: i64,
    geo: Option<maxminddb::Reader<Vec<u8>>>,
    pending: Tickets,
    authorized: Tickets,
    limits: Limits,
}
fn enabled(db: &Connection) -> Result<bool> {
    Ok(db.query_row(
        "SELECT COALESCE((SELECT value FROM settings WHERE name='notifications'),'1')='1'",
        [],
        |r| r.get(0),
    )?)
}
impl Analytics {
    pub fn new(dir: &Path) -> Result<Self> {
        std::fs::create_dir_all(dir)?;
        let path = dir.join("analytics.sqlite3");
        let db = Connection::open(&path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
        }
        db.execute_batch(include_str!("schema.sql"))?;
        Ok(Self {
            db,
            secret: env("ANALYTICS_SECRET", &token()),
            notify: !env("TELEGRAM_BOT_TOKEN", "").is_empty()
                && !env("TELEGRAM_ADMIN_ID", "").is_empty(),
            pruned: 0,
            geo: maxminddb::Reader::open_readfile(env(
                "KELVORIAN_GEO_DB",
                "backend/data/country.mmdb",
            ))
            .ok(),
            pending: Tickets::new(),
            authorized: Tickets::new(),
            limits: Limits::default(),
        })
    }
    fn digest(&self, s: &str) -> String {
        let key = PKey::hmac(self.secret.as_bytes()).unwrap();
        let mut signer = Signer::new(MessageDigest::sha256(), &key).unwrap();
        hex::encode(signer.sign_oneshot_to_vec(s.as_bytes()).unwrap())
    }
    pub fn track(
        &mut self,
        action: &str,
        data: &Value,
        ip: &str,
        ua: &str,
        origin: &str,
    ) -> Result<Value> {
        let reject = if action == "challenge" {
            Value::Null
        } else {
            json!({"accepted":false})
        };
        if !(15..=1500).contains(&ua.len()) || !ua.contains("Mozilla/") || BOT.is_match(ua) {
            return Ok(reject);
        }
        let identity = self.digest(&format!("{ip}\0{ua}"));
        let key = sha256(string(data, "token").as_bytes());
        let now = Utc::now().timestamp();
        match action {
            "challenge" => {
                let path = string(data, "path");
                let sid = string(data, "session");
                if data.get("automated").is_some_and(|v| v != false)
                    || path.len() >= 150
                    || path != "/" && !PAGE.is_match(path)
                    || !(20..=80).contains(&sid.len())
                    || !sid
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
                    || !self.limits.allow("views", &identity, 120)
                    || !Path::new("dist")
                        .join(&path[1..])
                        .join("index.html")
                        .is_file()
                {
                    return Ok(reject);
                }
                let t = token();
                prune(&mut self.pending, 120);
                self.pending.insert(
                    sha256(t.as_bytes()),
                    Ticket {
                        time: Instant::now(),
                        identity,
                        session: self.digest(&format!("browser-session:{sid}")),
                        path: path.into(),
                        source: source(data, origin),
                    },
                );
                Ok(json!({"token":t,"minimumVisibleMs":3000}))
            }
            "confirm" => {
                let Some(item) = self.pending.get(&key) else {
                    return Ok(reject);
                };
                if data["active"] != true
                    || !(3..120).contains(&item.time.elapsed().as_secs())
                    || item.identity != identity
                {
                    return Ok(reject);
                }
                let mut item = self.pending.remove(&key).unwrap();
                let tx = self.db.transaction()?;
                let prev:Option<String>=tx.query_row("SELECT id FROM sessions WHERE browser=? AND last_seen>=? ORDER BY last_seen DESC LIMIT 1",params![item.session,now-1800],|r|r.get(0)).optional()?;
                if let Some(session) = prev {
                    tx.execute(
                        "UPDATE sessions SET last_seen=? WHERE id=?",
                        params![now, session],
                    )?;
                    item.session = session;
                } else {
                    let session = id();
                    tx.execute(
                        "INSERT INTO sessions VALUES (?,?,?,?,?)",
                        params![session, item.session, now, now, item.source],
                    )?;
                    let (browser, device) = agent(ua);
                    let geo = self
                        .geo
                        .as_ref()
                        .and_then(|db| db.lookup::<Value>(ip.parse().ok()?).ok())
                        .unwrap_or_default();
                    let country = &geo["country"];
                    let code = string(country, "iso_code");
                    let title = country["names"]["ru"]
                        .as_str()
                        .or(country["names"]["en"].as_str())
                        .unwrap_or(if code.is_empty() { UNKNOWN } else { code });
                    tx.execute(
                        "INSERT INTO visitor_details VALUES (?,?,?,?,?)",
                        params![session, browser, device, code, title],
                    )?;
                    if self.notify && enabled(&tx)? {
                        tx.execute(
                            "INSERT INTO notifications VALUES (?,?,?,?)",
                            params![session, now, item.path, item.source],
                        )?;
                        tx.execute("DELETE FROM notifications WHERE created<? OR id IN (SELECT id FROM notifications ORDER BY created DESC LIMIT -1 OFFSET 1000)",[now-86400])?;
                    }
                    item.session = session;
                }
                tx.execute(
                    "INSERT INTO views VALUES (?,?,?,?)",
                    params![hex::encode(key), item.session, now, item.path],
                )?;
                let cleanup = now - self.pruned > 86400;
                if cleanup {
                    for sql in [
                        "DELETE FROM views WHERE time<?",
                        "DELETE FROM sessions WHERE last_seen<?",
                        "DELETE FROM tool_events WHERE time<?",
                    ] {
                        tx.execute(sql, [now - 90 * 86400])?;
                    }
                    tx.execute("DELETE FROM visitor_details WHERE session NOT IN (SELECT id FROM sessions)",[])?;
                }
                tx.commit()?;
                if cleanup {
                    self.pruned = now;
                }
                prune(&mut self.authorized, 1800);
                item.time = Instant::now();
                self.authorized.insert(key, item);
                Ok(json!({"accepted":true}))
            }
            "event" => {
                let Some(t) = self.authorized.get(&key) else {
                    return Ok(reject);
                };
                let tool = string(data, "tool");
                let event = string(data, "event");
                let uid = string(data, "id");
                if t.identity != identity
                    || t.time.elapsed().as_secs() >= 1800
                    || data.as_object().map(|o| o.len()) != Some(4)
                    || !matches!(event, "success" | "error")
                    || !valid_id(uid)
                    || tool.len() > 60
                    || t.path.trim_matches('/').split_once('/').map(|(_, s)| s) != Some(tool)
                    || !self.limits.allow("events", &identity, 60)
                {
                    return Ok(reject);
                }
                let n = self.db.execute(
                    "INSERT OR IGNORE INTO tool_events VALUES (?,?,?,?,?)",
                    params![
                        self.digest(&format!("event:{uid}")),
                        t.session,
                        now,
                        tool,
                        event
                    ],
                )?;
                Ok(json!({"accepted":n==1}))
            }
            _ => Err(MISSING),
        }
    }

    pub fn summary(&self, days: i64) -> Result<Value> {
        let days = if matches!(days, 1 | 7 | 30) { days } else { 1 };
        let min =
            (Utc::now().timestamp() + 10800).div_euclid(86400) * 86400 - 10800 - (days - 1) * 86400;
        let mut out=self.db.query_row("SELECT COUNT(*),COUNT(DISTINCT session) FROM views WHERE time>=?",[min],|r|Ok(json!({"days":days,"timezone":"UTC+3","pageviews":r.get::<_,i64>(0)?,"visits":r.get::<_,i64>(1)?,"method":"3 секунды видимой страницы и действие пользователя. Известные боты исключены. Использование — успешная операция, отдельно от просмотра."})))?;
        for (key,sql,fields) in [
 ("pages","SELECT path,COUNT(*) FROM views WHERE time>=? GROUP BY path ORDER BY 2 DESC,path LIMIT 10","path views"),
 ("sources","SELECT s.source,COUNT(DISTINCT v.session) FROM views v JOIN sessions s ON s.id=v.session WHERE v.time>=? GROUP BY s.source ORDER BY 2 DESC,s.source LIMIT 10","source visits"),
 ("daily","SELECT date(time,'unixepoch','+3 hours'),COUNT(*),COUNT(DISTINCT session) FROM views WHERE time>=? GROUP BY 1 ORDER BY 1","date views visits"),
 ("tools","SELECT tool,SUM(kind='success'),COUNT(DISTINCT CASE WHEN kind='success' THEN session END),SUM(kind='error') FROM tool_events WHERE time>=? GROUP BY tool ORDER BY 2 DESC,tool LIMIT 100","tool uses visits errors"),
 ("combinations","SELECT tools,COUNT(*) FROM (SELECT group_concat(tool,',') tools FROM (SELECT DISTINCT session,tool FROM tool_events WHERE time>=? AND kind='success' ORDER BY session,tool) GROUP BY session) GROUP BY tools ORDER BY 2 DESC,tools LIMIT 10","tools visits")
 ]{
 let mut items=rows(&self.db,sql,[min],fields)?;
 for item in &mut items{
 if key=="tools"{item["name"]=json!(name(string(item,"tool")))}
 if key=="combinations"{let tools=string(item,"tools").split(',').map(String::from).collect::<Vec<_>>();item["names"]=json!(tools.iter().map(|t|name(t)).collect::<Vec<_>>());item["tools"]=json!(tools);}
 }
 out[key]=Value::Array(items);
 }
        for (key, col) in [
            ("browsers", "browser_name"),
            ("devices", "device"),
            ("countries", "country_name"),
        ] {
            out[key]=Value::Array(rows(&self.db,&format!("SELECT COALESCE(NULLIF(d.{col},''),'Не определено'),COUNT(DISTINCT v.session) FROM views v LEFT JOIN visitor_details d ON d.session=v.session WHERE v.time>=? GROUP BY 1 ORDER BY 2 DESC LIMIT 10"),[min],"name visits")?);
        }
        Ok(out)
    }
    pub fn settings(&mut self, change: Option<bool>) -> Result<Value> {
        if let Some(on) = change {
            let tx = self.db.transaction()?;
            tx.execute(
                "INSERT OR REPLACE INTO settings VALUES ('notifications',?)",
                [if on { "1" } else { "0" }],
            )?;
            if !on {
                tx.execute("DELETE FROM notifications", [])?;
            }
            tx.commit()?;
        }
        Ok(json!({"enabled":enabled(&self.db)?}))
    }
    pub fn notifications(&self) -> Result<Value> {
        self.db.execute(
            "DELETE FROM notifications WHERE created<?",
            [Utc::now().timestamp() - 86400],
        )?;
        if !enabled(&self.db)? {
            return Ok(json!({"items":[]}));
        }
        let mut items=rows(&self.db,"SELECT n.id,n.created,n.path,n.source,d.browser_name,d.device,d.country_name,d.country FROM notifications n LEFT JOIN visitor_details d ON d.session=n.id ORDER BY n.created,n.id LIMIT 20",[],"id created path source browser device country country_code")?;
        for v in &mut items {
            let mut stmt=self.db.prepare("SELECT DISTINCT tool FROM tool_events WHERE session=? AND kind='success' ORDER BY tool")?;
            let tools = stmt
                .query_map([string(v, "id")], |row| {
                    Ok(name(&row.get::<_, String>(0)?).to_owned())
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            v["tools"] = json!(tools);
        }
        Ok(json!({"items":items}))
    }
    pub fn ack(&self, id: &str) -> Result<Value> {
        if !valid_id(id) {
            return Err(INVALID);
        }
        self.db
            .execute("DELETE FROM notifications WHERE id=?", [id])?;
        Ok(json!({"ok":true}))
    }
}
fn rows(
    db: &Connection,
    sql: &str,
    args: impl rusqlite::Params,
    fields: &str,
) -> Result<Vec<Value>> {
    let mut stmt = db.prepare(sql)?;
    let mut rows = stmt.query(args)?;
    let mut items = vec![];
    while let Some(row) = rows.next()? {
        let mut v = json!({});
        for (i, key) in fields.split_whitespace().enumerate() {
            v[key] = match row.get_ref(i)? {
                rusqlite::types::ValueRef::Integer(n) => json!(n),
                _ => json!(row.get::<_, Option<String>>(i)?),
            }
        }
        items.push(v);
    }
    Ok(items)
}
