use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::domain::{CoreError, Diagnostic, GateStatus, SafeScriptTag};
use crate::validate::ValidatedGraph;

#[derive(Debug, Clone, Serialize)]
pub struct EmittedSnapshot {
    pub compiled_jsonld: Value,
    pub script: SafeScriptTag,
    pub sha256: String,
    pub gate_status: GateStatus,
    pub diagnostics: Vec<Diagnostic>,
}

impl ValidatedGraph {
    /// Transitions `ValidatedGraph` -> `EmittedSnapshot` containing a guaranteed XSS-safe `SafeScriptTag`.
    pub fn emit_script(self) -> Result<EmittedSnapshot, CoreError> {
        let (compiled_jsonld, gate_status, diagnostics) = self.into_parts();
        let raw_json = serde_json::to_string_pretty(&compiled_jsonld)?;
        let escaped = escape_json_for_html_script(&raw_json);
        let script = SafeScriptTag::new_verified(&escaped)?;
        let sha256 = sha256_hex(script.as_str());

        Ok(EmittedSnapshot {
            compiled_jsonld,
            script,
            sha256,
            gate_status,
            diagnostics,
        })
    }
}

pub fn escape_json_for_html_script(raw_json: &str) -> String {
    raw_json
        .replace('<', "\\u003c")
        .replace('>', "\\u003e")
        .replace('&', "\\u0026")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029")
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{GraphDocument, RawLayers, RuleSet, SchemaVocab};
    use crate::validate::ValidationOutcome;
    use serde_json::{json, Map};

    #[test]
    fn sha256_hex_matches_known_vector() {
        assert_eq!(
            sha256_hex("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn emit_script_produces_non_empty_sha256() {
        let doc: GraphDocument = serde_json::from_value(json!({
            "ir_version": 1,
            "nodes": [{
                "id": "org",
                "@id": "https://example.com/#org",
                "@type": "Organization",
                "fields": { "name": "Org", "url": "https://example.com/" }
            }]
        }))
        .unwrap();

        let ValidationOutcome::Passed(validated) = (RawLayers {
            global: Some(doc),
            template: None,
            override_doc: None,
            variables: Map::new(),
            base_host: None,
            is_paginated: false,
            previous_price: None,
            previous_prices: std::collections::HashMap::new(),
        })
        .merge()
        .validate(
            &SchemaVocab::minimal_builtin(),
            &RuleSet::mvp_default().unwrap(),
        ) else {
            unreachable!("expected valid graph");
        };

        let emitted = validated.emit_script().unwrap();
        assert_eq!(emitted.sha256.len(), 64);
        assert_eq!(emitted.sha256, sha256_hex(emitted.script.as_str()));
    }
}
