use std::collections::{HashMap, HashSet};

use serde_json::{Map, Value};

use crate::domain::{
    Diagnostic, GateLayer, GateStatus, NormalizedUrl, RuleSet, SchemaVocab, Severity,
};
use crate::merge::MergedGraph;
use crate::normalize::{
    is_valid_item_availability, normalize_currency_iso4217, parse_price, PriceParseResult,
};

/// Typestate stage 3: graph that passed Schema Core, Rich Results, and Security/Sanity gates
/// (either `Pass` or `Warning`, never `Error`).
#[derive(Debug, Clone)]
pub struct ValidatedGraph {
    compiled_jsonld: Value,
    status: GateStatus,
    diagnostics: Vec<Diagnostic>,
}

impl ValidatedGraph {
    pub fn compiled_jsonld(&self) -> &Value {
        &self.compiled_jsonld
    }

    pub fn status(&self) -> GateStatus {
        self.status
    }

    pub fn diagnostics(&self) -> &[Diagnostic] {
        &self.diagnostics
    }

    pub fn into_parts(self) -> (Value, GateStatus, Vec<Diagnostic>) {
        (self.compiled_jsonld, self.status, self.diagnostics)
    }
}

#[derive(Debug, Clone)]
pub enum ValidationOutcome {
    Passed(ValidatedGraph),
    Blocked {
        compiled_jsonld: Value,
        diagnostics: Vec<Diagnostic>,
    },
}

impl MergedGraph {
    /// Transitions `MergedGraph` -> `ValidationOutcome` (`ValidatedGraph` or `Blocked`).
    pub fn validate(self, vocab: &SchemaVocab, rules: &RuleSet) -> ValidationOutcome {
        let (doc, compile_diags, previous_price, previous_prices) = self.into_parts_with_prices();
        let (status, diagnostics) = validate_graph(
            &doc,
            vocab,
            rules,
            previous_price,
            &previous_prices,
            compile_diags,
        );
        match status {
            GateStatus::Error => ValidationOutcome::Blocked {
                compiled_jsonld: doc,
                diagnostics,
            },
            GateStatus::Pass | GateStatus::Warning => ValidationOutcome::Passed(ValidatedGraph {
                compiled_jsonld: doc,
                status,
                diagnostics,
            }),
        }
    }
}

fn validate_graph(
    doc: &Value,
    vocab: &SchemaVocab,
    rules: &RuleSet,
    previous_price: Option<f64>,
    previous_prices: &HashMap<String, f64>,
    extra_diagnostics: Vec<Diagnostic>,
) -> (GateStatus, Vec<Diagnostic>) {
    let mut diagnostics = extra_diagnostics;

    let nodes = doc
        .get("@graph")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let mut defined_ids: HashSet<String> = HashSet::new();
    for node in nodes {
        collect_defined_ids(node, &mut defined_ids);
    }

    for node in nodes {
        let Some(obj) = node.as_object() else {
            diagnostics.push(Diagnostic {
                layer: GateLayer::SchemaCore,
                severity: Severity::Error,
                code: "INVALID_NODE".to_string(),
                node_id: None,
                field: None,
                message: "Each @graph entry must be a JSON object".to_string(),
            });
            continue;
        };

        let node_id = obj
            .get("@id")
            .and_then(Value::as_str)
            .map(ToString::to_string);

        let types = extract_types(obj.get("@type"));
        if node_id.is_none() && !types.is_empty() {
            diagnostics.push(Diagnostic {
                layer: GateLayer::SchemaCore,
                severity: Severity::Warning,
                code: "MISSING_NODE_ID".to_string(),
                node_id: None,
                field: Some("@id".to_string()),
                message: format!(
                    "Block ({}) has no @id and cannot be referenced by other nodes",
                    types.join(", ")
                ),
            });
        }
        if types.is_empty() {
            diagnostics.push(Diagnostic {
                layer: GateLayer::SchemaCore,
                severity: Severity::Error,
                code: "MISSING_TYPE".to_string(),
                node_id: node_id.clone(),
                field: Some("@type".to_string()),
                message: "Node is missing @type".to_string(),
            });
        } else {
            for ty in &types {
                if !vocab.is_known_type(ty) {
                    diagnostics.push(Diagnostic {
                        layer: GateLayer::SchemaCore,
                        severity: Severity::Error,
                        code: "UNKNOWN_TYPE".to_string(),
                        node_id: node_id.clone(),
                        field: Some("@type".to_string()),
                        message: format!("Unknown schema.org type '{ty}'"),
                    });
                }
            }

            for (key, val) in obj {
                if key.starts_with('@') {
                    continue;
                }
                let allowed = types
                    .iter()
                    .any(|ty| vocab.is_property_allowed_for_type(key, ty));
                if !allowed {
                    diagnostics.push(Diagnostic {
                        layer: GateLayer::SchemaCore,
                        severity: Severity::Error,
                        code: "DISALLOWED_PROPERTY".to_string(),
                        node_id: node_id.clone(),
                        field: Some(key.clone()),
                        message: format!("Property '{key}' is not allowed for @type {:?}", types),
                    });
                }
                validate_nested_object(
                    val,
                    vocab,
                    rules,
                    &node_id,
                    &types,
                    Some(key.as_str()),
                    &defined_ids,
                    &mut diagnostics,
                );
            }
        }

        check_type_rules(
            obj,
            &types,
            vocab,
            rules,
            &node_id,
            false,
            &[],
            None,
            &mut diagnostics,
        );

        let node_prev_price = if !previous_prices.is_empty() {
            node_id
                .as_deref()
                .and_then(|id| previous_prices.get(id).copied())
        } else {
            previous_price
        };
        check_price_sanity(node, &node_id, node_prev_price, &mut diagnostics);
        check_rating_sanity(node, vocab, &node_id, &mut diagnostics);
        check_value_formats(node, vocab, &node_id, &mut diagnostics);
    }

    (compute_status(&diagnostics), diagnostics)
}

