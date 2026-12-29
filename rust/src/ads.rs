use crate::*;
use image::{
    codecs::{png::PngDecoder, webp::WebPDecoder},
    DynamicImage, ImageDecoder, ImageFormat,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::{Cursor, Write},
    path::PathBuf,
};
pub const POSITIONS: [(&str, &str); 5] = [
    ("header", "Под шапкой"),
    ("categories", "Под каталогом"),
    ("results", "Под инструментом"),
    ("sidebar", "Рядом со справкой"),
    ("footer", "Перед подвалом"),
];
const LABELS: [(&str, &str); 11] = [
    ("en", "Advertisement"),
    ("ru", "Реклама"),
    ("de", "Werbung"),
    ("es", "Publicidad"),
    ("fr", "Publicité"),
    ("pt", "Publicidade"),
    ("tr", "Reklam"),
    ("pl", "Reklama"),
    ("id", "Iklan"),
    ("hi", "विज्ञापन"),
    ("it", "Pubblicità"),
];
const BAD: Error = Error(
    400,
    "Проверьте поля объявления, ссылку HTTPS и место показа.",
);
const IMAGE: Error = Error(
    400,
    "Загрузите изображение PNG, JPEG или WebP до 16 мегапикселей без анимации.",
);
fn yes() -> bool {
    true
}
#[derive(Serialize, Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
pub struct Config {
    revision: u64,
    enabled: bool,
    ads: Vec<Ad>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Ad {
    id: String,
    title: String,
    #[serde(default)]
    text: String,
    url: String,
    #[serde(default)]
    image: String,
    #[serde(default)]
    image_width: u32,
    #[serde(default)]
    image_height: u32,
    position: String,
    #[serde(default = "yes")]
    enabled: bool,
}
pub fn safe_url(v: &str) -> bool {
    v.len() <= 2048
        && v.starts_with("https://")
        && !v
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
        && url::Url::parse(v).is_ok_and(|u| {
            u.has_host() && u.port().is_none() && u.username().is_empty() && u.password().is_none()
        })
}
fn esc(v: &str) -> String {
    v.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
fn name_ok(v: &str) -> bool {
    v.strip_suffix(".webp").is_some_and(valid_id)
}
impl Config {
    fn validate(&mut self) -> Result<()> {
        if self.ads.len() > 100 {
            return Err(BAD);
        }
        let mut ids = HashSet::new();
        for a in &mut self.ads {
            for v in [
                &mut a.title,
                &mut a.text,
                &mut a.url,
                &mut a.position,
                &mut a.id,
                &mut a.image,
            ] {
                *v = v.trim().to_owned();
            }
            if !valid_id(&a.id)
                || !ids.insert(&a.id)
                || !(1..=100).contains(&a.title.chars().count())
                || a.text.chars().count() > 280
                || !safe_url(&a.url)
                || !POSITIONS.iter().any(|x| x.0 == a.position)
                || a.image_width > 2400
                || a.image_height > 1600
                || (!a.image.is_empty()
                    && !a.image.strip_prefix("/media/ads/").is_some_and(name_ok))
            {
                return Err(BAD);
            }
        }
        Ok(())
    }
}
pub struct Store {
    dir: PathBuf,
    lock: Mutex<()>,
}
impl Store {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            lock: Mutex::new(()),
        }
    }
    fn file(&self) -> PathBuf {
        self.dir.join("advertisements.json")
    }
    pub fn read(&self) -> Result<Config> {
        let path = self.file();
        let err = Error(503, "Не удалось прочитать рекламу.");
        if !path.try_exists()? {
            return Ok(Config::default());
        }
        if path.is_symlink() || path.metadata()?.len() > 512000 {
            return Err(err);
        }
        let mut c: Config = serde_json::from_slice(&fs::read(path)?).map_err(|_| err)?;
        c.validate().map_err(|_| err)?;
        Ok(c)
    }
    pub fn image_path(&self, name: &str) -> Result<PathBuf> {
        if !name_ok(name) {
            return Err(MISSING);
        }
        let p = self.dir.join("ads").join(name);
        if !p.is_file() || p.is_symlink() {
            return Err(MISSING);
        }
        Ok(p)
    }
    pub fn save(&self, v: Value) -> Result<Config> {
        let mut c: Config = serde_json::from_value(v).map_err(|_| BAD)?;
        c.validate()?;
        let _guard = self.lock.lock().unwrap();
        if c.revision != self.read()?.revision {
            return Err(Error(
                409,
                "Реклама уже изменена. Обновите список перед сохранением.",
            ));
        }
        for a in &mut c.ads {
            (a.image_width, a.image_height) = if a.image.is_empty() {
                (0, 0)
            } else {
                let path = self.image_path(&a.image[11..]).map_err(|_| BAD)?;
                image::image_dimensions(path).map_err(|_| IMAGE)?
            };
        }
        c.revision = c.revision.checked_add(1).ok_or(BAD)?;
        let bytes = serde_json::to_vec_pretty(&c).map_err(|_| BAD)?;
        if bytes.len() > 512000 {
            return Err(BAD);
        }
        atomic(&self.file(), &bytes)?;
        Ok(c)
    }
    pub fn upload(&self, bytes: &[u8]) -> Result<Value> {
        if bytes.is_empty() || bytes.len() > MAX_IMAGE {
            return Err(Error(413, "Размер баннера должен быть не больше 8 МБ."));
        }
        let format = image::guess_format(bytes).map_err(|_| IMAGE)?;
        let cursor = Cursor::new(bytes);
        match format {
            ImageFormat::Jpeg => (),
            ImageFormat::Png
                if !PngDecoder::new(cursor.clone())
                    .map_err(|_| IMAGE)?
                    .is_apng()
                    .map_err(|_| IMAGE)? =>
            {
                ()
            }
            ImageFormat::WebP
                if !WebPDecoder::new(cursor.clone())
                    .map_err(|_| IMAGE)?
                    .has_animation() =>
            {
                ()
            }
            _ => return Err(IMAGE),
        }
        let mut reader = image::ImageReader::with_format(cursor, format);
        let mut limits = image::Limits::default();
        limits.max_alloc = Some(144 * 1024 * 1024);
        reader.limits(limits);
        let mut decoder = reader.into_decoder().map_err(|_| IMAGE)?;
        let (w, h) = decoder.dimensions();
        if u64::from(w) * u64::from(h) > 16000000 {
            return Err(IMAGE);
        }
        let orientation = decoder.orientation().map_err(|_| IMAGE)?;
        let mut img = DynamicImage::from_decoder(decoder).map_err(|_| IMAGE)?;
        img.apply_orientation(orientation);
        let img = if img.width() > 2400 || img.height() > 1600 {
            img.thumbnail(2400, 1600)
        } else {
            img
        };
        let mut buf = Cursor::new(Vec::new());
        img.write_to(&mut buf, ImageFormat::WebP)
            .map_err(|_| IMAGE)?;
        let data = buf.into_inner();
        let _guard = self.lock.lock().unwrap();
        let dir = self.dir.join("ads");
        fs::create_dir_all(&dir)?;
        let (mut count, mut total) = (0, data.len() as u64);
        for file in fs::read_dir(&dir)? {
            let file = file?;
            if file.path().extension().is_some_and(|e| e == "webp") {
                count += 1;
                total += file.metadata()?.len();
            }
        }
        if count >= 1000 || total > 256 * 1024 * 1024 {
            return Err(Error(409, "Хранилище баннеров заполнено."));
        }
        let name = format!("{}.webp", id());
        let mut tmp = tempfile::NamedTempFile::new_in(&dir)?;
        tmp.write_all(&data)?;
        tmp.persist_noclobber(dir.join(&name)).map_err(|_| FAIL)?;
        Ok(json!({"url":format!("/media/ads/{name}"),"width":img.width(),"height":img.height()}))
    }
    pub fn render(&self, lang: &str, position: &str) -> String {
        let Some((_, label)) = LABELS.iter().find(|x| x.0 == lang) else {
            return String::new();
        };
        let Ok(c) = self.read() else {
            return String::new();
        };
        if !c.enabled {
            return String::new();
        }
        let mut items = String::new();
        for a in c.ads.iter().filter(|a| a.enabled && a.position == position) {
            let image = if a.image.is_empty() {
                String::new()
            } else {
                format!(
                    r#"<img src="{}" alt="" width="{}" height="{}" loading="lazy" decoding="async">"#,
                    a.image, a.image_width, a.image_height
                )
            };
            let text = if a.text.is_empty() {
                String::new()
            } else {
                format!("<p>{}</p>", esc(&a.text))
            };
            items.push_str(&format!(r#"<a class="ad-creative" href="{}" target="_blank" rel="sponsored noopener noreferrer">{image}<div><strong>{}</strong>{text}</div></a>"#,esc(&a.url),esc(&a.title)));
        }
        if items.is_empty() {
            return items;
        }
        format!(
            r#"<aside class="ad-slot ad-{position}" aria-label="{label}"><span class="ad-label">{label}</span><div class="ad-creatives">{items}</div></aside>"#
        )
    }
}
