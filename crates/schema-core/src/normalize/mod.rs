use serde_json::Value;
use url::Url;

use crate::domain::{AllowedHost, CoreError, NormalizedUrl};

/// Normalizes a URL, resolving relative `/path` against `base_host` if provided,
/// stripping `utm_*` and tracking parameters while preserving pagination parameters.
pub fn normalize_url_with_base(
    raw: &str,
    base_host: Option<&AllowedHost>,
) -> Result<NormalizedUrl, CoreError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(CoreError::InvalidUrl("empty URL".to_string()));
    }

    let lower_prefix = trimmed
        .get(..8)
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();

    if lower_prefix.starts_with("http://") || lower_prefix.starts_with("https://") {
        NormalizedUrl::try_new(trimmed)
    } else if trimmed.starts_with('/') {
        let host = base_host.ok_or_else(|| {
            CoreError::InvalidUrl(format!("relative URL '{trimmed}' requires base_host"))
        })?;
        let base = Url::parse(&format!("https://{}", host.as_ref()))
            .map_err(|e| CoreError::InvalidUrl(e.to_string()))?;
        let joined = base
            .join(trimmed)
            .map_err(|e| CoreError::InvalidUrl(e.to_string()))?;
        NormalizedUrl::try_new(joined.as_str())
    } else {
        Err(CoreError::InvalidUrl(format!(
            "unsupported URL format: '{trimmed}'"
        )))
    }
}

/// Result of parsing a price value without silently guessing ambiguous separators.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum PriceParseResult {
    Valid(f64),
    Ambiguous,
    AmbiguousDot(f64),
    Invalid,
}

/// Normalizes an international phone number to E.164 (`+` followed by 7..=15 digits).
/// Numbers without a leading `+` are NOT modified to avoid inventing a wrong country code.
pub fn normalize_phone_e164(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || !trimmed.starts_with('+') {
        return None;
    }
    let digits: String = trimmed.chars().filter(|c| c.is_ascii_digit()).collect();
    if (7..=15).contains(&digits.len()) {
        Some(format!("+{digits}"))
    } else {
        None
    }
}

/// Parses a finite numeric price from JSON `Number` or `String`, flagging ambiguous comma formats
/// (such as `"1,299"` with exactly 3 digits after a single comma).
pub fn parse_price(val: &Value) -> PriceParseResult {
    match val {
        Value::Number(n) => match n.as_f64().filter(|p| p.is_finite()) {
            Some(p) => PriceParseResult::Valid(p),
            None => PriceParseResult::Invalid,
        },
        Value::String(s) => {
            let cleaned = s.trim().replace([' ', '\u{00a0}'], "");
            if cleaned.is_empty() {
                return PriceParseResult::Invalid;
            }
            let has_comma = cleaned.contains(',');
            let has_dot = cleaned.contains('.');

            let normalized = if has_comma && has_dot {
                let last_comma = cleaned.rfind(',').unwrap_or(0);
                let last_dot = cleaned.rfind('.').unwrap_or(0);
                if last_dot > last_comma {
                    // US/UK style: 1,299.00
                    if cleaned.matches('.').count() != 1 {
                        return PriceParseResult::Invalid;
                    }
                    cleaned.replace(',', "")
                } else {
                    // EU style: 1.299,50
                    if cleaned.matches(',').count() != 1 {
                        return PriceParseResult::Invalid;
                    }
                    cleaned.replace('.', "").replace(',', ".")
                }
            } else if has_comma {
                let comma_count = cleaned.matches(',').count();
                if comma_count == 1 {
                    let after = cleaned.split_once(',').map(|(_, r)| r).unwrap_or("");
                    let digits_only =
                        !after.is_empty() && after.bytes().all(|b| b.is_ascii_digit());
                    if !digits_only {
                        return PriceParseResult::Invalid;
                    }
                    if after.len() == 3 {
                        return PriceParseResult::Ambiguous;
                    }
                    if after.len() == 1 || after.len() == 2 {
                        cleaned.replace(',', ".")
                    } else {
                        return PriceParseResult::Invalid;
                    }
                } else {
                    let mut parts = cleaned.split(',');
                    let first = parts.next().unwrap_or("");
                    let valid_groups = !first.is_empty()
                        && first.bytes().all(|b| b.is_ascii_digit() || b == b'-')
                        && parts.all(|p| p.len() == 3 && p.bytes().all(|b| b.is_ascii_digit()));
                    if !valid_groups {
                        return PriceParseResult::Invalid;
                    }
                    cleaned.replace(',', "")
                }
            } else {
                cleaned
            };

            match normalized.parse::<f64>() {
                Ok(p) if p.is_finite() => {
                    if !has_comma && has_dot && normalized.matches('.').count() == 1 {
                        if let Some((int_part, frac_part)) = normalized.split_once('.') {
                            let clean_int = int_part.strip_prefix('-').unwrap_or(int_part);
                            let int_is_nonzero = !clean_int.is_empty()
                                && clean_int.len() <= 3
                                && clean_int.bytes().all(|b| b.is_ascii_digit())
                                && !clean_int.bytes().all(|b| b == b'0');
                            let frac_is_three_digits = frac_part.len() == 3
                                && frac_part.bytes().all(|b| b.is_ascii_digit());
                            if int_is_nonzero && frac_is_three_digits {
                                return PriceParseResult::AmbiguousDot(p);
                            }
                        }
                    }
                    PriceParseResult::Valid(p)
                }
                _ => PriceParseResult::Invalid,
            }
        }
        _ => PriceParseResult::Invalid,
    }
}