fn collect_defined_ids(val: &Value, out: &mut HashSet<String>) {
    match val {
        Value::Object(obj) => {
            if let Some(id) = obj.get("@id").and_then(Value::as_str) {
                if obj.contains_key("@type") {
                    out.insert(id.to_string());
                }
            }
            for child in obj.values() {
                collect_defined_ids(child, out);
            }
        }
        Value::Array(arr) => {
            for item in arr {
                collect_defined_ids(item, out);
            }
        }
        _ => {}
    }
}

fn is_strict_nested_rule_type(
    ty: &str,
    vocab: &SchemaVocab,
    parent_types: &[String],
    parent_field: Option<&str>,
) -> bool {
    if vocab.is_subtype_of(ty, "Rating") {
        return true;
    }
    if vocab.is_subtype_of(ty, "Offer") || vocab.is_subtype_of(ty, "AggregateOffer") {
        return parent_field == Some("offers")
            && parent_types
                .iter()
                .any(|pt| vocab.is_subtype_of(pt, "Product"));
    }
    false
}

fn price_spec_has_price(val: &Value) -> bool {
    match val {
        Value::Object(obj) => {
            obj.contains_key("price")
                || obj.contains_key("minPrice")
                || obj.contains_key("maxPrice")
        }
        Value::Array(arr) => arr.iter().any(price_spec_has_price),
        _ => false,
    }
}

