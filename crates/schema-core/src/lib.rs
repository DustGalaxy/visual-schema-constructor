pub mod domain;
pub mod emit;
pub mod merge;
pub mod normalize;
pub mod validate;

pub use domain::{
    AllowedHost, CoreError, Diagnostic, GateLayer, GateStatus, GraphDocument, LocaleCode, NodeIr,
    NormalizedUrl, PropDef, RawLayers, RuleSet, SafeScriptTag, SchemaVocab, Severity, SourceId,
    TypeDef, TypeRule, TypeValue,
};
pub use emit::EmittedSnapshot;
pub use merge::{merge_layers_raw, MergedGraph};
pub use normalize::{
    normalize_currency_iso4217, normalize_date_iso8601, normalize_phone_e164, normalize_price,
    normalize_url_with_base,
};
pub use validate::{ValidatedGraph, ValidationOutcome};

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CompileOutcome {
    Emitted(EmittedSnapshot),
    Blocked {
        compiled_jsonld: Value,
        diagnostics: Vec<Diagnostic>,
    },
}

/// Executes the full Typestate Pipeline:
/// `RawLayers -> merge() -> validate() -> emit_script()`.
pub fn compile_and_validate(
    input: RawLayers,
    vocab: &SchemaVocab,
    rules: &RuleSet,
) -> Result<CompileOutcome, CoreError> {
    match input.merge().validate(vocab, rules) {
        ValidationOutcome::Passed(validated) => {
            Ok(CompileOutcome::Emitted(validated.emit_script()?))
        }
        ValidationOutcome::Blocked {
            compiled_jsonld,
            diagnostics,
        } => Ok(CompileOutcome::Blocked {
            compiled_jsonld,
            diagnostics,
        }),
    }
}