/// Parses a finite numeric price from JSON `Number` or `String`.
pub fn normalize_price(val: &Value) -> Option<f64> {
    match parse_price(val) {
        PriceParseResult::Valid(p) => Some(p),
        PriceParseResult::Ambiguous
        | PriceParseResult::AmbiguousDot(_)
        | PriceParseResult::Invalid => None,
    }
}

/// Canonical Schema.org `ItemAvailability` enumeration values.
pub const VALID_ITEM_AVAILABILITY: &[&str] = &[
    "BackOrder",
    "Discontinued",
    "InStock",
    "InStoreOnly",
    "LimitedAvailability",
    "MadeToOrder",
    "OnlineOnly",
    "OutOfStock",
    "PreOrder",
    "PreSale",
    "Reserved",
    "SoldOut",
];

/// Returns `true` if `raw` is a valid Schema.org `ItemAvailability` value
/// (either short form like `"InStock"` or full `http(s)://schema.org/InStock`).
pub fn is_valid_item_availability(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }
    let candidate = if let Some(rest) = trimmed.strip_prefix("https://schema.org/") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("http://schema.org/") {
        rest
    } else if let Some((scheme_host, rest)) = trimmed.split_once("schema.org/") {
        let lower_prefix = scheme_host.to_ascii_lowercase();
        if lower_prefix == "https://" || lower_prefix == "http://" {
            rest
        } else {
            trimmed
        }
    } else {
        trimmed
    };
    VALID_ITEM_AVAILABILITY.contains(&candidate)
}

/// Normalizes currency code to uppercase 3-letter ISO 4217.
pub fn normalize_currency_iso4217(raw: &str) -> Option<String> {
    let trimmed = raw.trim().to_ascii_uppercase();
    if trimmed.len() == 3 && trimmed.chars().all(|c| c.is_ascii_alphabetic()) {
        Some(trimmed)
    } else {
        None
    }
}

