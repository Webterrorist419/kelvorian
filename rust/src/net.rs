use crate::*;
use chrono::{NaiveDateTime, Utc};
use hickory_resolver::{
    config::{NameServerConfigGroup, ResolverConfig, ResolverOpts},
    error::ResolveErrorKind,
    proto::{
        op::ResponseCode,
        rr::{Name, RData, RecordType},
    },
    TokioAsyncResolver,
};
use openssl::{
    asn1::Asn1TimeRef,
    nid::Nid,
    ssl::{SslConnector, SslMethod, SslVerifyMode, SslVersion},
    x509::X509,
};
use std::{net::IpAddr, pin::Pin, str::FromStr, sync::LazyLock};
use tokio::{sync::Semaphore, time::timeout};
const DOMAIN: Error = Error(400, "invalidDomain");
const TIMEOUT: Error = Error(504, "timeout");
const PRIVATE: Error = Error(400, "notPublic");
static EXCLUDED: LazyLock<Vec<ipnet::IpNet>> = LazyLock::new(|| {
    "0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/3 2001::/23 2001:db8::/32 2002::/16 3fff::/20".split_whitespace().map(|n|n.parse().unwrap()).collect()
});
pub fn public(ip: IpAddr) -> bool {
    if let IpAddr::V6(v) = ip {
        if v.segments()[0] >> 13 != 1 {
            return false;
        }
    }
    !EXCLUDED.iter().any(|net| net.contains(&ip))
}
pub fn domain(s: &str, service: bool) -> Result<String> {
    let raw = s.trim().trim_end_matches('.');
    if raw.len() > 253 || raw.is_empty() {
        return Err(DOMAIN);
    }
    let name = idna::domain_to_ascii(raw)
        .map_err(|_| DOMAIN)?
        .to_ascii_lowercase();
    if name.len() > 253
        || !name.contains('.')
        || name.parse::<IpAddr>().is_ok()
        || [
            "localhost",
            ".local",
            ".internal",
            ".lan",
            ".home",
            ".invalid",
            ".test",
            ".onion",
        ]
        .iter()
        .any(|end| name.ends_with(end))
        || name.split('.').any(|p| {
            p.is_empty()
                || p.len() > 63
                || p.starts_with('-')
                || p.ends_with('-')
                || p.bytes()
                    .any(|b| !(b.is_ascii_alphanumeric() || b == b'-' || service && b == b'_'))
        })
    {
        return Err(DOMAIN);
    }
    Ok(name)
}
pub struct Network {
    resolver: TokioAsyncResolver,
    slots: Semaphore,
    mx: Semaphore,
    cache: Mutex<HashMap<String, (Instant, Value)>>,
}
impl Network {
    pub fn new() -> Self {
        let ips: Vec<IpAddr> = env("DNS_NAMESERVERS", "1.1.1.1,8.8.8.8")
            .split(',')
            .map(|s| s.trim().parse().expect("DNS_NAMESERVERS"))
            .collect();
        let mut opts = ResolverOpts::default();
        opts.timeout = Duration::from_secs(2);
        opts.attempts = 2;
        opts.use_hosts_file = false;
        opts.cache_size = 0;
        opts.try_tcp_on_error = true;
        let resolver = TokioAsyncResolver::tokio(
            ResolverConfig::from_parts(
                None,
                vec![],
                NameServerConfigGroup::from_ips_clear(&ips, 53, true),
            ),
            opts,
        );
        Self {
            resolver,
            slots: Semaphore::new(
                env("API_CONCURRENCY", "8")
                    .parse::<usize>()
                    .unwrap_or(8)
                    .clamp(1, 64),
            ),
            mx: Semaphore::new(2),
            cache: Mutex::default(),
        }
    }
    async fn records(
        &self,
        name: &str,
        kind: RecordType,
    ) -> Result<(Vec<hickory_resolver::proto::rr::Record>, &'static str, u32)> {
        let fqdn = format!("{}.", name.trim_end_matches('.'));
        match timeout(Duration::from_secs(4), self.resolver.lookup(fqdn, kind))
            .await
            .map_err(|_| TIMEOUT)?
        {
            Ok(result) => {
                let records: Vec<_> = result
                    .record_iter()
                    .filter(|r| r.record_type() == kind)
                    .cloned()
                    .collect();
                if records.len() > 128
                    || records.iter().map(|r| r.to_string().len()).sum::<usize>() > 24576
                {
                    return Err(FAIL);
                }
                let ttl = records.iter().map(|r| r.ttl()).min().unwrap_or(0);
                let status = if records.is_empty() { "noMX" } else { "ok" };
                Ok((records, status, ttl))
            }
            Err(e) => match e.kind() {
                ResolveErrorKind::NoRecordsFound {
                    response_code,
                    negative_ttl,
                    ..
                } if matches!(
                    response_code,
                    ResponseCode::NXDomain | ResponseCode::NoError
                ) =>
                {
                    Ok((
                        vec![],
                        if *response_code == ResponseCode::NXDomain {
                            "nxdomain"
                        } else {
                            "noMX"
                        },
                        negative_ttl.unwrap_or(0),
                    ))
                }
                ResolveErrorKind::Timeout => Err(TIMEOUT),
                _ => Err(FAIL),
            },
        }
    }
    pub async fn query(
        &self,
        which: &str,
        input: &str,
        kind: &str,
        limits: &Limits,
        ip: &str,
    ) -> Result<Value> {
        if input.is_empty() || input.chars().count() > 253 {
            return Err(INVALID);
        }
        if which == "mx" {
            return self.mail(domain(input, false)?, limits, ip).await;
        }
        let _slot = timeout(Duration::from_millis(100), self.slots.acquire())
            .await
            .map_err(|_| BUSY)?
            .map_err(|_| BUSY)?;
        let result = if which == "ssl" {
            timeout(
                Duration::from_secs(12),
                self.certificate(domain(input, false)?),
            )
            .await
            .map_err(|_| TIMEOUT)??
        } else {
            let kind = kind.to_uppercase();
            if ![
                "A", "AAAA", "CNAME", "MX", "TXT", "NS", "SOA", "CAA", "PTR", "SRV",
            ]
            .contains(&kind.as_str())
            {
                return Err(INVALID);
            }
            let name = if kind == "PTR" {
                if let Ok(ip) = input.trim().parse::<IpAddr>() {
                    if !public(ip) {
                        return Err(PRIVATE);
                    }
                    Name::from(ip).to_string()
                } else {
                    let s = domain(input, true)?;
                    if !s.ends_with(".in-addr.arpa") && !s.ends_with(".ip6.arpa") {
                        return Err(DOMAIN);
                    }
                    s
                }
            } else {
                domain(input, true)?
            };
            let (records, _, _) = self
                .records(&name, RecordType::from_str(&kind).map_err(|_| INVALID)?)
                .await?;
            let data: Vec<_> = records
                .iter()
                .map(|r| {
                    let value = match r.data() {
                        Some(RData::TXT(t)) => t
                            .txt_data()
                            .iter()
                            .map(|s| format!("{:?}", String::from_utf8_lossy(s)))
                            .collect::<Vec<_>>()
                            .join(" "),
                        Some(d) => d.to_string(),
                        None => String::new(),
                    };
                    json!({"name":r.name().to_string(),"type":kind,"ttl":r.ttl(),"value":value})
                })
                .collect();
            json!({"domain":name,"type":kind,"records":data})
        };
        if result.to_string().len() > 32768 {
            return Err(FAIL);
        }
        Ok(result)
    }
    async fn mail(&self, name: String, limits: &Limits, ip: &str) -> Result<Value> {
        if !limits.allow("mx", ip, 10) {
            return Err(BUSY);
        }
        if let Some((until, mut value)) = self.cache.lock().unwrap().get(&name).cloned() {
            if let Some(ttl) = until.checked_duration_since(Instant::now()) {
                value["ttl"] = json!(ttl.as_secs());
                return Ok(value);
            }
        }
        if !limits.allow("mx-all", "global", 120) {
            return Err(BUSY);
        }
        let _permit = timeout(Duration::from_millis(20), self.mx.acquire())
            .await
            .map_err(|_| BUSY)?
            .map_err(|_| BUSY)?;
        let (answer, mut status, ttl) = match self.records(&name, RecordType::MX).await {
            Ok(v) => v,
            Err(Error(504, _)) => (vec![], "mxTimeout", 0),
            Err(Error(502, _)) => (vec![], "servfail", 0),
            Err(e) => return Err(e),
        };
        let mut rows: Vec<_> = answer
            .iter()
            .filter_map(|r| {
                if let Some(RData::MX(m)) = r.data() {
                    let host = m.exchange().to_string();
                    Some((
                        m.preference(),
                        if host == "." {
                            host
                        } else {
                            host.trim_end_matches('.').into()
                        },
                    ))
                } else {
                    None
                }
            })
            .collect();
        rows.sort();
        if rows.iter().any(|v| v.1 == ".") {
            status = if rows.len() == 1 && rows[0].0 == 0 {
                "nullMX"
            } else {
                "invalidMX"
            }
        }
        let ttl = ttl.min(3600);
        let values: Vec<_> = rows
            .iter()
            .map(|(p, h)| json!({"priority":p,"exchange":h}))
            .collect();
        let result = json!({"domain":name,"records":values,"ttl":ttl,"status":status});
        if ttl > 0 {
            let mut cache = self.cache.lock().unwrap();
            cache.retain(|_, (d, _)| *d > Instant::now());
            if cache.len() >= 256 {
                let old = cache.iter().min_by_key(|(_, p)| p.0).unwrap().0.clone();
                cache.remove(&old);
            }
            cache.insert(
                name,
                (
                    Instant::now() + Duration::from_secs(ttl.into()),
                    result.clone(),
                ),
            );
        }
        Ok(result)
    }
    async fn certificate(&self, name: String) -> Result<Value> {
        let (a, b) = tokio::try_join!(
            self.records(&name, RecordType::A),
            self.records(&name, RecordType::AAAA)
        )?;
        let ips: Vec<IpAddr> =
            a.0.iter()
                .chain(&b.0)
                .filter_map(|r| match r.data()? {
                    RData::A(v) => Some(v.0.into()),
                    RData::AAAA(v) => Some(v.0.into()),
                    _ => None,
                })
                .collect();
        if ips.is_empty() {
            return Err(DOMAIN);
        }
        if !ips.iter().all(|ip| public(*ip)) {
            return Err(PRIVATE);
        }
        // Pin the validated address. The name is used only for SNI and SAN matching.
        for ip in ips.into_iter().take(4) {
            if let Ok(Ok((cert, trusted))) = timeout(Duration::from_secs(5), leaf(ip, &name)).await
            {
                return report(&cert, &name, trusted);
            }
        }
        Err(FAIL)
    }
}
async fn leaf(ip: IpAddr, domain: &str) -> Result<(X509, bool)> {
    let mut builder = SslConnector::builder(SslMethod::tls_client()).map_err(|_| FAIL)?;
    builder
        .set_min_proto_version(Some(SslVersion::TLS1_2))
        .map_err(|_| FAIL)?;
    let extra = env("SSL_CA_FILE", "");
    if !extra.is_empty() {
        builder.set_ca_file(extra).map_err(|_| FAIL)?
    }
    // Diagnostic handshake only. Retain the validation result, even for an expired leaf.
    let trusted = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
    let verdict = trusted.clone();
    builder.set_verify_callback(SslVerifyMode::PEER, move |ok, _| {
        if !ok {
            verdict.store(false, std::sync::atomic::Ordering::Relaxed)
        }
        true
    });
    let mut conf = builder.build().configure().map_err(|_| FAIL)?;
    conf.set_verify_hostname(false);
    let ssl = conf.into_ssl(domain).map_err(|_| FAIL)?;
    let socket = tokio::net::TcpStream::connect((ip, 443)).await?;
    let mut stream = tokio_openssl::SslStream::new(ssl, socket).map_err(|_| FAIL)?;
    Pin::new(&mut stream).connect().await.map_err(|_| FAIL)?;
    let cert = stream.ssl().peer_certificate().ok_or(FAIL)?;
    if cert.to_der().map_err(|_| FAIL)?.len() > 65536 {
        return Err(FAIL);
    }
    Ok((
        cert,
        trusted.load(std::sync::atomic::Ordering::Relaxed)
            && stream.ssl().verify_result() == openssl::x509::X509VerifyResult::OK,
    ))
}
fn report(cert: &X509, name: &str, trusted: bool) -> Result<Value> {
    let time = |v: &Asn1TimeRef| {
        NaiveDateTime::parse_from_str(&v.to_string(), "%b %e %T %Y GMT")
            .map(|d| d.and_utc())
            .map_err(|_| FAIL)
    };
    let issued = time(cert.not_before())?;
    let expires = time(cert.not_after())?;
    let now = Utc::now();
    let cn = cert
        .subject_name()
        .entries_by_nid(Nid::COMMONNAME)
        .next()
        .and_then(|e| e.data().to_string().ok());
    let issuer = cert
        .issuer_name()
        .entries()
        .map(|e| {
            format!(
                "{}={}",
                e.object().nid().short_name().unwrap_or("OID"),
                e.data().to_string().unwrap_or_default()
            )
        })
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join(",");
    let san = cert.subject_alt_names();
    let mut dns = vec![];
    let mut ips = vec![];
    if let Some(names) = &san {
        for n in names {
            if let Some(v) = n.dnsname() {
                dns.push(v.to_string())
            }
            if let Some(v) = n.ipaddress() {
                if let Ok(bytes) = <[u8; 4]>::try_from(v) {
                    ips.push(IpAddr::from(bytes).to_string())
                } else if let Ok(bytes) = <[u8; 16]>::try_from(v) {
                    ips.push(IpAddr::from(bytes).to_string())
                }
            }
        }
    }
    let matched = if san.is_some() {
        dns.iter().any(|s| matches_name(name, s))
    } else {
        cn.as_ref().is_some_and(|s| matches_name(name, s))
    };
    let subject = cn
        .or_else(|| dns.first().cloned())
        .unwrap_or_else(|| name.into());
    dns.extend(ips);
    Ok(
        json!({"domain":name,"subject":subject,"issuer":issuer,"issued":issued.to_rfc3339(),"expires":expires.to_rfc3339(),"days_remaining":(expires-now).num_seconds().div_euclid(86400),"alternative_names":dns,"hostname_match":matched,"chain_trusted":trusted,"valid":trusted&&matched&&issued<=now&&now<=expires}),
    )
}
pub fn matches_name(host: &str, pattern: &str) -> bool {
    let pat = pattern.trim_end_matches('.').to_ascii_lowercase();
    pat.eq_ignore_ascii_case(host)
        || pat.strip_prefix("*.").is_some_and(|p| {
            p.contains('.') && !p.contains('*') && host.split_once('.').is_some_and(|(_, d)| d == p)
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_local_and_transition_addresses() {
        for ip in [
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "224.0.0.1",
            "192.0.2.1",
            "::1",
            "::",
            "fc00::1",
            "fe80::1",
            "ff02::1",
            "::ffff:127.0.0.1",
            "2002:7f00:1::1",
        ] {
            assert!(!public(ip.parse().unwrap()), "{ip}")
        }
        for ip in ["1.1.1.1", "2606:4700:4700::1111"] {
            assert!(public(ip.parse().unwrap()))
        }
    }
    #[test]
    fn names() {
        for s in [
            "localhost",
            "a.local",
            "a.internal",
            "127.0.0.1",
            "2130706433",
            "https://example.com",
            "user@example.com",
            "example.com:443",
            "example.com/path",
            "-a.example.com",
            "a..com",
            "a.com%00",
        ] {
            assert!(domain(s, false).is_err(), "{s}")
        }
        assert_eq!(
            domain("Пример.рф.", false).unwrap(),
            "xn--e1afmkfd.xn--p1ai"
        );
        assert!(domain("_sip._tcp.example.com", true).is_ok());
        assert!(matches_name("www.example.com", "*.example.com"));
        assert!(!matches_name("deep.www.example.com", "*.example.com"));
        assert!(!matches_name("example.com", "*.com"));
    }
}
