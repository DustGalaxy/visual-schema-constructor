use schema_core::{compile_and_validate, RawLayers, RuleSet, SchemaVocab};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn compile_and_validate_json(
    input_json: &str,
    vocab_json: Option<String>,
    rules_json: Option<String>,
) -> Result<String, JsValue> {
    let layers: RawLayers = serde_json::from_str(input_json)
        .map_err(|e| JsValue::from_str(&format!("Invalid input JSON: {e}")))?;

    let custom_vocab = match vocab_json {
        Some(ref json) => Some(
            SchemaVocab::from_json_str(json)
                .map_err(|e| JsValue::from_str(&format!("Invalid vocab JSON: {e}")))?,
        ),
        None => None,
    };
    let vocab: &SchemaVocab = match custom_vocab {
        Some(ref v) => v,
        None => SchemaVocab::full_schemaorg()
            .map_err(|e| JsValue::from_str(&format!("Failed to load built-in vocab: {e}")))?,
    };

    let rules = match rules_json {
        Some(ref json) => RuleSet::from_json_str(json)
            .map_err(|e| JsValue::from_str(&format!("Invalid rules JSON: {e}")))?,
        None => RuleSet::mvp_default()
            .map_err(|e| JsValue::from_str(&format!("Failed to load default rules: {e}")))?,
    };

    let outcome = compile_and_validate(layers, vocab, &rules)
        .map_err(|e| JsValue::from_str(&format!("Compile error: {e}")))?;

    serde_json::to_string(&outcome)
        .map_err(|e| JsValue::from_str(&format!("Serialization error: {e}")))
}

#[wasm_bindgen]
pub fn get_builtin_vocab_json() -> Result<String, JsValue> {
    Ok(SchemaVocab::full_schemaorg_json().to_string())
}

#[wasm_bindgen]
pub fn get_default_rules_json() -> Result<String, JsValue> {
    let rules = RuleSet::mvp_default()
        .map_err(|e| JsValue::from_str(&format!("Failed to load default rules: {e}")))?;
    serde_json::to_string(&rules)
        .map_err(|e| JsValue::from_str(&format!("Serialization error: {e}")))
}