#[allow(clippy::too_many_arguments)]
fn check_type_rules(
    obj: &Map<String, Value>,
    types: &[String],
    vocab: &SchemaVocab,
    rules: &RuleSet,
    node_id: &Option<String>,
    is_nested: bool,
    parent_types: &[String],
    parent_field: Option<&str>,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let mut matched_rule_keys: HashSet<&str> = HashSet::new();

    for ty in types {
        let Some((rule_key, rule)) = rules.find_nearest_rule(ty, vocab) else {
            continue;
        };
        if !matched_rule_keys.insert(rule_key) {
            continue;
        }

        // Service catalog Offers (`itemOffered` outside Product.offers) do not require a price.
        let is_catalog_offer = is_nested
            && rule_key == "Offer"
            && obj.contains_key("itemOffered")
            && !is_strict_nested_rule_type(ty, vocab, parent_types, parent_field);
        if is_catalog_offer {
            continue;
        }

        let is_structure = rule.kind == "schema_structure";
        let layer = if is_structure {
            GateLayer::SchemaCore
        } else {
            GateLayer::RichResults
        };
        let label = if is_structure {
            "Schema.org"
        } else {
            "Google Rich Results"
        };

        let required_severity =
            if is_nested && !is_strict_nested_rule_type(ty, vocab, parent_types, parent_field) {
                Severity::Warning
            } else {
                Severity::Error
            };
        let verb = if required_severity == Severity::Error {
            "requires"
        } else {
            "recommends"
        };
        let type_desc = if is_nested {
            format!("nested type '{ty}'")
        } else {
            format!("type '{ty}'")
        };

        for req in &rule.required {
            if !obj.contains_key(req) {
                diagnostics.push(Diagnostic {
                    layer,
                    severity: required_severity,
                    code: "RR_MISSING_REQUIRED".to_string(),
                    node_id: node_id.clone(),
                    field: Some(req.clone()),
                    message: format!("{label} {verb} '{req}' for {type_desc}"),
                });
            }
        }

        for group in &rule.required_any_of {
            if !group.is_empty() && !group.iter().any(|field| obj.contains_key(field)) {
                diagnostics.push(Diagnostic {
                    layer,
                    severity: required_severity,
                    code: "RR_MISSING_REQUIRED".to_string(),
                    node_id: node_id.clone(),
                    field: group.first().cloned(),
                    message: format!(
                        "{label} {verb} at least one of [{}] for {type_desc}",
                        group.join(", ")
                    ),
                });
            }
        }

        // For Offer, if priceSpecification is used instead of price, ensure it carries a price value.
        if rule_key == "Offer" && !obj.contains_key("price") {
            if let Some(spec) = obj.get("priceSpecification") {
                if !price_spec_has_price(spec) {
                    diagnostics.push(Diagnostic {
                        layer,
                        severity: required_severity,
                        code: "RR_MISSING_REQUIRED".to_string(),
                        node_id: node_id.clone(),
                        field: Some("price".to_string()),
                        message: format!(
                            "{label} {verb} 'price' (or priceSpecification.price) for {type_desc}"
                        ),
                    });
                }
            }
        }

        for rec in &rule.recommended {
            if !obj.contains_key(rec) {
                diagnostics.push(Diagnostic {
                    layer,
                    severity: Severity::Warning,
                    code: "RR_MISSING_RECOMMENDED".to_string(),
                    node_id: node_id.clone(),
                    field: Some(rec.clone()),
                    message: format!("{label} recommends '{rec}' for type '{ty}'"),
                });
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn validate_nested_object(
    val: &Value,
    vocab: &SchemaVocab,
    rules: &RuleSet,
    parent_node_id: &Option<String>,
    parent_types: &[String],
    parent_field: Option<&str>,
    defined_ids: &HashSet<String>,
    diagnostics: &mut Vec<Diagnostic>,
) {
    match val {
        Value::Array(arr) => {
            for item in arr {
                validate_nested_object(
                    item,
                    vocab,
                    rules,
                    parent_node_id,
                    parent_types,
                    parent_field,
                    defined_ids,
                    diagnostics,
                );
            }
        }
        Value::Object(obj) => {
            let types = extract_types(obj.get("@type"));
            if types.is_empty() {
                if let Some(ref_id) = obj.get("@id").and_then(Value::as_str) {
                    if !defined_ids.contains(ref_id) {
                        diagnostics.push(Diagnostic {
                            layer: GateLayer::SchemaCore,
                            severity: Severity::Warning,
                            code: "DANGLING_ID_REF".to_string(),
                            node_id: parent_node_id.clone(),
                            field: parent_field.map(ToString::to_string),
                            message: format!(
                                "Reference to @id '{ref_id}' has no matching node in @graph"
                            ),
                        });
                    }
                }
                return;
            }

            for ty in &types {
                if !vocab.is_known_type(ty) {
                    diagnostics.push(Diagnostic {
                        layer: GateLayer::SchemaCore,
                        severity: Severity::Error,
                        code: "UNKNOWN_TYPE".to_string(),
                        node_id: parent_node_id.clone(),
                        field: Some("@type".to_string()),
                        message: format!("Unknown nested schema.org type '{ty}'"),
                    });
                }
            }
            for (key, child) in obj {
                if key.starts_with('@') {
                    continue;
                }
                let allowed = types
                    .iter()
                    .any(|ty| vocab.is_property_allowed_for_type(key, ty));
                if !allowed {
                    diagnostics.push(Diagnostic {
                        layer: GateLayer::SchemaCore,
                        severity: Severity::Error,
                        code: "DISALLOWED_PROPERTY".to_string(),
                        node_id: parent_node_id.clone(),
                        field: Some(key.clone()),
                        message: format!(
                            "Nested property '{key}' is not allowed for @type {:?}",
                            types
                        ),
                    });
                }
                validate_nested_object(
                    child,
                    vocab,
                    rules,
                    parent_node_id,
                    &types,
                    Some(key.as_str()),
                    defined_ids,
                    diagnostics,
                );
            }

            check_type_rules(
                obj,
                &types,
                vocab,
                rules,
                parent_node_id,
                true,
                parent_types,
                parent_field,
                diagnostics,
            );
        }
        _ => {}
    }
}

fn parse_finite_number(val: &Value) -> Option<f64> {
    match val {
        Value::Number(n) => n.as_f64().filter(|p| p.is_finite()),
        Value::String(s) => s.trim().parse::<f64>().ok().filter(|p| p.is_finite()),
        _ => None,
    }
}

fn check_rating_sanity(
    val: &Value,
    vocab: &SchemaVocab,
    node_id: &Option<String>,
    diagnostics: &mut Vec<Diagnostic>,
) {
    match val {
        Value::Object(obj) => {
            let types = extract_types(obj.get("@type"));
            let is_rating = types.iter().any(|ty| vocab.is_subtype_of(ty, "Rating"));
            if is_rating {
                if let Some(rv_val) = obj.get("ratingValue") {
                    match parse_finite_number(rv_val) {
                        None => {
                            diagnostics.push(Diagnostic {
                                layer: GateLayer::SecuritySanity,
                                severity: Severity::Error,
                                code: "SANITY_INVALID_RATING".to_string(),
                                node_id: node_id.clone(),
                                field: Some("ratingValue".to_string()),
                                message: "ratingValue must be a valid finite number".to_string(),
                            });
                        }
                        Some(rv) => {
                            let worst = obj
                                .get("worstRating")
                                .and_then(parse_finite_number)
                                .unwrap_or(1.0);
                            let best = obj
                                .get("bestRating")
                                .and_then(parse_finite_number)
                                .unwrap_or(5.0);
                            if rv < worst || rv > best {
                                diagnostics.push(Diagnostic {
                                    layer: GateLayer::SecuritySanity,
                                    severity: Severity::Error,
                                    code: "SANITY_RATING_OUT_OF_RANGE".to_string(),
                                    node_id: node_id.clone(),
                                    field: Some("ratingValue".to_string()),
                                    message: format!(
                                        "ratingValue {rv} is outside scale [{worst}, {best}]; set bestRating/worstRating if using a custom scale"
                                    ),
                                });
                            }
                        }
                    }
                }
            }
            for child in obj.values() {
                check_rating_sanity(child, vocab, node_id, diagnostics);
            }
        }
        Value::Array(arr) => {
            for item in arr {
                check_rating_sanity(item, vocab, node_id, diagnostics);
            }
        }
        _ => {}
    }
}

fn extract_types(val: Option<&Value>) -> Vec<String> {
    match val {
        Some(Value::String(s)) => vec![s.clone()],
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(Value::as_str)
            .map(ToString::to_string)
            .collect(),
        _ => Vec::new(),
    }
}

fn check_price_sanity(
    val: &Value,
    node_id: &Option<String>,
    previous_price: Option<f64>,
    diagnostics: &mut Vec<Diagnostic>,
) {
    match val {
        Value::Object(obj) => {
            if let Some(price_val) = obj.get("price") {
                match parse_price(price_val) {
                    PriceParseResult::Ambiguous => {
                        diagnostics.push(Diagnostic {
                            layer: GateLayer::SecuritySanity,
                            severity: Severity::Error,
                            code: "SANITY_AMBIGUOUS_PRICE".to_string(),
                            node_id: node_id.clone(),
                            field: Some("price".to_string()),
                            message: "Ambiguous price format (single comma with 3 digits); use dot decimal format like 1299.00".to_string(),
                        });
                    }
                    PriceParseResult::AmbiguousDot(p) => {
                        diagnostics.push(Diagnostic {
                            layer: GateLayer::SecuritySanity,
                            severity: Severity::Warning,
                            code: "SANITY_AMBIGUOUS_PRICE".to_string(),
                            node_id: node_id.clone(),
                            field: Some("price".to_string()),
                            message: format!(
                                "Ambiguous price format ({p} has 3 digits after dot); if this is a whole amount in EU/EUR format, use 1299.00"
                            ),
                        });
                        if p < 0.0 {
                            diagnostics.push(Diagnostic {
                                layer: GateLayer::SecuritySanity,
                                severity: Severity::Error,
                                code: "SANITY_INVALID_PRICE".to_string(),
                                node_id: node_id.clone(),
                                field: Some("price".to_string()),
                                message: format!("Price must be >= 0, got {p}"),
                            });
                        } else if let Some(prev) = previous_price {
                            if prev > 0.0 && (p < prev * 0.5 || p > prev * 3.0) {
                                diagnostics.push(Diagnostic {
                                    layer: GateLayer::SecuritySanity,
                                    severity: Severity::Warning,
                                    code: "SANITY_PRICE_ANOMALY".to_string(),
                                    node_id: node_id.clone(),
                                    field: Some("price".to_string()),
                                    message: format!(
                                        "Price {p} differs sharply from previous LKG price {prev}"
                                    ),
                                });
                            }
                        }
                    }
                    PriceParseResult::Valid(p) if p < 0.0 => {
                        diagnostics.push(Diagnostic {
                            layer: GateLayer::SecuritySanity,
                            severity: Severity::Error,
                            code: "SANITY_INVALID_PRICE".to_string(),
                            node_id: node_id.clone(),
                            field: Some("price".to_string()),
                            message: format!("Price must be >= 0, got {p}"),
                        });
                    }
                    PriceParseResult::Valid(p) => {
                        if let Some(prev) = previous_price {
                            if prev > 0.0 && (p < prev * 0.5 || p > prev * 3.0) {
                                diagnostics.push(Diagnostic {
                                    layer: GateLayer::SecuritySanity,
                                    severity: Severity::Warning,
                                    code: "SANITY_PRICE_ANOMALY".to_string(),
                                    node_id: node_id.clone(),
                                    field: Some("price".to_string()),
                                    message: format!(
                                        "Price {p} differs sharply from previous LKG price {prev}"
                                    ),
                                });
                            }
                        }
                    }
                    PriceParseResult::Invalid => {
                        diagnostics.push(Diagnostic {
                            layer: GateLayer::SecuritySanity,
                            severity: Severity::Error,
                            code: "SANITY_INVALID_PRICE".to_string(),
                            node_id: node_id.clone(),
                            field: Some("price".to_string()),
                            message: "Price is not a valid number".to_string(),
                        });
                    }
                }
            }
            for child in obj.values() {
                check_price_sanity(child, node_id, previous_price, diagnostics);
            }
        }
        Value::Array(arr) => {
            for item in arr {
                check_price_sanity(item, node_id, previous_price, diagnostics);
            }
        }
        _ => {}
    }
}

fn is_url_field(key: &str, vocab: &SchemaVocab) -> bool {
    if matches!(
        key,
        "url"
            | "embedUrl"
            | "contentUrl"
            | "thumbnailUrl"
            | "sameAs"
            | "logo"
            | "image"
            | "item"
            | "mainEntityOfPage"
            | "target"
    ) {
        return true;
    }
    vocab
        .properties
        .get(key)
        .is_some_and(|p| !p.ranges.is_empty() && p.ranges.iter().all(|r| r == "URL"))
}

fn validate_url_value(
    val: &Value,
    key: &str,
    node_id: &Option<String>,
    diagnostics: &mut Vec<Diagnostic>,
) {
    match val {
        Value::String(s) => {
            if NormalizedUrl::try_new(s).is_err() {
                diagnostics.push(Diagnostic {
                    layer: GateLayer::SecuritySanity,
                    severity: Severity::Error,
                    code: "INVALID_URL".to_string(),
                    node_id: node_id.clone(),
                    field: Some(key.to_string()),
                    message: format!(
                        "Invalid URL '{s}' for '{key}'; only http:// and https:// URLs are allowed"
                    ),
                });
            }
        }
        Value::Array(arr) => {
            for item in arr {
                if let Value::String(s) = item {
                    if NormalizedUrl::try_new(s).is_err() {
                        diagnostics.push(Diagnostic {
                            layer: GateLayer::SecuritySanity,
                            severity: Severity::Error,
                            code: "INVALID_URL".to_string(),
                            node_id: node_id.clone(),
                            field: Some(key.to_string()),
                            message: format!(
                                "Invalid URL '{s}' for '{key}'; only http:// and https:// URLs are allowed"
                            ),
                        });
                    }
                }
            }
        }
        _ => {}
    }
}

fn check_value_formats(
    val: &Value,
    vocab: &SchemaVocab,
    node_id: &Option<String>,
    diagnostics: &mut Vec<Diagnostic>,
) {
    match val {
        Value::Object(obj) => {
            if let Some(curr_val) = obj.get("priceCurrency") {
                let valid = curr_val
                    .as_str()
                    .is_some_and(|s| normalize_currency_iso4217(s).is_some());
                if !valid {
                    let raw = curr_val
                        .as_str()
                        .map(ToString::to_string)
                        .unwrap_or_else(|| curr_val.to_string());
                    diagnostics.push(Diagnostic {
                        layer: GateLayer::SchemaCore,
                        severity: Severity::Error,
                        code: "INVALID_CURRENCY".to_string(),
                        node_id: node_id.clone(),
                        field: Some("priceCurrency".to_string()),
                        message: format!(
                            "Invalid ISO 4217 currency code '{raw}'; expected 3 uppercase Latin letters (e.g. UAH, USD, EUR)"
                        ),
                    });
                }
            }

            if let Some(avail_val) = obj.get("availability") {
                let valid = avail_val.as_str().is_some_and(is_valid_item_availability);
                if !valid {
                    let raw = avail_val
                        .as_str()
                        .map(ToString::to_string)
                        .unwrap_or_else(|| avail_val.to_string());
                    diagnostics.push(Diagnostic {
                        layer: GateLayer::SchemaCore,
                        severity: Severity::Error,
                        code: "INVALID_AVAILABILITY".to_string(),
                        node_id: node_id.clone(),
                        field: Some("availability".to_string()),
                        message: format!(
                            "Invalid availability '{raw}'; expected Schema.org ItemAvailability (e.g. InStock, OutOfStock, PreOrder, or https://schema.org/InStock)"
                        ),
                    });
                }
            }

            if let Some(Value::String(id_str)) = obj.get("@id") {
                if id_str.contains(':') && NormalizedUrl::try_new(id_str).is_err() {
                    diagnostics.push(Diagnostic {
                        layer: GateLayer::SecuritySanity,
                        severity: Severity::Error,
                        code: "INVALID_URL".to_string(),
                        node_id: node_id.clone(),
                        field: Some("@id".to_string()),
                        message: format!(
                            "Invalid URL '{id_str}' for '@id'; only http:// and https:// URLs are allowed"
                        ),
                    });
                }
            }

            for (key, child) in obj {
                if !key.starts_with('@') && is_url_field(key, vocab) {
                    validate_url_value(child, key, node_id, diagnostics);
                }
                check_value_formats(child, vocab, node_id, diagnostics);
            }
        }
        Value::Array(arr) => {
            for item in arr {
                check_value_formats(item, vocab, node_id, diagnostics);
            }
        }
        _ => {}
    }
}

fn compute_status(diagnostics: &[Diagnostic]) -> GateStatus {
    let mut has_warning = false;
    for d in diagnostics {
        match d.severity {
            Severity::Error => return GateStatus::Error,
            Severity::Warning => has_warning = true,
        }
    }
    if has_warning {
        GateStatus::Warning
    } else {
        GateStatus::Pass
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{GraphDocument, RawLayers, RuleSet, SchemaVocab};
    use serde_json::{json, Map};

    fn validate_doc(doc: GraphDocument, prev_price: Option<f64>) -> ValidationOutcome {
        (RawLayers {
            global: Some(doc),
            template: None,
            override_doc: None,
            variables: Map::new(),
            base_host: None,
            is_paginated: false,
            previous_price: prev_price,
            previous_prices: HashMap::new(),
        })
        .merge()
        .validate(
            &SchemaVocab::minimal_builtin(),
            &RuleSet::mvp_default().unwrap(),
        )
    }

    #[test]
    fn validated_graph_accessors_and_recommended_warnings() {
        let doc: GraphDocument = serde_json::from_value(json!({
            "nodes": [{
                "id": "org",
                "@id": "https://example.com/#org",
                "@type": ["LocalBusiness", "Organization"],
                "fields": {
                    "name": "Local Biz",
                    "url": "https://example.com/",
                    "address": {
                        "@type": "PostalAddress",
                        "streetAddress": "Main St 1"
                    }
                }
            }]
        }))
        .unwrap();

        let ValidationOutcome::Passed(vg) = validate_doc(doc, None) else {
            unreachable!("expected Passed with Warning");
        };
        assert_eq!(vg.status(), GateStatus::Warning);
        assert!(vg.compiled_jsonld()["@graph"].is_array());
        assert!(vg
            .diagnostics()
            .iter()
            .any(|d| d.code == "RR_MISSING_RECOMMENDED"));
    }

    #[test]
    fn nested_object_and_array_validation_and_id_refs() {
        let doc: GraphDocument = serde_json::from_value(json!({
            "nodes": [
                {
                    "id": "p",
                    "@id": "https://example.com/#p",
                    "@type": "Product",
                    "fields": {
                        "name": "Widget",
                        "brand": { "@id": "https://example.com/#external-not-in-graph" },
                        "offers": [
                            {
                                "@type": "Offer",
                                "price": -5,
                                "priceCurrency": "USD",
                                "bogusProp": "bad"
                            },
                            {
                                "@type": "UnknownNestedType",
                                "name": "x"
                            }
                        ]
                    }
                }
            ]
        }))
        .unwrap();

        let ValidationOutcome::Blocked { diagnostics, .. } = validate_doc(doc, None) else {
            unreachable!("expected Blocked");
        };
        let codes: Vec<&str> = diagnostics.iter().map(|d| d.code.as_str()).collect();
        assert!(codes.contains(&"SANITY_INVALID_PRICE"), "{codes:?}");
        assert!(codes.contains(&"DISALLOWED_PROPERTY"), "{codes:?}");
        assert!(codes.contains(&"UNKNOWN_TYPE"), "{codes:?}");
        assert!(!codes.contains(&"ID_CYCLE"), "{codes:?}");
    }

    #[test]
    fn mutual_id_references_are_allowed() {
        let doc: GraphDocument = serde_json::from_value(json!({
            "nodes": [
                {
                    "id": "a",
                    "@id": "https://example.com/#a",
                    "@type": "Organization",
                    "fields": {
                        "name": "A",
                        "url": "https://example.com/a",
                        "sameAs": [{ "@id": "https://example.com/#b" }]
                    }
                },
                {
                    "id": "b",
                    "@id": "https://example.com/#b",
                    "@type": "Organization",
                    "fields": {
                        "name": "B",
                        "url": "https://example.com/b",
                        "brand": { "@id": "https://example.com/#a" }
                    }
                }
            ]
        }))
        .unwrap();

        let ValidationOutcome::Passed(vg) = validate_doc(doc, None) else {
            unreachable!("mutual @id references should be allowed");
        };
        assert!(!vg.diagnostics().iter().any(|d| d.code == "ID_CYCLE"));
    }

    #[test]
    fn free_product_price_zero_is_allowed_and_negative_blocked() {
        let make_offer = |price: f64| -> GraphDocument {
            serde_json::from_value(json!({
                "nodes": [{
                    "id": "p",
                    "@id": "https://example.com/#p",
                    "@type": "Product",
                    "fields": {
                        "name": "Free Guide",
                        "offers": {
                            "@type": "Offer",
                            "price": price,
                            "priceCurrency": "USD"
                        }
                    }
                }]
            }))
            .unwrap()
        };

        let ValidationOutcome::Passed(free_ok) = validate_doc(make_offer(0.0), None) else {
            unreachable!("price 0 should be allowed for free products");
        };
        assert!(!free_ok
            .diagnostics()
            .iter()
            .any(|d| d.code == "SANITY_INVALID_PRICE"));

        let ValidationOutcome::Passed(drop_warn) = validate_doc(make_offer(0.0), Some(100.0))
        else {
            unreachable!("price drop to 0 should warn, not block");
        };
        assert!(drop_warn
            .diagnostics()
            .iter()
            .any(|d| d.code == "SANITY_PRICE_ANOMALY"));

        let ValidationOutcome::Blocked { diagnostics, .. } = validate_doc(make_offer(-1.0), None)
        else {
            unreachable!("negative price must be blocked");
        };
        assert!(diagnostics.iter().any(|d| d.code == "SANITY_INVALID_PRICE"));
    }

    #[test]
    fn google_rich_results_rules_for_article_org_and_product() {
        let vocab = SchemaVocab::full_schemaorg().unwrap();
        let rules = RuleSet::mvp_default().unwrap();

        let run = |doc: GraphDocument| {
            (RawLayers {
                global: Some(doc),
                template: None,
                override_doc: None,
                variables: Map::new(),
                base_host: None,
                is_paginated: false,
                previous_price: None,
                previous_prices: HashMap::new(),
            })
            .merge()
            .validate(vocab, &rules)
        };

        // Article and Organization have no required fields in Google Rich Results
        let article_org: GraphDocument = serde_json::from_value(json!({
            "nodes": [
                {
                    "id": "org",
                    "@id": "https://example.com/#org",
                    "@type": "Organization",
                    "fields": { "description": "Minimal org" }
                },
                {
                    "id": "art",
                    "@id": "https://example.com/post/#article",
                    "@type": "Article",
                    "fields": { "text": "Minimal article body" }
                }
            ]
        }))
        .unwrap();
        let ValidationOutcome::Passed(vg) = run(article_org) else {
            unreachable!("Article and Organization must not be blocked for missing fields");
        };
        assert_eq!(vg.status(), GateStatus::Warning);
        assert!(!vg
            .diagnostics()
            .iter()
            .any(|d| d.code == "RR_MISSING_REQUIRED"));

        // Product with only review (no offers) passes
        let prod_review: GraphDocument = serde_json::from_value(json!({
            "nodes": [{
                "id": "p1",
                "@id": "https://example.com/#p1",
                "@type": "Product",
                "fields": {
                    "name": "Reviewed Widget",
                    "review": {
                        "@type": "Review",
                        "author": { "@type": "Person", "name": "Alex" }
                    }
                }
            }]
        }))
        .unwrap();
        assert!(matches!(run(prod_review), ValidationOutcome::Passed(_)));

        // Product with only aggregateRating (no offers) passes
        let prod_rating: GraphDocument = serde_json::from_value(json!({
            "nodes": [{
                "id": "p2",
                "@id": "https://example.com/#p2",
                "@type": "Product",
                "fields": {
                    "name": "Rated Widget",
                    "aggregateRating": {
                        "@type": "AggregateRating",
                        "ratingValue": "4.9",
                        "reviewCount": 42
                    }
                }
            }]
        }))
        .unwrap();
        assert!(matches!(run(prod_rating), ValidationOutcome::Passed(_)));

        // Product with none of offers / review / aggregateRating is blocked
        let prod_empty: GraphDocument = serde_json::from_value(json!({
            "nodes": [{
                "id": "p3",
                "@id": "https://example.com/#p3",
                "@type": "Product",
                "fields": { "name": "Bare Widget" }
            }]
        }))
        .unwrap();
        let ValidationOutcome::Blocked { diagnostics, .. } = run(prod_empty) else {
            unreachable!("Product without offers/review/aggregateRating must be blocked");
        };
        assert!(diagnostics.iter().any(|d| d.code == "RR_MISSING_REQUIRED"));
    }

    #[test]
    fn full_schemaorg_vocab_supports_general_contractor_hours_area_served_and_review() {
        let vocab = SchemaVocab::full_schemaorg().unwrap();
        assert!(vocab.types.len() >= 800, "expected full Schema.org vocab");
        assert!(vocab.is_known_type("GeneralContractor"));
        assert!(vocab.is_known_type("RoofingContractor"));
        assert!(vocab.is_known_type("Review"));
        assert!(vocab.is_subtype_of("GeneralContractor", "LocalBusiness"));
        assert!(vocab.is_property_allowed_for_type("areaServed", "Organization"));
        assert!(vocab.is_property_allowed_for_type("areaServed", "GeneralContractor"));
        assert!(vocab.is_property_allowed_for_type("opens", "OpeningHoursSpecification"));
        assert!(vocab.is_property_allowed_for_type("closes", "OpeningHoursSpecification"));
        assert!(vocab.is_property_allowed_for_type("dayOfWeek", "OpeningHoursSpecification"));
        assert!(vocab.is_property_allowed_for_type("query-input", "SearchAction"));

        let doc: GraphDocument = serde_json::from_value(json!({
            "nodes": [{
                "id": "contractor",
                "@id": "https://seattle-builders.example/#business",
                "@type": "GeneralContractor",
                "fields": {
                    "name": "Seattle Builders LLC",
                    "url": "https://seattle-builders.example/",
                    "telephone": "+1-206-555-0199",
                    "areaServed": "Seattle, WA",
                    "address": {
                        "@type": "PostalAddress",
                        "streetAddress": "123 Pine St",
                        "addressLocality": "Seattle",
                        "addressRegion": "WA",
                        "postalCode": "98101",
                        "addressCountry": "US"
                    },
                    "openingHoursSpecification": [{
                        "@type": "OpeningHoursSpecification",
                        "dayOfWeek": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
                        "opens": "08:00",
                        "closes": "18:00"
                    }],
                    "review": [{
                        "@type": "Review",
                        "author": { "@type": "Person", "name": "Jane Doe" },
                        "reviewRating": { "@type": "Rating", "ratingValue": "5" }
                    }]
                }
            }]
        }))
        .unwrap();

        let outcome = (RawLayers {
            global: Some(doc),
            template: None,
            override_doc: None,
            variables: Map::new(),
            base_host: None,
            is_paginated: false,
            previous_price: None,
            previous_prices: HashMap::new(),
        })
        .merge()
        .validate(vocab, &RuleSet::mvp_default().unwrap());

        let ValidationOutcome::Passed(vg) = outcome else {
            unreachable!("GeneralContractor with hours, areaServed, and review must pass");
        };
        assert!(
            vg.diagnostics()
                .iter()
                .all(|d| d.severity != Severity::Error),
            "{:?}",
            vg.diagnostics()
        );
    }

    #[test]
    fn price_anomaly_boundaries_checked() {
        let make_product = |price: f64| -> GraphDocument {
            serde_json::from_value(json!({
                "nodes": [{
                    "id": "p",
                    "@id": "https://example.com/#p",
                    "@type": "Product",
                    "fields": {
                        "name": "Item",
                        "image": "https://example.com/img.png",
                        "description": "Desc",
                        "sku": "SKU1",
                        "brand": { "@type": "Brand", "name": "B" },
                        "aggregateRating": { "@type": "AggregateRating", "ratingValue": "5", "reviewCount": 1 },
                        "offers": {
                            "@type": "Offer",
                            "price": price,
                            "priceCurrency": "USD"
                        }
                    }
                }]
            }))
            .unwrap()
        };

        // Exact boundaries 50.0 and 300.0 (with prev=100.0) should NOT trigger anomaly
        let ValidationOutcome::Passed(ok_low) = validate_doc(make_product(50.0), Some(100.0))
        else {
            unreachable!("expected Passed");
        };
        assert!(!ok_low
            .diagnostics()
            .iter()
            .any(|d| d.code == "SANITY_PRICE_ANOMALY"));

        let ValidationOutcome::Passed(ok_high) = validate_doc(make_product(300.0), Some(100.0))
        else {
            unreachable!("expected Passed");
        };
        assert!(!ok_high
            .diagnostics()
            .iter()
            .any(|d| d.code == "SANITY_PRICE_ANOMALY"));

        // Outside boundaries: 49.0 and 301.0 SHOULD trigger SANITY_PRICE_ANOMALY warning
        let ValidationOutcome::Passed(warn_low) = validate_doc(make_product(49.0), Some(100.0))
        else {
            unreachable!("expected Passed with warning");
        };
        assert_eq!(warn_low.status(), GateStatus::Warning);
        assert!(warn_low
            .diagnostics()
            .iter()
            .any(|d| d.code == "SANITY_PRICE_ANOMALY"));

        let ValidationOutcome::Passed(warn_high) = validate_doc(make_product(301.0), Some(100.0))
        else {
            unreachable!("expected Passed with warning");
        };
        assert_eq!(warn_high.status(), GateStatus::Warning);
        assert!(warn_high
            .diagnostics()
            .iter()
            .any(|d| d.code == "SANITY_PRICE_ANOMALY"));
    }

    #[test]
    fn non_finite_string_prices_are_blocked() {
        for bad_price in ["NaN", "Infinity", "-Infinity", "inf"] {
            let doc: GraphDocument = serde_json::from_value(json!({
                "ir_version": 1,
                "nodes": [{
                    "id": "p",
                    "@id": "https://example.com/#p",
                    "@type": "Product",
                    "fields": {
                        "name": "Widget",
                        "offers": {
                            "@type": "Offer",
                            "price": bad_price,
                            "priceCurrency": "USD"
                        }
                    }
                }]
            }))
            .unwrap();

            let ValidationOutcome::Blocked { diagnostics, .. } = validate_doc(doc, None) else {
                unreachable!("expected price '{bad_price}' to be blocked");
            };
            assert!(
                diagnostics.iter().any(|d| d.code == "SANITY_INVALID_PRICE"),
                "expected SANITY_INVALID_PRICE for '{bad_price}', got: {diagnostics:?}"
            );
        }
    }
}
