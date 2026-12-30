use bolero::check;
use schema_core::{
    compile_and_validate, normalize_url_with_base, CompileOutcome, GraphDocument, RawLayers,
    RuleSet, SchemaVocab,
};
use serde_json::{json, Map, Value};

fn expect_emitted(outcome: CompileOutcome) -> schema_core::EmittedSnapshot {
    match outcome {
        CompileOutcome::Emitted(s) => s,
        CompileOutcome::Blocked { diagnostics, .. } => {
            unreachable!("expected emitted snapshot, got blocked: {diagnostics:?}")
        }
    }
}

#[test]
fn prop_url_normalization_is_idempotent() {
    check!()
        .with_type::<(String, u16, bool)>()
        .for_each(|(slug, page, use_https)| {
            let clean_slug: String = slug
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                .take(24)
                .collect();
            let scheme = if *use_https { "HTTPS" } else { "http" };
            let raw = format!(
                "{scheme}://Example.COM/{clean_slug}/?utm_source=google&fbclid=abc&page={page}"
            );

            let once = normalize_url_with_base(&raw, None).unwrap();
            let twice = normalize_url_with_base(once.as_ref(), None).unwrap();
            assert_eq!(once, twice);
        });
}

#[test]
fn prop_url_strips_utm_preserves_pagination() {
    check!()
        .with_type::<(String, u32)>()
        .for_each(|(utm_key, page_num)| {
            let safe_key: String = utm_key
                .chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .take(12)
                .collect();
            let raw = format!(
                "https://example.com/blog/page/{page_num}/?utm_{safe_key}=val&gclid=xyz&page={page_num}"
            );
            let normalized = normalize_url_with_base(&raw, None).unwrap();
            let s = normalized.as_ref();
            assert!(!s.contains("utm_"));
            assert!(!s.contains("gclid="));
            assert!(s.contains(&format!("/page/{page_num}/")));
            assert!(s.contains(&format!("page={page_num}")));
        });
}

#[test]
fn prop_safe_script_tag_xss_proof_and_valid_json() {
    let vocab = SchemaVocab::minimal_builtin();
    let rules = RuleSet::mvp_default().unwrap();

    check!().with_type::<String>().for_each(|arbitrary| {
        let payload = format!("Prefix </script></ScRiPt><!-- ]]>\u{2028}\u{2029} {arbitrary}");
        let doc: GraphDocument = serde_json::from_value(json!({
            "ir_version": 1,
            "nodes": [
                {
                    "id": "node_org",
                    "@id": "https://example.com/#org",
                    "@type": "Organization",
                    "fields": {
                        "name": payload,
                        "url": "https://example.com/"
                    }
                }
            ]
        }))
        .unwrap();

        let out = expect_emitted(
            compile_and_validate(
                RawLayers {
                    global: Some(doc),
                    template: None,
                    override_doc: None,
                    variables: Map::new(),
                    base_host: None,
                    is_paginated: false,
                    previous_price: None,
                    previous_prices: std::collections::HashMap::new(),
                },
                &vocab,
                &rules,
            )
            .unwrap(),
        );

        let full = out.script.as_str();
        let inner = full
            .strip_prefix("<script type=\"application/ld+json\">\n")
            .unwrap()
            .strip_suffix("\n</script>")
            .unwrap();

        assert!(!inner.to_ascii_lowercase().contains("</script"));
        assert!(!inner.contains("<!--"));
        assert!(!inner.contains("]]>"));
        assert!(!inner.contains('\u{2028}'));
        assert!(!inner.contains('\u{2029}'));

        let reparsed: Value = serde_json::from_str(inner).unwrap();
        assert_eq!(reparsed["@graph"][0]["name"], payload);
    });
}

#[test]
fn prop_merge_priority_and_determinism() {
    let vocab = SchemaVocab::minimal_builtin();
    let rules = RuleSet::mvp_default().unwrap();

    check!()
        .with_type::<(String, String, String)>()
        .for_each(|(g_name, t_name, o_name)| {
            let clean = |s: &str, fallback: &str| -> String {
                let c: String = s.chars().filter(|ch| !ch.is_control()).take(32).collect();
                if c.trim().is_empty() {
                    fallback.to_string()
                } else {
                    c
                }
            };
            let gn = clean(g_name, "GlobalName");
            let tn = clean(t_name, "TemplateName");
            let on = clean(o_name, "OverrideName");

            let make_node = |name: &str| -> GraphDocument {
                serde_json::from_value(json!({
                    "ir_version": 1,
                    "nodes": [{
                        "id": "node_org",
                        "@id": "https://example.com/#org",
                        "@type": "Organization",
                        "fields": {
                            "name": name,
                            "url": "https://example.com/"
                        }
                    }]
                }))
                .unwrap()
            };

            let layers = RawLayers {
                global: Some(make_node(&gn)),
                template: Some(make_node(&tn)),
                override_doc: Some(make_node(&on)),
                variables: Map::new(),
                base_host: None,
                is_paginated: false,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            };

            let out1 =
                expect_emitted(compile_and_validate(layers.clone(), &vocab, &rules).unwrap());
            let out2 = expect_emitted(compile_and_validate(layers, &vocab, &rules).unwrap());

            assert_eq!(out1.compiled_jsonld["@graph"][0]["name"], on);
            assert_eq!(out1.script, out2.script);
            assert_eq!(out1.sha256, out2.sha256);
        });
}
