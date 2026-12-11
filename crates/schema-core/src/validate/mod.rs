use std::collections::{HashMap, HashSet};

use serde_json::Value;

use crate::domain::{Diagnostic, GateLayer, GateStatus, RuleSet, SchemaVocab, Severity};
use crate::merge::MergedGraph;
use crate::normalize::normalize_price;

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
        let (doc, compile_diags, previous_price) = self.into_parts();
        let (status, diagnostics) =
            validate_graph(&doc, vocab, rules, previous_price, compile_diags);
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
    extra_diagnostics: Vec<Diagnostic>,
) -> (GateStatus, Vec<Diagnostic>) {
    let mut diagnostics = extra_diagnostics;

    let nodes = doc
        .get("@graph")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let mut id_refs: HashMap<String, Vec<String>> = HashMap::new();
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
                validate_nested_object(val, vocab, &node_id, &mut diagnostics);
            }
        }

        if let Some(ref nid) = node_id {
            let mut refs = Vec::new();
            collect_id_refs(node, nid, &mut refs);
            id_refs.insert(nid.clone(), refs);
        }

        for ty in &types {
            if let Some(rule) = rules.types.get(ty) {
                for req in &rule.required {
                    if !obj.contains_key(req) {
                        diagnostics.push(Diagnostic {
                            layer: GateLayer::RichResults,
                            severity: Severity::Error,
                            code: "RR_MISSING_REQUIRED".to_string(),
                            node_id: node_id.clone(),
                            field: Some(req.clone()),
                            message: format!(
                                "Google Rich Results requires '{req}' for type '{ty}'"
                            ),
                        });
                    }
                }
                for rec in &rule.recommended {
                    if !obj.contains_key(rec) {
                        diagnostics.push(Diagnostic {
                            layer: GateLayer::RichResults,
                            severity: Severity::Warning,
                            code: "RR_MISSING_RECOMMENDED".to_string(),
                            node_id: node_id.clone(),
                            field: Some(rec.clone()),
                            message: format!(
                                "Google Rich Results recommends '{rec}' for type '{ty}'"
                            ),
                        });
                    }
                }
            }
        }

        check_price_sanity(node, &node_id, previous_price, &mut diagnostics);
    }

    if let Some(cycle_id) = detect_cycle(&id_refs) {
        diagnostics.push(Diagnostic {
            layer: GateLayer::SchemaCore,
            severity: Severity::Error,
            code: "ID_CYCLE".to_string(),
            node_id: Some(cycle_id.clone()),
            field: Some("@id".to_string()),
            message: format!("Cyclic @id reference detected involving '{cycle_id}'"),
        });
    }

    (compute_status(&diagnostics), diagnostics)
}

fn validate_nested_object(
    val: &Value,
    vocab: &SchemaVocab,
    parent_node_id: &Option<String>,
    diagnostics: &mut Vec<Diagnostic>,
) {
    match val {
        Value::Array(arr) => {
            for item in arr {
                validate_nested_object(item, vocab, parent_node_id, diagnostics);
            }
        }
        Value::Object(obj) => {
            let types = extract_types(obj.get("@type"));
            if !types.is_empty() {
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
                    validate_nested_object(child, vocab, parent_node_id, diagnostics);
                }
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

fn collect_id_refs(val: &Value, own_id: &str, out: &mut Vec<String>) {
    match val {
        Value::Object(obj) => {
            if let Some(id_str) = obj.get("@id").and_then(Value::as_str) {
                if obj.len() == 1 && id_str != own_id {
                    out.push(id_str.to_string());
                    return;
                }
                if id_str != own_id && !obj.contains_key("@type") {
                    out.push(id_str.to_string());
                }
            }
            for (k, v) in obj {
                if k != "@id" {
                    collect_id_refs(v, own_id, out);
                }
            }
        }
        Value::Array(arr) => {
            for item in arr {
                collect_id_refs(item, own_id, out);
            }
        }
        _ => {}
    }
}

fn detect_cycle(graph: &HashMap<String, Vec<String>>) -> Option<String> {
    let mut state: HashMap<&str, u8> = HashMap::new();

    fn dfs<'a>(
        node: &'a str,
        graph: &'a HashMap<String, Vec<String>>,
        state: &mut HashMap<&'a str, u8>,
    ) -> Option<String> {
        state.insert(node, 1);
        if let Some(neighbors) = graph.get(node) {
            for next in neighbors {
                match state.get(next.as_str()).copied().unwrap_or(0) {
                    1 => return Some(next.clone()),
                    0 if graph.contains_key(next.as_str()) => {
                        if let Some(found) = dfs(next.as_str(), graph, state) {
                            return Some(found);
                        }
                    }
                    _ => {}
                }
            }
        }
        state.insert(node, 2);
        None
    }

    let keys: HashSet<&str> = graph.keys().map(String::as_str).collect();
    for k in keys {
        if state.get(k).copied().unwrap_or(0) == 0 {
            if let Some(cyc) = dfs(k, graph, &mut state) {
                return Some(cyc);
            }
        }
    }
    None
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
                match normalize_price(price_val) {
                    Some(p) if p <= 0.0 => {
                        diagnostics.push(Diagnostic {
                            layer: GateLayer::SecuritySanity,
                            severity: Severity::Error,
                            code: "SANITY_INVALID_PRICE".to_string(),
                            node_id: node_id.clone(),
                            field: Some("price".to_string()),
                            message: format!("Price must be > 0, got {p}"),
                        });
                    }
                    Some(p) => {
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
                    None => {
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
                                "price": 0,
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
    fn id_cycle_through_array_ref_detected() {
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

        let ValidationOutcome::Blocked { diagnostics, .. } = validate_doc(doc, None) else {
            unreachable!("expected Blocked on cycle");
        };
        assert!(diagnostics.iter().any(|d| d.code == "ID_CYCLE"));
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
        assert_eq!(ok_low.status(), GateStatus::Pass);

        let ValidationOutcome::Passed(ok_high) = validate_doc(make_product(300.0), Some(100.0))
        else {
            unreachable!("expected Passed");
        };
        assert_eq!(ok_high.status(), GateStatus::Pass);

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
}
