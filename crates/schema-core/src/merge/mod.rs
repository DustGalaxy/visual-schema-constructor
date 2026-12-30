mod expr;

use std::collections::HashMap;

use indexmap::IndexMap;
use serde_json::{Map, Value};

use crate::domain::{AllowedHost, Diagnostic, GateLayer, GraphDocument, RawLayers, Severity};
use crate::normalize::{
    normalize_currency_iso4217, normalize_date_iso8601, normalize_phone_e164,
    normalize_url_with_base, parse_price, PriceParseResult,
};

use self::expr::{is_truthy, lookup, resolve_string};

const PAGINATION_ALLOWED_TYPES: &[&str] = &[
    "Organization",
    "WebSite",
    "BreadcrumbList",
    "CollectionPage",
    "ItemList",
];

/// Typestate stage 2: merged, variable-substituted, normalized, deduplicated `@graph`
/// ready for `Pre-publish Gate` validation.
#[derive(Debug, Clone)]
pub struct MergedGraph {
    compiled_jsonld: Value,
    compile_diagnostics: Vec<Diagnostic>,
    previous_price: Option<f64>,
    previous_prices: HashMap<String, f64>,
}

impl MergedGraph {
    pub fn compiled_jsonld(&self) -> &Value {
        &self.compiled_jsonld
    }

    pub fn compile_diagnostics(&self) -> &[Diagnostic] {
        &self.compile_diagnostics
    }

    pub fn previous_price(&self) -> Option<f64> {
        self.previous_price
    }

    pub fn previous_prices(&self) -> &HashMap<String, f64> {
        &self.previous_prices
    }

    pub fn into_parts(self) -> (Value, Vec<Diagnostic>, Option<f64>) {
        (
            self.compiled_jsonld,
            self.compile_diagnostics,
            self.previous_price,
        )
    }

    pub fn into_parts_with_prices(
        self,
    ) -> (Value, Vec<Diagnostic>, Option<f64>, HashMap<String, f64>) {
        (
            self.compiled_jsonld,
            self.compile_diagnostics,
            self.previous_price,
            self.previous_prices,
        )
    }
}

impl RawLayers {
    /// Transitions `RawLayers` -> `MergedGraph`.
    pub fn merge(self) -> MergedGraph {
        merge_layers_raw(self)
    }
}