/// Validates and normalizes basic ISO 8601 date (`YYYY-MM-DD` or `YYYY-MM-DDTHH:MM:SS...`).
pub fn normalize_date_iso8601(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.len() < 10 {
        return None;
    }
    let bytes = s.as_bytes();
    let is_date = bytes[0..4].iter().all(|b| b.is_ascii_digit())
        && bytes[4] == b'-'
        && bytes[5..7].iter().all(|b| b.is_ascii_digit())
        && bytes[7] == b'-'
        && bytes[8..10].iter().all(|b| b.is_ascii_digit());
    if !is_date {
        return None;
    }
    let month: u8 = s[5..7].parse().ok()?;
    let day: u8 = s[8..10].parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    if s.len() == 10 || bytes[10] == b'T' || bytes[10] == b' ' {
        Some(if s.len() > 10 && bytes[10] == b' ' {
            let mut normalized = s.to_string();
            normalized.replace_range(10..11, "T");
            normalized
        } else {
            s.to_string()
        })
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phone_e164_normalizes_only_with_leading_plus() {
        assert_eq!(
            normalize_phone_e164("+38 (050) 123-45-67"),
            Some("+380501234567".to_string())
        );
        assert_eq!(
            normalize_phone_e164("+1 (312) 555-0123"),
            Some("+13125550123".to_string())
        );
        assert_eq!(
            normalize_phone_e164("+1234567"),
            Some("+1234567".to_string())
        );
        assert_eq!(
            normalize_phone_e164("+123456789012345"),
            Some("+123456789012345".to_string())
        );
        assert_eq!(normalize_phone_e164("(312) 555-0123"), None);
        assert_eq!(normalize_phone_e164("380501234567"), None);
        assert_eq!(normalize_phone_e164("1234567"), None);
        assert_eq!(normalize_phone_e164("+123456"), None);
        assert_eq!(normalize_phone_e164("+1234567890123456"), None);
        assert_eq!(normalize_phone_e164(""), None);
    }

    #[test]
    fn price_normalizes_and_detects_ambiguous_commas() {
        assert_eq!(normalize_price(&serde_json::json!(0)), Some(0.0));
        assert_eq!(normalize_price(&serde_json::json!("0.00")), Some(0.0));
        assert_eq!(
            normalize_price(&serde_json::json!("1 299,50")),
            Some(1299.5)
        );
        assert_eq!(
            normalize_price(&serde_json::json!("1,299.00")),
            Some(1299.0)
        );
        assert_eq!(
            normalize_price(&serde_json::json!("1.299,50")),
            Some(1299.5)
        );
        assert_eq!(
            parse_price(&serde_json::json!("1,299")),
            PriceParseResult::Ambiguous
        );
        assert_eq!(
            parse_price(&serde_json::json!("1.299")),
            PriceParseResult::AmbiguousDot(1.299)
        );
        assert_eq!(normalize_price(&serde_json::json!("1.299")), None);
        assert_eq!(
            parse_price(&serde_json::json!("0.125")),
            PriceParseResult::Valid(0.125)
        );
        assert_eq!(normalize_price(&serde_json::json!("1,299")), None);
        assert_eq!(
            parse_price(&serde_json::json!("1,299,000")),
            PriceParseResult::Valid(1_299_000.0)
        );
        assert_eq!(normalize_price(&serde_json::json!(-5)), Some(-5.0));
        assert_eq!(normalize_price(&serde_json::json!("NaN")), None);
        assert_eq!(normalize_price(&serde_json::json!("Infinity")), None);
        assert_eq!(normalize_price(&serde_json::json!("-Infinity")), None);
        assert_eq!(normalize_price(&serde_json::json!("inf")), None);
        assert_eq!(normalize_price(&serde_json::json!("abc")), None);
    }

    #[test]
    fn currency_iso4217_validates_three_alpha() {
        assert_eq!(normalize_currency_iso4217(" usd "), Some("USD".to_string()));
        assert_eq!(normalize_currency_iso4217("US"), None);
        assert_eq!(normalize_currency_iso4217("123"), None);
        assert_eq!(normalize_currency_iso4217("US1"), None);
    }

    #[test]
    fn item_availability_accepts_short_and_schema_org_url() {
        assert!(is_valid_item_availability("InStock"));
        assert!(is_valid_item_availability("https://schema.org/InStock"));
        assert!(is_valid_item_availability("http://schema.org/OutOfStock"));
        assert!(is_valid_item_availability("PreOrder"));
        assert!(!is_valid_item_availability("в наличии"));
        assert!(!is_valid_item_availability("in_stock"));
        assert!(!is_valid_item_availability(""));
        assert!(!is_valid_item_availability("https://example.com/InStock"));
    }

    #[test]
    fn date_iso8601_validates_and_normalizes_space_separator() {
        assert_eq!(
            normalize_date_iso8601("2026-12-11"),
            Some("2026-12-11".to_string())
        );
        assert_eq!(
            normalize_date_iso8601("2026-12-11 14:30:00Z"),
            Some("2026-12-11T14:30:00Z".to_string())
        );
        assert_eq!(
            normalize_date_iso8601("2026-12-11T14:30:00+02:00"),
            Some("2026-12-11T14:30:00+02:00".to_string())
        );
        assert_eq!(normalize_date_iso8601("2026-13-11"), None);
        assert_eq!(normalize_date_iso8601("2026-00-11"), None);
        assert_eq!(normalize_date_iso8601("2026-12-32"), None);
        assert_eq!(normalize_date_iso8601("2026/12/11"), None);
        assert_eq!(normalize_date_iso8601("2026-12-1"), None);
        assert_eq!(normalize_date_iso8601("2026-12-11X14:00"), None);
        assert_eq!(normalize_date_iso8601("abcd-12-11"), None);
        assert_eq!(normalize_date_iso8601("2026-ab-11"), None);
        assert_eq!(normalize_date_iso8601("2026-12-ab"), None);
        assert_eq!(normalize_date_iso8601("2026.12-11"), None);
        assert_eq!(normalize_date_iso8601("2026-12.11"), None);
    }
}
