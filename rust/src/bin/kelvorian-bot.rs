use kelvorian::{
    ads::{safe_url, POSITIONS},
    atomic, env, id, string, valid_id, MAX_IMAGE,
};
use reqwest::{
    blocking::{Client, RequestBuilder},
    redirect::Policy,
};
use serde_json::{json, Value};
use std::{
    fs::{self, OpenOptions},
    io::Read,
    path::PathBuf,
    thread::{sleep, spawn},
    time::{Duration, Instant},
};
type Result<T = ()> = std::result::Result<T, &'static str>;
const OFFLINE: &str = "Не удалось связаться с сервисом. Повторите попытку.";
const GONE: &str = "Объявление удалено. Обновите список.";
const STEPS: [&str; 6] = ["title", "text", "url", "position", "image", "confirm"];
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn join(v: &Value, n: usize) -> String {
    list(v)
        .iter()
        .filter_map(Value::as_str)
        .take(n)
        .collect::<Vec<_>>()
        .join(", ")
}
fn btn(text: &str, data: &str) -> Value {
    json!({"text":text,"callback_data":data})
}
fn home() -> Vec<Value> {
    vec![btn("Главное меню", "menu")]
}
fn active(on: bool) -> &'static str {
    if on {
        "включён"
    } else {
        "выключен"
    }
}
fn allowed(update: &Value, owner: i64) -> bool {
    let cb = &update["callback_query"];
    let (msg, from) = if cb.is_object() {
        (&cb["message"], &cb["from"])
    } else {
        (&update["message"], &update["message"]["from"])
    };
    msg["chat"]["type"] == "private" && msg["chat"]["id"] == owner && from["id"] == owner
}
#[derive(Clone)]
struct Api {
    client: Client,
    key: String,
    token: String,
    owner: i64,
    origin: String,
    local: String,
    #[cfg(test)]
    sent: std::sync::Arc<std::sync::Mutex<Vec<Value>>>,
}
impl Api {
    fn tg(&self, method: &str, data: Value) -> Result<Value> {
        #[cfg(test)]
        let _ = method;
        #[cfg(test)]
        {
            self.sent.lock().unwrap().push(data);
            return Ok(Value::Bool(true));
        }
        #[cfg(not(test))]
        {
            let resp: Value = self
                .client
                .post(format!(
                    "https://api.telegram.org/bot{}/{method}",
                    self.token
                ))
                .json(&data)
                .send()
                .and_then(|r| r.json())
                .map_err(|_| OFFLINE)?;
            if resp["ok"] != true {
                if let Some(wait) = resp["parameters"]["retry_after"].as_u64() {
                    sleep(Duration::from_secs(wait.min(300)))
                }
                return Err(OFFLINE);
            }
            Ok(resp["result"].clone())
        }
    }
    fn request(&self, req: RequestBuilder) -> Result<Value> {
        let r = req
            .header("x-kelvorian-bot-key", &self.key)
            .timeout(Duration::from_secs(15))
            .send()
            .map_err(|_| OFFLINE)?;
        match r.status().as_u16() {
            200..=299 => r.json().map_err(|_| OFFLINE),
            409 => Err("Данные изменились. Откройте список заново."),
            400 | 413 => {
                Err("Проверьте поля и размер баннера. Допустимы PNG, JPEG и WebP до 8 МБ.")
            }
            _ => Err(OFFLINE),
        }
    }
    fn get(&self, path: &str) -> Result<Value> {
        self.request(self.client.get(format!("{}{path}", self.local)))
    }
    fn put(&self, path: &str, data: &Value) -> Result<Value> {
        self.request(self.client.put(format!("{}{path}", self.local)).json(data))
    }
    fn send(&self, text: &str, rows: Vec<Vec<Value>>) -> Result {
        let mut data = json!({"chat_id":self.owner,"link_preview_options":{"is_disabled":true}});
        if !rows.is_empty() {
            data["reply_markup"] = json!({"inline_keyboard":rows});
        }
        let mut rest = text;
        while !rest.is_empty() {
            let end = rest
                .char_indices()
                .nth(2000)
                .map(|(i, _)| i)
                .unwrap_or(rest.len());
            let (chunk, next) = rest.split_at(end);
            rest = next;
            let mut msg = data.clone();
            if !rest.is_empty() {
                msg.as_object_mut().unwrap().remove("reply_markup");
            }
            msg["text"] = json!(chunk);
            self.tg("sendMessage", msg)?;
        }
        Ok(())
    }
    fn image(&self, msg: &Value) -> Result<Value> {
        let err = "Отправьте фото или файл PNG, JPEG или WebP до 8 МБ.";
        let (v, kind) = if let Some(p) = list(&msg["photo"]).last() {
            (p, "image/jpeg")
        } else {
            (&msg["document"], string(&msg["document"], "mime_type"))
        };
        if !matches!(kind, "image/jpeg" | "image/png" | "image/webp")
            || v["file_size"].as_u64().unwrap_or(0) > MAX_IMAGE as u64
        {
            return Err(err);
        }
        let info = self.tg("getFile", json!({"file_id":v["file_id"]}))?;
        let path = string(&info, "file_path");
        if path.is_empty()
            || path.contains("..")
            || !path
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"/._-".contains(&c))
        {
            return Err(err);
        }
        let r = self
            .client
            .get(format!(
                "https://api.telegram.org/file/bot{}/{path}",
                self.token
            ))
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|_| OFFLINE)?;
        let mut bytes = Vec::new();
        r.take(MAX_IMAGE as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| OFFLINE)?;
        if bytes.len() > MAX_IMAGE {
            return Err(err);
        }
        self.request(
            self.client
                .post(format!("{}upload", self.local))
                .header("content-type", kind)
                .body(bytes),
        )
    }
    fn settings(&self, menu: bool) -> Result {
        let on = self.get("notifications/settings")?["enabled"] == true;
        let state = if on {
            "включены"
        } else {
            "выключены"
        };
        let mut rows = vec![];
        if menu {
            rows.extend([
                vec![
                    btn("Сегодня", "stats:1"),
                    btn("7 дней", "stats:7"),
                    btn("30 дней", "stats:30"),
                ],
                vec![btn("Реклама", "ads:0"), btn("Уведомления", "notifications")],
                vec![json!({"text":"Открыть сайт","url":format!("{}/ru/",self.origin)})],
            ])
        } else {
            rows.push(vec![if on {
                btn("Выключить уведомления", "notify:0")
            } else {
                btn("Включить уведомления", "notify:1")
            }]);
            rows.push(home())
        }
        self.send(&format!("Kelvorian · кабинет администратора\n\nУведомления о посещениях {state}.\nДля подтверждения нужны 3 секунды просмотра и действие пользователя. Переходы в течение 30 минут входят в одно посещение."),rows)
    }
    fn stats(&self, days: &str) -> Result {
        let data = self.get(&format!("analytics?days={days}"))?;
        let mut text = format!(
            "Статистика · {} · UTC+3\n\nПосещений {} · Просмотров {}",
            if days == "1" {
                "сегодня".into()
            } else {
                format!("{days} дней")
            },
            data["visits"],
            data["pageviews"]
        );
        for (k, title, field, n) in [
            ("pages", "Страницы", "path", 7),
            ("sources", "Источники", "source", 7),
            (
                "tools",
                "Инструменты (успехи / посещения / ошибки)",
                "name",
                10,
            ),
            ("combinations", "Наборы инструментов", "names", 4),
            ("browsers", "Браузеры", "name", 4),
            ("devices", "Устройства", "name", 4),
            ("countries", "Страны по IP", "name", 4),
        ] {
            text.push_str(&format!("\n\n{title}"));
            if list(&data[k]).is_empty() {
                text.push_str("\nПока нет данных.")
            }
            for v in list(&data[k]).iter().take(n) {
                let label = if k == "combinations" {
                    join(&v[field], 5)
                } else {
                    string(v, field).to_string()
                };
                text.push_str(&match k {
                    "tools" => format!(
                        "\n{label} · {} / {} / {}",
                        v["uses"], v["visits"], v["errors"]
                    ),
                    "pages" => format!("\n{} · {label}", v["views"]),
                    _ => format!("\n{} · {label}", v["visits"]),
                });
            }
        }
        text.push_str("\n\nIP Geolocation by DB-IP · https://db-ip.com\nСтрана определяется приблизительно. Известные боты исключены.");
        self.send(
            &text,
            vec![
                vec![
                    btn("Сегодня", "stats:1"),
                    btn("7 дней", "stats:7"),
                    btn("30 дней", "stats:30"),
                ],
                home(),
            ],
        )
    }
    fn deliver(&self) -> Result {
        for item in list(&self.get("notifications")?["items"]) {
            if self.get("notifications/settings")?["enabled"] != true {
                break;
            }
            let date =
                chrono::DateTime::from_timestamp(item["created"].as_i64().ok_or(OFFLINE)?, 0)
                    .ok_or(OFFLINE)?
                    .with_timezone(&chrono::FixedOffset::east_opt(10800).unwrap());
            let mut text = format!(
                "Новое посещение Kelvorian\n\n{} · UTC+3",
                date.format("%d.%m.%Y %H:%M:%S")
            );
            for (key, label) in [
                ("path", "Страница"),
                ("source", "Источник"),
                ("browser", "Браузер"),
                ("device", "Устройство"),
                ("country", "Страна по IP"),
            ] {
                text.push_str(&format!(
                    "\n{label} · {}",
                    item[key].as_str().unwrap_or("Не определено")
                ));
            }
            if !list(&item["tools"]).is_empty() {
                text.push_str(&format!("\nИнструменты · {}", join(&item["tools"], 100)));
            }
            text.push_str("\n\nПосещение подтверждено активностью в браузере.\nСтрана определяется приблизительно, при VPN виден выходной адрес.\nIP Geolocation by DB-IP · https://db-ip.com");
            self.send(
                &text,
                vec![vec![btn("Настроить уведомления", "notifications")]],
            )?;
            self.request(
                self.client
                    .post(format!(
                        "{}notifications/{}/ack",
                        self.local,
                        string(item, "id")
                    ))
                    .json(&json!({})),
            )?;
            sleep(Duration::from_millis(1100));
        }
        Ok(())
    }
    fn ads(&self, page: usize) -> Result {
        let config = self.get("ads")?;
        let ads = list(&config["ads"]);
        let on = config["enabled"] == true;
        let page = page.min(ads.len().saturating_sub(1) / 5);
        let mut rows = vec![];
        for ad in ads.iter().skip(5 * page).take(5) {
            rows.push(vec![btn(
                &format!(
                    "{} {}",
                    if ad["enabled"] == true { "✓" } else { "○" },
                    string(ad, "title").chars().take(45).collect::<String>()
                ),
                &format!("ad:{}", string(ad, "id")),
            )])
        }
        if ads.len() > 5 {
            rows.push(vec![
                btn("Предыдущие", &format!("ads:{}", page.saturating_sub(1))),
                btn("Следующие", &format!("ads:{}", page + 1)),
            ]);
        }
        rows.push(vec![btn("Добавить объявление", "new")]);
        rows.push(vec![if on {
            btn("Выключить всю рекламу", "global:0")
        } else {
            btn("Включить всю рекламу", "global:1")
        }]);
        rows.push(home());
        self.send(
            &format!("Общий показ {}\nОбъявлений {}", active(on), ads.len()),
            rows,
        )
    }
}
fn describe(ad: &Value) -> String {
    let place = POSITIONS
        .iter()
        .find(|(k, _)| ad["position"] == *k)
        .map(|v| v.1)
        .unwrap_or_default();
    format!(
        "{}\n{}\n{}\nМесто · {place}\nБаннер · {}\nПоказ {}",
        string(ad, "title"),
        string(ad, "text"),
        string(ad, "url"),
        if string(ad, "image").is_empty() {
            "нет"
        } else {
            "есть"
        },
        active(ad["enabled"] == true)
    )
}
struct Flow {
    config: Value,
    index: usize,
    new: bool,
    step: usize,
    started: Instant,
}
struct Bot {
    api: Api,
    flow: Option<Flow>,
}
impl Bot {
    fn begin(&mut self, mut config: Value, index: Option<usize>, step: usize) -> Result {
        let ads = config["ads"].as_array_mut().ok_or(OFFLINE)?;
        if index.is_none() {
            ads.push(json!({"id":id(),"title":"","text":"","url":"","position":"header","image":"","enabled":true}));
        }
        let i = index.unwrap_or(ads.len() - 1);
        self.flow = Some(Flow {
            config,
            index: i,
            new: index.is_none(),
            step,
            started: Instant::now(),
        });
        self.prompt()
    }
    fn prompt(&self) -> Result {
        let f = self.flow.as_ref().ok_or(GONE)?;
        let mut rows = vec![];
        let text = match STEPS[f.step] {
            "title" => "Пришлите заголовок до 100 символов.".into(),
            "text" => "Пришлите описание до 280 символов или «-» для пропуска.".into(),
            "url" => "Пришлите ссылку HTTPS без логина и пароля.".into(),
            "position" => {
                for (k, label) in POSITIONS {
                    rows.push(vec![btn(label, &format!("position:{k}"))])
                }
                "Выберите место показа.".into()
            }
            "image" => {
                rows.push(vec![btn("Без баннера", "noimage")]);
                "Пришлите фото или файл PNG, JPEG или WebP до 8 МБ.".into()
            }
            _ => {
                rows.push(vec![btn("Сохранить объявление", "publish")]);
                format!(
                    "Проверьте объявление\n\n{}",
                    describe(&f.config["ads"][f.index])
                )
            }
        };
        rows.push(vec![btn("Отменить", "cancel")]);
        self.api.send(&text, rows)
    }
    fn save(&mut self) -> Result {
        let f = self.flow.as_ref().ok_or(GONE)?;
        let data = self.api.put("ads", &f.config)?;
        let open = btn(
            "Открыть объявление",
            &format!("ad:{}", string(&f.config["ads"][f.index], "id")),
        );
        self.flow = None;
        self.api.send(
            &format!(
                "Объявление сохранено. Общий показ {}.",
                active(data["enabled"] == true)
            ),
            vec![vec![open], vec![btn("К списку", "ads:0")]],
        )
    }