pub fn merge_layers_raw(input: RawLayers) -> MergedGraph {
    let merged = merge_docs(
        input.global.as_ref(),
        input.template.as_ref(),
        input.override_doc.as_ref(),
    );

    let mut diagnostics = Vec::new();
    let mut graph_nodes: Vec<Map<String, Value>> = Vec::new();

    for node in merged.nodes {
        if node.disabled == Some(true) {
            continue;
        }

        if let Some(ref cond) = node.cond_if {
            let cond_val = lookup(&input.variables, cond);
            if !is_truthy(cond_val) {
                continue;
            }
        }

        if input.is_paginated {
            if let Some(ref ty) = node.at_type {
                let allowed = ty
                    .as_vec()
                    .iter()
                    .any(|t| PAGINATION_ALLOWED_TYPES.contains(t));
                if !allowed {
                    continue;
                }
            }
        }

        let mut compiled_node = Map::new();

        if let Some(ref at_type) = node.at_type {
            compiled_node.insert("@type".to_string(), at_type.to_json());
        }

        for (key, raw_val) in &node.fields {
            if let Some(evaluated) = eval_value(
                raw_val,
                Some(key.as_str()),
                &input.variables,
                input.base_host.as_ref(),
                Some(&node.id),
                &mut diagnostics,
            ) {
                if !is_empty_value(&evaluated) {
                    compiled_node.insert(key.clone(), evaluated);
                }
            }
        }

        if let Some(ref raw_at_id) = node.at_id {
            let resolved_opt = resolve_string(raw_at_id, &input.variables)
                .and_then(|v| match v {
                    Value::String(s) => Some(s),
                    _ => None,
                })
                .or_else(|| {
                    fallback_at_id(
                        raw_at_id,
                        input.base_host.as_ref(),
                        compiled_node.get("url").and_then(Value::as_str),
                    )
                });
            if let Some(resolved_id) = resolved_opt {
                let normalized_id =
                    match normalize_url_with_base(&resolved_id, input.base_host.as_ref()) {
                        Ok(norm) => norm.into_inner(),
                        Err(_) => resolved_id,
                    };
                compiled_node.insert("@id".to_string(), Value::String(normalized_id));
            }
        }

        let has_payload_fields = compiled_node.keys().any(|k| !k.starts_with('@'));
        if !has_payload_fields {
            let dropped_id = compiled_node
                .get("@id")
                .and_then(Value::as_str)
                .unwrap_or(&node.id)
                .to_string();
            let dropped_type = compiled_node
                .get("@type")
                .map(|t| t.to_string())
                .unwrap_or_else(|| "Unknown".to_string());
            diagnostics.push(Diagnostic {
                layer: GateLayer::SchemaCore,
                severity: Severity::Warning,
                code: "NODE_DROPPED_EMPTY".to_string(),
                node_id: Some(dropped_id),
                field: None,
                message: format!(
                    "Block ({dropped_type}) has no populated fields and was omitted from the compiled output"
                ),
            });
            continue;
        }

        if let Some(Value::String(id_str)) = compiled_node.get("@id").cloned() {
            if let Some(existing) = graph_nodes
                .iter_mut()
                .find(|n| n.get("@id").and_then(Value::as_str) == Some(id_str.as_str()))
            {
                for (k, v) in compiled_node {
                    existing.insert(k, v);
                }
                continue;
            }
        }

        graph_nodes.push(compiled_node);
    }

    let mut root = Map::new();
    root.insert(
        "@context".to_string(),
        Value::String("https://schema.org".to_string()),
    );
    root.insert(
        "@graph".to_string(),
        Value::Array(graph_nodes.into_iter().map(Value::Object).collect()),
    );

    MergedGraph {
        compiled_jsonld: Value::Object(root),
        compile_diagnostics: diagnostics,
        previous_price: input.previous_price,
        previous_prices: input.previous_prices,
    }
}

fn merge_docs(
    global: Option<&GraphDocument>,
    template: Option<&GraphDocument>,
    override_doc: Option<&GraphDocument>,
) -> GraphDocument {
    let mut merged = GraphDocument::default();

    for layer in [global, template, override_doc].into_iter().flatten() {
        for node in &layer.nodes {
            let existing_idx = merged.nodes.iter().position(|n| {
                n.id == node.id
                    || (n.at_id.is_some() && node.at_id.is_some() && n.at_id == node.at_id)
            });

            match existing_idx {
                Some(idx) => {
                    let target = &mut merged.nodes[idx];
                    if node.at_id.is_some() {
                        target.at_id = node.at_id.clone();
                    }
                    if node.at_type.is_some() {
                        target.at_type = node.at_type.clone();
                    }
                    if node.disabled.is_some() {
                        target.disabled = node.disabled;
                    }
                    if node.cond_if.is_some() {
                        target.cond_if = node.cond_if.clone();
                    }
                    merge_fields(&mut target.fields, &node.fields);
                }
                None => {
                    let mut cloned = node.clone();
                    strip_unset_markers(&mut cloned.fields);
                    merged.nodes.push(cloned);
                }
            }
        }
    }

    merged
}

fn merge_fields(target: &mut IndexMap<String, Value>, incoming: &IndexMap<String, Value>) {
    for (key, val) in incoming {
        if is_unset(val) {
            target.shift_remove(key);
            continue;
        }
        if let Some(merged_val) = try_merge_directive(target.get(key), val) {
            target.insert(key.clone(), merged_val);
            continue;
        }
        match (target.get_mut(key), val) {
            (Some(Value::Object(existing_obj)), Value::Object(incoming_obj)) => {
                merge_json_objects(existing_obj, incoming_obj);
            }
            _ => {
                target.insert(key.clone(), val.clone());
            }
        }
    }
}

