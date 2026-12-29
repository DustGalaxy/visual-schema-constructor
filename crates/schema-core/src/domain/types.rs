use nutype::nutype;
use serde::{Deserialize, Serialize};
use url::Url;

use super::error::CoreError;

const TRACKING_EXACT: &[&str] = &["fbclid", "gclid", "yclid", "_openstat", "mc_cid", "mc_eid"];

fn sanitize_url(raw: String) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }

    let Ok(mut parsed) = Url::parse(trimmed) else {
        return trimmed.to_string();
    };

    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return trimmed.to_string();
    }

    if let Some(host) = parsed.host_str() {
        let lower_host = host.to_ascii_lowercase();
        let _ = parsed.set_host(Some(&lower_host));
    }

    let path = parsed.path();
    if path.contains("//") {
        let mut collapsed = String::with_capacity(path.len());
        let mut prev_slash = false;
        for ch in path.chars() {
            if ch == '/' {
                if !prev_slash {
                    collapsed.push('/');
                    prev_slash = true;
                }
            } else {
                collapsed.push(ch);
                prev_slash = false;
            }
        }
        parsed.set_path(&collapsed);
    }

    let mut kept_pairs: Vec<(String, String)> = parsed
        .query_pairs()
        .filter(|(k, _)| {
            let lk = k.to_ascii_lowercase();
            !lk.starts_with("utm_") && !TRACKING_EXACT.contains(&lk.as_str())
        })
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();

    kept_pairs.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));

    if kept_pairs.is_empty() {
        parsed.set_query(None);
    } else {
        let mut ser = url::form_urlencoded::Serializer::new(String::new());
        for (k, v) in &kept_pairs {
            ser.append_pair(k, v);
        }
        let q = ser.finish();
        parsed.set_query(Some(&q));
    }

    parsed.to_string()
}

fn validate_url(s: &str) -> Result<(), CoreError> {
    if s.is_empty() {
        return Err(CoreError::InvalidUrl("empty URL".to_string()));
    }
    let parsed = Url::parse(s).map_err(|e| CoreError::InvalidUrl(e.to_string()))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(CoreError::InvalidUrl(format!(
            "unsupported scheme '{}'",
            parsed.scheme()
        )));
    }
    if parsed.host_str().map(str::is_empty).unwrap_or(true) {
        return Err(CoreError::InvalidUrl("URL must have a host".to_string()));
    }
    Ok(())
}

#[nutype(
    sanitize(with = sanitize_url),
    validate(with = validate_url, error = CoreError),
    derive(Debug, Clone, PartialEq, Eq, Hash, AsRef, Serialize, Deserialize)
)]
pub struct NormalizedUrl(String);

fn is_valid_hostname(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 253
        && !s.contains("://")
        && !s.contains('/')
        && !s.contains(':')
        && !s.chars().any(char::is_whitespace)
        && s.split('.').all(|label| {
            !label.is_empty() && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
}

#[nutype(
    sanitize(trim, lowercase),
    validate(predicate = is_valid_hostname),
    derive(Debug, Clone, PartialEq, Eq, Hash, AsRef, Serialize, Deserialize)
)]
pub struct AllowedHost(String);

fn is_valid_locale(s: &str) -> bool {
    let mut parts = s.split('-');
    let Some(lang) = parts.next() else {
        return false;
    };
    let lang_ok = (2..=3).contains(&lang.len()) && lang.chars().all(|c| c.is_ascii_alphabetic());
    if !lang_ok {
        return false;
    }
    match (parts.next(), parts.next()) {
        (None, None) => true,
        (Some(region), None) => {
            (2..=4).contains(&region.len()) && region.chars().all(|c| c.is_ascii_alphanumeric())
        }
        _ => false,
    }
}