    fn advance(&mut self, step: &str, value: &str, image: Option<&Value>) -> Result {
        let f = self
            .flow
            .as_mut()
            .filter(|f| STEPS[f.step] == step)
            .ok_or("Этот шаг уже закрыт.")?;
        let ad = &mut f.config["ads"][f.index];
        ad[step] = json!(value);
        if step == "image" {
            for (k, field) in [("imageWidth", "width"), ("imageHeight", "height")] {
                ad[k] = json!(image.and_then(|v| v[field].as_u64()).unwrap_or(0));
            }
        }
        if !f.new {
            return self.save();
        }
        f.step += 1;
        self.prompt()
    }
    fn input(&mut self, m: &Value) -> Result {
        let Some(f) = &self.flow else {
            return self.api.settings(true);
        };
        let text = string(m, "text").trim();
        let n = text.chars().count();
        match STEPS[f.step] {
            "title" if (1..=100).contains(&n) => self.advance("title", text, None),
            "text" if (1..=280).contains(&n) => {
                self.advance("text", if text == "-" { "" } else { text }, None)
            }
            "url" if safe_url(text) => self.advance("url", text, None),
            "image" if text == "/skip" => self.advance("image", "", None),
            "image" => {
                let image = self.api.image(m)?;
                self.advance("image", string(&image, "url"), Some(&image))
            }
            _ => self.prompt(),
        }
    }
    fn callback(&mut self, data: &str) -> Result {
        let parts = data.split(':').collect::<Vec<_>>();
        match parts.as_slice() {
            ["menu"] => {
                self.flow = None;
                self.api.settings(true)
            }
            ["cancel"] => {
                self.flow = None;
                self.api.send("Изменения отменены.", vec![])?;
                self.api.ads(0)
            }
            ["notifications"] => self.api.settings(false),
            ["notify", v @ ("1" | "0")] => {
                self.api
                    .put("notifications/settings", &json!({"enabled":*v=="1"}))?;
                self.api.settings(false)
            }
            ["stats", d @ ("1" | "7" | "30")] => self.api.stats(d),
            ["ads", p] => {
                self.flow = None;
                self.api.ads(p.parse().unwrap_or(0))
            }
            ["global", v @ ("1" | "0")] => {
                let mut config = self.api.get("ads")?;
                config["enabled"] = json!(*v == "1");
                self.api.put("ads", &config)?;
                self.api.ads(0)
            }
            ["new"] => self.begin(self.api.get("ads")?, None, 0),
            ["position", k] if POSITIONS.iter().any(|(s, _)| s == k) => {
                self.advance("position", k, None)
            }
            ["noimage"] => self.advance("image", "", None),
            ["publish"]
                if self
                    .flow
                    .as_ref()
                    .is_some_and(|f| STEPS[f.step] == "confirm") =>
            {
                self.save()
            }
            ["ad" | "toggle" | "delete" | "remove", id] | ["edit", _, id] if valid_id(id) => {
                let mut config = self.api.get("ads")?;
                let i = list(&config["ads"])
                    .iter()
                    .position(|v| v["id"] == *id)
                    .ok_or(GONE)?;
                let ad = &mut config["ads"][i];
                let b = |label: &str, cmd: &str| btn(label, &format!("{cmd}:{id}"));
                match parts[0] {
                    "edit" => self.begin(
                        config,
                        Some(i),
                        STEPS[..5].iter().position(|s| *s == parts[1]).ok_or(GONE)?,
                    ),
                    "delete" => self.api.send(
                        "Удалить объявление с сайта?",
                        vec![vec![b("Да, удалить", "remove"), b("Оставить", "ad")]],
                    ),
                    "remove" => {
                        config["ads"].as_array_mut().unwrap().remove(i);
                        self.api.put("ads", &config)?;
                        self.api.ads(0)
                    }
                    "toggle" => {
                        ad["enabled"] = json!(ad["enabled"] != true);
                        self.api.put("ads", &config)?;
                        self.callback(&format!("ad:{id}"))
                    }
                    _ => self.api.send(
                        &describe(ad),
                        vec![
                            vec![b("Заголовок", "edit:title"), b("Текст", "edit:text")],
                            vec![b("Ссылка", "edit:url"), b("Место показа", "edit:position")],
                            vec![b("Баннер", "edit:image")],
                            vec![
                                b(
                                    if ad["enabled"] == true {
                                        "Выключить"
                                    } else {
                                        "Включить"
                                    },
                                    "toggle",
                                ),
                                b("Удалить", "delete"),
                            ],
                            vec![btn("К списку", "ads:0")],
                        ],
                    ),
                }
            }
            _ => self.api.settings(true),
        }
    }
    fn handle(&mut self, u: &Value) -> Result {
        if !allowed(u, self.api.owner) {
            return Ok(());
        }
        if self
            .flow
            .as_ref()
            .is_some_and(|f| f.started.elapsed().as_secs() >= 1800)
        {
            self.flow = None;
        }
        let cb = &u["callback_query"];
        if cb.is_object() {
            let _ = self
                .api
                .tg("answerCallbackQuery", json!({"callback_query_id":cb["id"]}));
            return self.callback(string(cb, "data"));
        }
        let m = &u["message"];
        match string(m, "text")
            .split([' ', '@'])
            .next()
            .unwrap_or_default()
        {
            "/start" | "/help" => self.callback("menu"),
            "/stats" => self.api.stats("1"),
            "/ads" => self.callback("ads:0"),
            "/notifications" => self.api.settings(false),
            "/newad" => self.callback("new"),
            "/cancel" => self.callback("cancel"),
            "/id" => self
                .api
                .send(&format!("Ваш Telegram ID · {}", self.api.owner), vec![]),
            _ => self.input(m),
        }
    }
}
fn main() {
    let token = env("TELEGRAM_BOT_TOKEN", "");
    let key = env("TELEGRAM_INTERNAL_KEY", "");
    let owner = env("TELEGRAM_ADMIN_ID", "").parse::<i64>().unwrap_or(0);
    let Some((bot_id, _)) = token.split_once(':') else {
        return;
    };
    if owner <= 0 || key.is_empty() {
        return;
    }
    let dir = PathBuf::from(env("KELVORIAN_DATA_DIR", "/var/lib/kelvorian"));
    fs::create_dir_all(&dir).unwrap();
    let lock = OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("telegram.lock"))
        .unwrap();
    lock.try_lock().expect("another bot is running");
    let file = dir.join("telegram-offset.json");
    let saved: Value = fs::read(&file)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let mut offset = if saved["bot_id"] == bot_id {
        saved["offset"].as_i64().unwrap_or(0)
    } else {
        0
    };
    let api = Api {
        client: Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(35))
            .build()
            .unwrap(),
        key,
        token: token.clone(),
        owner,
        origin: env("PUBLIC_ORIGIN", "https://kelvorian.com")
            .trim_end_matches('/')
            .into(),
        local: "http://127.0.0.1:8081/api/internal/telegram/".into(),
        #[cfg(test)]
        sent: Default::default(),
    };
    let commands = [
        ("start", "Главное меню"),
        ("stats", "Аналитика посещений"),
        ("ads", "Управление рекламой"),
        ("newad", "Новое объявление"),
        ("notifications", "Настройка уведомлений"),
        ("cancel", "Отменить ввод"),
    ]
    .map(|(command, description)| json!({ "command":command,"description":description }));
    while api
        .tg("deleteWebhook", json!({"drop_pending_updates":false}))
        .is_err()
    {
        eprintln!("Telegram connection unavailable");
        sleep(Duration::from_secs(10))
    }
    let _ = api.tg("setMyCommands", json!({"commands":commands}));
    let notify = api.clone();
    let worker = spawn(move || loop {
        let pause = if notify.deliver().is_ok() { 2 } else { 10 };
        sleep(Duration::from_secs(pause));
    });
    let mut bot = Bot { api, flow: None };
    eprintln!("Telegram polling ready");
    loop {
        assert!(!worker.is_finished(), "notification worker stopped");
        let Ok(updates) = bot.api.tg(
            "getUpdates",
            json!({"offset":offset,"timeout":20,"allowed_updates":["message","callback_query"]}),
        ) else {
            eprintln!("Telegram polling interrupted");
            sleep(Duration::from_secs(5));
            continue;
        };
        for u in list(&updates) {
            if let Err(e) = bot.handle(u) {
                let _ = bot
                    .api
                    .send(e, vec![vec![btn("К списку объявлений", "ads:0")], home()]);
            }
            if let Some(n) = u["update_id"].as_i64() {
                offset = offset.max(n + 1);
                atomic(
                    &file,
                    json!({"bot_id":bot_id,"offset":offset})
                        .to_string()
                        .as_bytes(),
                )
                .expect("persist offset");
            }
        }
    }
}
#[test]
fn private_owner_only() {
    let mut m = json!({"chat":{"type":"private","id":9},"from":{"id":9}});
    assert!(allowed(&json!({"message":m}), 9));
    assert!(!allowed(&json!({"message":m}), 8));
    assert!(!allowed(
        &json!({"callback_query":{"message":m,"from":{"id":8}}}),
        9
    ));
    m["chat"]["type"] = json!("group");
    assert!(!allowed(&json!({"message":m}), 9));
}

