use std::fs;
use std::path::Path;

use schema_core::{
    compile_and_validate, AllowedHost, CompileOutcome, GraphDocument, RawLayers, RuleSet,
    SchemaVocab,
};
use serde::Deserialize;
use serde_json::{Map, Value};

#[derive(Debug, Deserialize)]
struct ParityFixture {
    name: String,
    input: ParityInput,
    expected_status: String,
    expected_diagnostic_codes: Vec<String>,
    expected_jsonld: Value,
}

#[derive(Debug, Deserialize)]
struct ParityInput {
    global: Option<GraphDocument>,
    template: Option<GraphDocument>,
    override_doc: Option<GraphDocument>,
    #[serde(default)]
    variables: Map<String, Value>,
    base_host: Option<String>,
    #[serde(default)]
    is_paginated: bool,
}

#[test]
#[allow(clippy::disallowed_methods)]
fn test_shared_rust_php_parity_fixtures() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/parity-tests");
    let mut entries: Vec<_> = fs::read_dir(&dir)
        .expect("data/parity-tests directory must exist")
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("json"))
        .collect();
    entries.sort();

    assert!(
        !entries.is_empty(),
        "expected at least one parity fixture in {:?}",
        dir
    );

    let vocab = SchemaVocab::full_schemaorg().unwrap();
    let rules = RuleSet::mvp_default().unwrap();

    for path in entries {
        let raw = fs::read_to_string(&path).unwrap();
        let fixture: ParityFixture = serde_json::from_str(&raw)
            .unwrap_or_else(|e| unreachable!("invalid fixture {}: {e}", path.display()));

        let base_host = fixture
            .input
            .base_host
            .as_deref()
            .and_then(|h| AllowedHost::try_new(h).ok());

        let outcome = compile_and_validate(
            RawLayers {
                global: fixture.input.global,
                template: fixture.input.template,
                override_doc: fixture.input.override_doc,
                variables: fixture.input.variables,
                base_host,
                is_paginated: fixture.input.is_paginated,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            },
            vocab,
            &rules,
        )
        .unwrap();

        let (actual_status, actual_jsonld, diagnostics, rendered_script) = match outcome {
            CompileOutcome::Emitted(snap) => (
                "emitted",
                snap.compiled_jsonld,
                snap.diagnostics,
                Some(snap.script.into_inner()),
            ),
            CompileOutcome::Blocked {
                compiled_jsonld,
                diagnostics,
            } => ("blocked", compiled_jsonld, diagnostics, None),
        };

        assert_eq!(
            actual_status, fixture.expected_status,
            "fixture '{}' status mismatch: diagnostics={diagnostics:?}",
            fixture.name
        );

        assert_eq!(
            actual_jsonld, fixture.expected_jsonld,
            "fixture '{}' jsonld mismatch",
            fixture.name
        );

        let actual_codes: Vec<&str> = diagnostics.iter().map(|d| d.code.as_str()).collect();
        for expected_code in &fixture.expected_diagnostic_codes {
            assert!(
                actual_codes.contains(&expected_code.as_str()),
                "fixture '{}' missing expected diagnostic '{expected_code}'; got {actual_codes:?}",
                fixture.name
            );
        }

        if let Some(script) = rendered_script {
            let inner = script
                .strip_prefix("<script type=\"application/ld+json\">\n")
                .and_then(|s| s.strip_suffix("\n</script>"))
                .unwrap_or(&script);
            let lower = inner.to_ascii_lowercase();
            assert!(
                !lower.contains("</script"),
                "fixture '{}' leaked unescaped </script in output",
                fixture.name
            );
            assert!(
                !inner.contains("<!--") && !inner.contains("]]>"),
                "fixture '{}' leaked unescaped HTML break sequence",
                fixture.name
            );
        }
    }
}