fn merge_json_objects(target: &mut Map<String, Value>, incoming: &Map<String, Value>) {
    for (key, val) in incoming {
        if is_unset(val) {
            target.remove(key);
            continue;
        }
        if let Some(merged_val) = try_merge_directive(target.get(key), val) {
            target.insert(key.clone(), merged_val);
            continue;
        }
        match (target.get_mut(key), val) {
            (Some(Value::Object(existing_obj)), Value::Object(incoming_obj)) => {
                merge_json_objects(existing_obj, incoming_obj);
            }
            _ => {
                target.insert(key.clone(), val.clone());
            }
        }
    }
}

fn strip_unset_markers(fields: &mut IndexMap<String, Value>) {
    fields.retain(|_, v| !is_unset(v));
}

fn is_unset(val: &Value) -> bool {
    val.as_object()
        .and_then(|o| o.get("$unset"))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn try_merge_directive(existing: Option<&Value>, incoming: &Value) -> Option<Value> {
    let obj = incoming.as_object()?;
    let mode = obj.get("$merge")?.as_str()?;
    let items = obj.get("items")?.as_array()?.clone();

    let mut base = existing
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    match mode {
        "replace" => Some(Value::Array(items)),
        "append" => {
            for item in items {
                if !base.contains(&item) {
                    base.push(item);
                }
            }
            Some(Value::Array(base))
        }
        "remove" => {
            base.retain(|existing_item| {
                !items.iter().any(|rem| {
                    if rem == existing_item {
                        return true;
                    }
                    match (
                        existing_item.get("@id").and_then(Value::as_str),
                        rem.get("@id").and_then(Value::as_str),
                    ) {
                        (Some(a), Some(b)) => a == b,
                        _ => false,
                    }
                })
            });
            Some(Value::Array(base))
        }
        _ => None,
    }
}

fn eval_value(
    val: &Value,
    field_name: Option<&str>,
    vars: &Map<String, Value>,
    base_host: Option<&AllowedHost>,
    node_id: Option<&str>,
    diagnostics: &mut Vec<Diagnostic>,
) -> Option<Value> {
    match val {
        Value::Null => None,
        Value::Bool(b) => Some(Value::Bool(*b)),
        Value::Number(n) => Some(Value::Number(n.clone())),
        Value::String(s) => {
            let resolved = resolve_string(s, vars)?;
            Some(normalize_field_value(
                field_name,
                resolved,
                base_host,
                node_id,
                diagnostics,
            ))
        }
        Value::Array(arr) => {
            let mut out = Vec::new();
            for item in arr {
                if let Some(evaluated) =
                    eval_value(item, field_name, vars, base_host, node_id, diagnostics)
                {
                    if !is_empty_value(&evaluated) {
                        out.push(evaluated);
                    }
                }
            }
            if out.is_empty() {
                None
            } else {
                Some(Value::Array(out))
            }
        }
        Value::Object(obj) => {
            if let Some(cond) = obj.get("$if").and_then(Value::as_str) {
                if !is_truthy(lookup(vars, cond)) {
                    return None;
                }
            }

            if let Some(repeat_spec) = obj.get("$repeat").and_then(Value::as_object) {
                return eval_repeat(
                    repeat_spec,
                    field_name,
                    vars,
                    base_host,
                    node_id,
                    diagnostics,
                );
            }

            let mut out = Map::new();
            for (k, v) in obj {
                if k.starts_with('$') {
                    continue;
                }
                if let Some(evaluated) =
                    eval_value(v, Some(k.as_str()), vars, base_host, node_id, diagnostics)
                {
                    if !is_empty_value(&evaluated) {
                        out.insert(k.clone(), evaluated);
                    }
                }
            }

            let has_non_type = out.keys().any(|k| k != "@type");
            if out.is_empty() || !has_non_type {
                None
            } else {
                Some(Value::Object(out))
            }
        }
    }
}

fn eval_repeat(
    spec: &Map<String, Value>,
    field_name: Option<&str>,
    vars: &Map<String, Value>,
    base_host: Option<&AllowedHost>,
    node_id: Option<&str>,
    diagnostics: &mut Vec<Diagnostic>,
) -> Option<Value> {
    let source = spec.get("source").and_then(Value::as_str)?;
    let template = spec.get("template")?;
    let on_invalid = spec
        .get("on_invalid")
        .and_then(Value::as_str)
        .unwrap_or("skip_warn");

    let items = lookup(vars, source).and_then(Value::as_array)?;
    if items.is_empty() {
        return None;
    }

    let mut result = Vec::new();
    for (idx, item) in items.iter().enumerate() {
        let mut scoped_vars = vars.clone();
        let mut item_obj = item.as_object().cloned().unwrap_or_default();
        item_obj.insert("index".to_string(), Value::from(idx as u64));
        item_obj.insert("position".to_string(), Value::from((idx + 1) as u64));

        for (k, v) in &item_obj {
            scoped_vars.insert(format!("item.{k}"), v.clone());
        }
        scoped_vars.insert("item".to_string(), Value::Object(item_obj));

        match eval_value(
            template,
            None,
            &scoped_vars,
            base_host,
            node_id,
            diagnostics,
        ) {
            Some(v) if !is_empty_value(&v) => result.push(v),
            _ => {
                let severity = if on_invalid == "fail" {
                    Severity::Error
                } else {
                    Severity::Warning
                };
                diagnostics.push(Diagnostic {
                    layer: GateLayer::SchemaCore,
                    severity,
                    code: "REPEAT_INVALID_ITEM".to_string(),
                    node_id: node_id.map(ToString::to_string),
                    field: field_name.map(ToString::to_string),
                    message: format!(
                        "Item at index {idx} in '{source}' produced an empty/invalid element"
                    ),
                });
            }
        }
    }

    if result.is_empty() {
        None
    } else {
        Some(Value::Array(result))
    }
}

fn normalize_field_value(
    field_name: Option<&str>,
    val: Value,
    base_host: Option<&AllowedHost>,
    node_id: Option<&str>,
    diagnostics: &mut Vec<Diagnostic>,
) -> Value {
    let Some(name) = field_name else {
        return val;
    };

    match name {
        "telephone" => {
            if let Value::String(ref s) = val {
                let trimmed = s.trim();
                if !trimmed.is_empty() {
                    if trimmed.starts_with('+') {
                        if let Some(e164) = normalize_phone_e164(trimmed) {
                            return Value::String(e164);
                        }
                    } else {
                        diagnostics.push(Diagnostic {
                            layer: GateLayer::SecuritySanity,
                            severity: Severity::Warning,
                            code: "PHONE_NO_COUNTRY_CODE".to_string(),
                            node_id: node_id.map(ToString::to_string),
                            field: Some("telephone".to_string()),
                            message: format!(
                                "Telephone '{trimmed}' has no country code ('+'); kept original value"
                            ),
                        });
                    }
                }
            }
            val
        }
        "price" => {
            if let PriceParseResult::Valid(p) = parse_price(&val) {
                if let Some(num) = serde_json::Number::from_f64(p) {
                    return Value::Number(num);
                }
            }
            val
        }
        "priceCurrency" => {
            if let Value::String(ref s) = val {
                if let Some(iso) = normalize_currency_iso4217(s) {
                    return Value::String(iso);
                }
            }
            val
        }
        "datePublished" | "dateModified" => {
            if let Value::String(ref s) = val {
                if !s.trim().is_empty() {
                    if let Some(iso) = normalize_date_iso8601(s) {
                        return Value::String(iso);
                    }
                    diagnostics.push(Diagnostic {
                        layer: GateLayer::SchemaCore,
                        severity: Severity::Error,
                        code: "INVALID_DATE_FORMAT".to_string(),
                        node_id: node_id.map(ToString::to_string),
                        field: Some(name.to_string()),
                        message: format!(
                            "Invalid ISO 8601 date '{s}' for '{name}'; expected YYYY-MM-DD"
                        ),
                    });
                }
            }
            val
        }
        "url" | "embedUrl" | "contentUrl" | "thumbnailUrl" | "sameAs" | "item" | "@id" | "logo"
        | "image" => {
            if let Value::String(ref s) = val {
                if let Ok(norm) = normalize_url_with_base(s, base_host) {
                    return Value::String(norm.into_inner());
                }
            }
            val
        }
        _ => val,
    }
}

fn fallback_at_id(
    raw_at_id: &str,
    base_host: Option<&AllowedHost>,
    node_url: Option<&str>,
) -> Option<String> {
    let hash_idx = raw_at_id.find('#')?;
    let fragment = &raw_at_id[hash_idx..];
    if fragment.len() <= 1 {
        return None;
    }
    if let Some(host) = base_host {
        return Some(format!("https://{}/{fragment}", host.as_ref()));
    }
    if let Some(url) = node_url {
        let trimmed = url.trim();
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("http://") || lower.starts_with("https://") {
            let base = trimmed.split('#').next().unwrap_or(trimmed);
            return Some(format!("{base}{fragment}"));
        }
    }
    None
}

fn is_empty_value(val: &Value) -> bool {
    match val {
        Value::Null => true,
        Value::String(s) => s.trim().is_empty(),
        Value::Array(a) => a.is_empty(),
        Value::Object(o) => o.is_empty(),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::AllowedHost;
    use serde_json::json;

    #[test]
    fn merged_graph_accessors_and_default_ir_version() {
        let doc: GraphDocument = serde_json::from_value(json!({
            "nodes": [{
                "id": "org",
                "@id": "https://example.com/#org",
                "@type": "Organization",
                "fields": {
                    "name": "Agency",
                    "telephone": "+38 (050) 123-45-67",
                    "datePublished": "2026-12-11 10:00:00Z",
                    "url": "/about/?utm_source=x",
                    "empty_str": "",
                    "empty_arr": [],
                    "empty_obj": {},
                    "null_val": null
                }
            }]
        }))
        .unwrap();
        assert_eq!(doc.ir_version, 1);

        let merged = (RawLayers {
            global: Some(doc),
            template: None,
            override_doc: None,
            variables: Map::new(),
            base_host: Some(AllowedHost::try_new("example.com").unwrap()),
            is_paginated: false,
            previous_price: Some(123.45),
            previous_prices: HashMap::new(),
        })
        .merge();

        assert_eq!(merged.previous_price(), Some(123.45));
        assert!(merged.compile_diagnostics().is_empty());
        let node = &merged.compiled_jsonld()["@graph"][0];
        assert_eq!(node["telephone"], "+380501234567");
        assert_eq!(node["datePublished"], "2026-12-11T10:00:00Z");
        assert_eq!(node["url"], "https://example.com/about/");
        assert!(node.get("empty_str").is_none());
        assert!(node.get("empty_arr").is_none());
        assert!(node.get("empty_obj").is_none());
        assert!(node.get("null_val").is_none());
    }

    #[test]
    fn nested_object_merge_unset_replace_remove_and_repeat_positions() {
        let global: GraphDocument = serde_json::from_value(json!({
            "nodes": [{
                "id": "p",
                "@id": "https://example.com/#p",
                "@type": "Product",
                "fields": {
                    "name": "Prod",
                    "tags": ["a", "b", "c"],
                    "refs": [{"@id": "#1"}, {"@id": "#2"}],
                    "meta": {
                        "keep": "1",
                        "drop": "2",
                        "deep": { "a": "x", "b": "y" }
                    },
                    "unset_on_new": { "$unset": true }
                }
            }, {
                "id": "empty_node",
                "@id": "https://example.com/#empty",
                "@type": "Thing",
                "fields": { "description": "" }
            }]
        }))
        .unwrap();

        let template: GraphDocument = serde_json::from_value(json!({
            "nodes": [{
                "id": "p",
                "fields": {
                    "tags": { "$merge": "remove", "items": ["b"] },
                    "refs": { "$merge": "remove", "items": [{"@id": "#1"}] },
                    "meta": {
                        "drop": { "$unset": true },
                        "deep": { "b": "z", "c": "w" }
                    },
                    "conditional": {
                        "$if": "show_cond",
                        "@type": "Thing",
                        "name": "Shown"
                    }
                }
            }]
        }))
        .unwrap();

        let override_doc: GraphDocument = serde_json::from_value(json!({
            "nodes": [{
                "id": "p",
                "fields": {
                    "tags": { "$merge": "replace", "items": ["only"] },
                    "steps": {
                        "$repeat": {
                            "source": "items",
                            "template": {
                                "@type": "ListItem",
                                "position": "{{item.position}}",
                                "name": "{{item.label}}"
                            }
                        }
                    },
                    "faq": {
                        "$repeat": {
                            "source": "faq_items",
                            "template": {
                                "@type": "Question",
                                "name": "{{item.q}}"
                            }
                        }
                    }
                }
            }]
        }))
        .unwrap();

        let vars = json!({
            "show_cond": false,
            "items": [
                { "label": "First" },
                { "label": "Second" }
            ],
            "faq_items": [
                { "q": "Q1" },
                { "q": "" }
            ]
        })
        .as_object()
        .cloned()
        .unwrap();

        let merged = (RawLayers {
            global: Some(global),
            template: Some(template),
            override_doc: Some(override_doc),
            variables: vars,
            base_host: None,
            is_paginated: false,
            previous_price: None,
            previous_prices: HashMap::new(),
        })
        .merge();

        let graph = merged.compiled_jsonld()["@graph"].as_array().unwrap();
        assert_eq!(graph.len(), 1); // empty_node stripped
        let p = &graph[0];
        assert!(p.get("unset_on_new").is_none());
        assert!(p.get("conditional").is_none());
        assert_eq!(p["tags"], json!(["only"]));
        assert_eq!(p["refs"], json!([{"@id": "#2"}]));
        assert_eq!(p["meta"]["keep"], "1");
        assert!(p["meta"].get("drop").is_none());
        assert_eq!(p["meta"]["deep"], json!({"a": "x", "b": "z", "c": "w"}));

        let steps = p["steps"].as_array().unwrap();
        assert_eq!(steps.len(), 2);
        assert_eq!(steps[0]["position"], 1);
        assert_eq!(steps[1]["position"], 2);
        let diag_codes: Vec<&str> = merged
            .compile_diagnostics()
            .iter()
            .map(|d| d.code.as_str())
            .collect();
        assert_eq!(diag_codes.len(), 2, "{diag_codes:?}");
        assert!(
            diag_codes.contains(&"REPEAT_INVALID_ITEM"),
            "{diag_codes:?}"
        );
        assert!(diag_codes.contains(&"NODE_DROPPED_EMPTY"), "{diag_codes:?}");
    }

    #[test]
    fn trailing_slash_site_url_does_not_produce_double_slashes() {
        let global: GraphDocument = serde_json::from_value(json!({
            "ir_version": 1,
            "nodes": [{
                "id": "node_org",
                "@id": "{{site.url}}/#organization",
                "@type": "Organization",
                "fields": {
                    "name": "Agency Commerce",
                    "url": "{{site.url}}/",
                    "logo": "{{site.url}}/assets/logo.png",
                    "image": "{{site.url}}//uploads/hero.png"
                }
            }]
        }))
        .unwrap();

        let vars = json!({
            "site.url": "https://shop.example.com/"
        })
        .as_object()
        .cloned()
        .unwrap();

        let merged = (RawLayers {
            global: Some(global),
            template: None,
            override_doc: None,
            variables: vars,
            base_host: Some(AllowedHost::try_new("shop.example.com").unwrap()),
            is_paginated: false,
            previous_price: None,
            previous_prices: HashMap::new(),
        })
        .merge();

        let graph = merged.compiled_jsonld()["@graph"].as_array().unwrap();
        assert_eq!(graph.len(), 1);
        let org = &graph[0];
        assert_eq!(org["@id"], "https://shop.example.com/#organization");
        assert_eq!(org["url"], "https://shop.example.com/");
        assert_eq!(org["logo"], "https://shop.example.com/assets/logo.png");
        assert_eq!(org["image"], "https://shop.example.com/uploads/hero.png");
    }
}