#[test]
fn draft_requires_confirmation_and_expires() {
    let api = Api {
        client: Client::new(),
        key: "test".into(),
        token: "test".into(),
        owner: 7,
        origin: String::new(),
        local: String::new(),
        sent: Default::default(),
    };
    let mut bot = Bot { api, flow: None };
    bot.begin(json!({"revision":4,"ads":[]}), None, 0).unwrap();
    for s in ["Title", "-", "http://example.org"] {
        bot.input(&json!({"text":s})).unwrap();
    }
    assert_eq!(bot.flow.as_ref().unwrap().step, 2);
    bot.input(&json!({"text":"https://example.org"})).unwrap();
    bot.callback("position:footer").unwrap();
    bot.callback("noimage").unwrap();
    let draft = bot.flow.as_mut().unwrap();
    assert_eq!(STEPS[draft.step], "confirm");
    assert_eq!(draft.config["ads"][0]["position"], "footer");
    assert_eq!(draft.config["revision"], 4);
    draft.started -= Duration::from_secs(1801);
    bot.handle(&json!({"message":{"chat":{"type":"private","id":7},"from":{"id":7},"text":"/id"}}))
        .unwrap();
    assert!(bot.flow.is_none());
    assert_eq!(bot.api.sent.lock().unwrap().last().unwrap()["chat_id"], 7);
}