#[nutype(
    sanitize(trim),
    validate(predicate = is_valid_locale),
    derive(Debug, Clone, PartialEq, Eq, Hash, AsRef, Serialize, Deserialize)
)]
pub struct LocaleCode(String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SourceId {
    Wp { object_type: String, id: u64 },
    Url(NormalizedUrl),
}

/// Guaranteed XSS-safe `<script type="application/ld+json">...</script>` wrapper.
/// Cannot be constructed outside `schema-core` without passing escaping verification.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
pub struct SafeScriptTag(String);

impl SafeScriptTag {
    pub(crate) fn new_verified(escaped_json: &str) -> Result<Self, CoreError> {
        let lower = escaped_json.to_ascii_lowercase();
        if lower.contains("</script")
            || escaped_json.contains("<!--")
            || escaped_json.contains("]]>")
            || escaped_json.contains('\u{2028}')
            || escaped_json.contains('\u{2029}')
        {
            return Err(CoreError::UnsafeScript(
                "unescaped HTML/JS break sequence detected in JSON-LD body".to_string(),
            ));
        }

        Ok(Self(format!(
            "<script type=\"application/ld+json\">\n{escaped_json}\n</script>"
        )))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn into_inner(self) -> String {
        self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_script_tag_rejects_every_break_sequence() {
        for bad in [
            "{\"a\":\"</script>\"}",
            "{\"a\":\"</ScRiPt>\"}",
            "{\"a\":\"<!--\"}",
            "{\"a\":\"]]> \"}",
            "{\"a\":\"\u{2028}\"}",
            "{\"a\":\"\u{2029}\"}",
        ] {
            assert!(
                SafeScriptTag::new_verified(bad).is_err(),
                "expected error for {bad:?}"
            );
        }

        let ok = SafeScriptTag::new_verified("{\"@context\":\"https://schema.org\"}").unwrap();
        assert_eq!(
            ok.clone().into_inner(),
            "<script type=\"application/ld+json\">\n{\"@context\":\"https://schema.org\"}\n</script>"
        );
    }

    #[test]
    fn normalized_url_validates_and_sanitizes() {
        assert!(NormalizedUrl::try_new("").is_err());
        assert!(NormalizedUrl::try_new("ftp://example.com").is_err());
        assert!(NormalizedUrl::try_new("not-a-url").is_err());
        assert!(NormalizedUrl::try_new("http://").is_err());

        let u = NormalizedUrl::try_new("HTTP://Example.COM/a?utm_source=x&page=2").unwrap();
        assert_eq!(u.as_ref(), "http://example.com/a?page=2");

        let frag = NormalizedUrl::try_new("https://example.com//#organization").unwrap();
        assert_eq!(frag.as_ref(), "https://example.com/#organization");

        let root = NormalizedUrl::try_new("https://example.com//").unwrap();
        assert_eq!(root.as_ref(), "https://example.com/");

        let asset =
            NormalizedUrl::try_new("https://example.com//assets///logo.png?utm_source=x").unwrap();
        assert_eq!(asset.as_ref(), "https://example.com/assets/logo.png");
    }

    #[test]
    fn allowed_host_validates_hostnames() {
        assert!(AllowedHost::try_new("").is_err());
        assert!(AllowedHost::try_new("a..b").is_err());
        assert!(AllowedHost::try_new("bad_host.com").is_err());
        assert!(AllowedHost::try_new("a b.com").is_err());
        let too_long = "a".repeat(254);
        assert!(AllowedHost::try_new(too_long).is_err());

        let h = AllowedHost::try_new(" sub-1.Example.COM ").unwrap();
        assert_eq!(h.as_ref(), "sub-1.example.com");
    }

    #[test]
    fn locale_code_validates_bcp47_subset() {
        assert!(LocaleCode::try_new("en").is_ok());
        assert!(LocaleCode::try_new("uk").is_ok());
        assert!(LocaleCode::try_new("en-US").is_ok());
        assert!(LocaleCode::try_new("zh-Hant").is_ok());

        assert!(LocaleCode::try_new("").is_err());
        assert!(LocaleCode::try_new("e").is_err());
        assert!(LocaleCode::try_new("english").is_err());
        assert!(LocaleCode::try_new("en-12345").is_err());
        assert!(LocaleCode::try_new("en-US-extra").is_err());
    }
}
