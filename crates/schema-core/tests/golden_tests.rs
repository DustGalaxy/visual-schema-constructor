use schema_core::{
    compile_and_validate, normalize_url_with_base, AllowedHost, CompileOutcome, GateStatus,
    GraphDocument, LocaleCode, RawLayers, RuleSet, SchemaVocab, Severity, SourceId,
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

fn expect_blocked(outcome: CompileOutcome) -> Vec<schema_core::Diagnostic> {
    match outcome {
        CompileOutcome::Blocked { diagnostics, .. } => diagnostics,
        CompileOutcome::Emitted(_) => unreachable!("expected blocked outcome, got emitted"),
    }
}

fn vars_from_json(val: Value) -> Map<String, Value> {
    val.as_object().cloned().unwrap_or_default()
}

#[test]
fn test_nutype_domain_invariants() {
    let host = AllowedHost::try_new("  Example.COM ").unwrap();
    assert_eq!(host.as_ref(), "example.com");

    assert!(AllowedHost::try_new("https://example.com").is_err());
    assert!(AllowedHost::try_new("example.com/path").is_err());
    assert!(AllowedHost::try_new("example.com:8080").is_err());

    let locale = LocaleCode::try_new(" en-US ").unwrap();
    assert_eq!(locale.as_ref(), "en-US");
    assert!(LocaleCode::try_new("english").is_err());

    let url = normalize_url_with_base("/page/2/?utm_source=fb&page=2", Some(&host)).unwrap();
    assert_eq!(url.as_ref(), "https://example.com/page/2/?page=2");

    let src = SourceId::Wp {
        object_type: "post".to_string(),
        id: 142,
    };
    assert_eq!(
        src,
        SourceId::Wp {
            object_type: "post".to_string(),
            id: 142
        }
    );
}

#[test]
fn test_three_level_merge_unset_disable_and_array_merge() {
    let global: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [
            {
                "id": "node_org",
                "@id": "https://example.com/#organization",
                "@type": "Organization",
                "fields": {
                    "name": "Agency Global",
                    "url": "https://example.com/",
                    "telephone": "+1 555 010 9999",
                    "sameAs": ["https://t.me/agency"]
                }
            },
            {
                "id": "node_faq",
                "@id": "{{page.url}}#faq",
                "@type": "FAQPage",
                "fields": {
                    "mainEntity": []
                }
            }
        ]
    }))
    .unwrap();

    let template: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [
            {
                "id": "node_org",
                "fields": {
                    "sameAs": {
                        "$merge": "append",
                        "items": ["https://linkedin.com/company/agency"]
                    }
                }
            }
        ]
    }))
    .unwrap();

    let override_doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [
            {
                "id": "node_faq",
                "disabled": true
            },
            {
                "id": "node_org",
                "fields": {
                    "telephone": { "$unset": true },
                    "sameAs": {
                        "$merge": "append",
                        "items": ["https://youtube.com/@agency"]
                    }
                }
            }
        ]
    }))
    .unwrap();

    let input = RawLayers {
        global: Some(global),
        template: Some(template),
        override_doc: Some(override_doc),
        variables: vars_from_json(json!({ "page.url": "https://example.com/about/" })),
        base_host: Some(AllowedHost::try_new("example.com").unwrap()),
        is_paginated: false,
        previous_price: None,
        previous_prices: std::collections::HashMap::new(),
    };

    let out = expect_emitted(
        compile_and_validate(
            input,
            &SchemaVocab::minimal_builtin(),
            &RuleSet::mvp_default().unwrap(),
        )
        .unwrap(),
    );

    let graph = out.compiled_jsonld["@graph"].as_array().unwrap();
    assert_eq!(graph.len(), 1);
    let org = &graph[0];
    assert!(org.get("telephone").is_none(), "telephone should be unset");
    assert_eq!(
        org["sameAs"],
        json!([
            "https://t.me/agency",
            "https://linkedin.com/company/agency",
            "https://youtube.com/@agency"
        ])
    );
}

#[test]
fn test_variable_fallback_chains_and_nested_lookup() {
    let template: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [
            {
                "id": "node_product",
                "@id": "{{page.url}}#product",
                "@type": "Product",
                "fields": {
                    "name": "{{wc.title | wp.post_title}}",
                    "offers": {
                        "@type": "Offer",
                        "price": "{{wc.sale_price | wc.price | \"99\"}}",
                        "priceCurrency": "{{wc.currency | global.currency | \"usd\"}}"
                    }
                }
            }
        ]
    }))
    .unwrap();

    let input = RawLayers {
        global: None,
        template: Some(template),
        override_doc: None,
        variables: vars_from_json(json!({
            "page": { "url": "https://example.com/p/1" },
            "wp.post_title": "Fallback Product Title",
            "wc.sale_price": "",
            "wc.price": "450,50",
            "global": { "currency": "eur" }
        })),
        base_host: Some(AllowedHost::try_new("example.com").unwrap()),
        is_paginated: false,
        previous_price: None,
        previous_prices: std::collections::HashMap::new(),
    };

    let out = expect_emitted(
        compile_and_validate(
            input,
            &SchemaVocab::minimal_builtin(),
            &RuleSet::mvp_default().unwrap(),
        )
        .unwrap(),
    );

    let product = &out.compiled_jsonld["@graph"][0];
    assert_eq!(product["name"], "Fallback Product Title");
    assert_eq!(product["offers"]["price"], 450.5);
    assert_eq!(product["offers"]["priceCurrency"], "EUR");
}

#[test]
fn test_repeat_faq_items_and_on_invalid_policies() {
    let make_doc = |on_invalid: &str| -> GraphDocument {
        serde_json::from_value(json!({
            "ir_version": 1,
            "nodes": [
                {
                    "id": "node_faq",
                    "@id": "https://example.com/faq/#faq",
                    "@type": "FAQPage",
                    "$if": "acf.faq_items",
                    "fields": {
                        "mainEntity": {
                            "$repeat": {
                                "source": "acf.faq_items",
                                "on_invalid": on_invalid,
                                "template": {
                                    "@type": "Question",
                                    "name": "{{item.question}}",
                                    "acceptedAnswer": {
                                        "@type": "Answer",
                                        "text": "{{item.answer}}"
                                    }
                                }
                            }
                        }
                    }
                }
            ]
        }))
        .unwrap()
    };

    let rules = RuleSet::mvp_default().unwrap();
    let vocab = SchemaVocab::minimal_builtin();

    // 1) Empty array skips FAQPage completely
    let empty_out = expect_emitted(
        compile_and_validate(
            RawLayers {
                global: None,
                template: Some(make_doc("skip_warn")),
                override_doc: None,
                variables: vars_from_json(json!({ "acf.faq_items": [] })),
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
    assert_eq!(empty_out.compiled_jsonld["@graph"], json!([]));
    assert_eq!(empty_out.gate_status, GateStatus::Pass);

    // 2) Broken item with skip_warn -> Warning + keeps valid item
    let warn_out = expect_emitted(
        compile_and_validate(
            RawLayers {
                global: None,
                template: Some(make_doc("skip_warn")),
                override_doc: None,
                variables: vars_from_json(json!({
                    "acf.faq_items": [
                        { "question": "Q1?", "answer": "A1." },
                        { "question": "", "answer": "" }
                    ]
                })),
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
    assert_eq!(warn_out.gate_status, GateStatus::Warning);
    assert_eq!(
        warn_out.compiled_jsonld["@graph"][0]["mainEntity"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    // 3) Broken item with fail -> Blocked
    let fail_out = compile_and_validate(
        RawLayers {
            global: None,
            template: Some(make_doc("fail")),
            override_doc: None,
            variables: vars_from_json(json!({
                "acf.faq_items": [
                    { "question": "Q1?", "answer": "A1." },
                    { "question": "", "answer": "" }
                ]
            })),
            base_host: None,
            is_paginated: false,
            previous_price: None,
            previous_prices: std::collections::HashMap::new(),
        },
        &vocab,
        &rules,
    )
    .unwrap();
    assert!(matches!(fail_out, CompileOutcome::Blocked { .. }));
}

#[test]
fn test_pagination_strips_hidden_rich_blocks() {
    let doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [
            {
                "id": "node_org",
                "@id": "https://example.com/#org",
                "@type": "Organization",
                "fields": { "name": "Brand", "url": "https://example.com/" }
            },
            {
                "id": "node_breadcrumbs",
                "@id": "https://example.com/blog/page/2/#breadcrumbs",
                "@type": "BreadcrumbList",
                "fields": {
                    "itemListElement": [
                        { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://example.com/" }
                    ]
                }
            },
            {
                "id": "node_faq",
                "@id": "https://example.com/blog/#faq",
                "@type": "FAQPage",
                "fields": {
                    "mainEntity": [
                        { "@type": "Question", "name": "Q", "acceptedAnswer": { "@type": "Answer", "text": "A" } }
                    ]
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
                is_paginated: true,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            },
            &SchemaVocab::minimal_builtin(),
            &RuleSet::mvp_default().unwrap(),
        )
        .unwrap(),
    );

    let graph = out.compiled_jsonld["@graph"].as_array().unwrap();
    assert_eq!(graph.len(), 2);
    assert!(graph.iter().all(|n| n["@type"] != "FAQPage"));
}

#[test]
fn test_url_normalization_preserves_pagination_strips_utm() {
    let normalized = normalize_url_with_base(
        "HTTPS://Example.COM/services/?utm_source=google&fbclid=123&page=2&b=1&a=2",
        None,
    )
    .unwrap();
    assert_eq!(
        normalized.as_ref(),
        "https://example.com/services/?a=2&b=1&page=2"
    );

    let host = AllowedHost::try_new("Example.COM").unwrap();
    let rel = normalize_url_with_base("/pricing/?utm_medium=cpc", Some(&host)).unwrap();
    assert_eq!(rel.as_ref(), "https://example.com/pricing/");
}

#[test]
fn test_pre_publish_gate_rich_results_and_price_sanity() {
    let doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [
            {
                "id": "node_a",
                "@id": "https://example.com/#a",
                "@type": "Product",
                "fields": {
                    "brand": { "@id": "https://example.com/#b" },
                    "offers": {
                        "@type": "Offer",
                        "price": -10,
                        "priceCurrency": "USD"
                    }
                }
            },
            {
                "id": "node_b",
                "@id": "https://example.com/#b",
                "@type": "Organization",
                "fields": {
                    "name": "Org",
                    "url": "https://example.com/",
                    "brand": { "@id": "https://example.com/#a" }
                }
            }
        ]
    }))
    .unwrap();

    let diagnostics = expect_blocked(
        compile_and_validate(
            RawLayers {
                global: None,
                template: Some(doc),
                override_doc: None,
                variables: Map::new(),
                base_host: None,
                is_paginated: false,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            },
            SchemaVocab::full_schemaorg().unwrap(),
            &RuleSet::mvp_default().unwrap(),
        )
        .unwrap(),
    );

    let codes: Vec<&str> = diagnostics.iter().map(|d| d.code.as_str()).collect();
    assert!(codes.contains(&"RR_MISSING_REQUIRED"), "codes: {codes:?}");
    assert!(codes.contains(&"SANITY_INVALID_PRICE"), "codes: {codes:?}");
    assert!(!codes.contains(&"ID_CYCLE"), "codes: {codes:?}");
}

#[test]
fn test_xss_escaping_in_rendered_script_and_valid_json() {
    let doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [
            {
                "id": "node_org",
                "@id": "https://example.com/#org",
                "@type": "Organization",
                "fields": {
                    "name": "Evil </script><script>alert(1)</script> <!-- \u{2028} & Co",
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
            &SchemaVocab::minimal_builtin(),
            &RuleSet::mvp_default().unwrap(),
        )
        .unwrap(),
    );

    let script_str = out.script.as_str();
    assert!(!script_str.to_lowercase().contains("</script><script>"));
    assert!(!script_str.contains("<!--"));
    assert!(!script_str.contains('\u{2028}'));
    assert!(script_str.contains("\\u003c/script\\u003e"));
    assert!(script_str.contains("\\u0026"));

    let inner = script_str
        .strip_prefix("<script type=\"application/ld+json\">\n")
        .unwrap()
        .strip_suffix("\n</script>")
        .unwrap();
    let parsed: Value = serde_json::from_str(inner).unwrap();
    assert_eq!(
        parsed["@graph"][0]["name"],
        "Evil </script><script>alert(1)</script> <!-- \u{2028} & Co"
    );
}

#[test]
fn test_at_id_normalization_strips_utm_and_preserves_fragment() {
    let doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [
            {
                "id": "node_product",
                "@id": "{{page.url}}#product",
                "@type": "Product",
                "fields": {
                    "name": "Audit Pro",
                    "brand": { "@id": "/#organization" },
                    "offers": {
                        "@type": "Offer",
                        "price": 450,
                        "priceCurrency": "USD"
                    }
                }
            }
        ]
    }))
    .unwrap();

    let out = expect_emitted(
        compile_and_validate(
            RawLayers {
                global: None,
                template: Some(doc),
                override_doc: None,
                variables: vars_from_json(json!({
                    "page.url": "/products/seo-audit-pro/?utm_source=google"
                })),
                base_host: Some(AllowedHost::try_new("shop.example.com").unwrap()),
                is_paginated: false,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            },
            &SchemaVocab::minimal_builtin(),
            &RuleSet::mvp_default().unwrap(),
        )
        .unwrap(),
    );

    let product = &out.compiled_jsonld["@graph"][0];
    assert_eq!(
        product["@id"],
        "https://shop.example.com/products/seo-audit-pro/#product"
    );
    assert_eq!(
        product["brand"]["@id"],
        "https://shop.example.com/#organization"
    );
}

#[test]
fn test_qa_report_seven_node_regression_fixture() {
    let doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [
            {
                "id": "t1",
                "@id": "https://shop.example.com/#t1",
                "@type": "RoofingContractor",
                "fields": {
                    "name": "US phone, no address",
                    "telephone": "(312) 555-0123"
                }
            },
            {
                "id": "t2",
                "@id": "https://shop.example.com/#t2",
                "@type": "Product",
                "fields": {
                    "name": "Comma price",
                    "offers": { "@type": "Offer", "price": "1,299", "priceCurrency": "USD" }
                }
            },
            {
                "id": "t3",
                "@id": "https://shop.example.com/#t3",
                "@type": "LocalBusiness",
                "fields": {
                    "name": "",
                    "address": ""
                }
            },
            {
                "id": "t4",
                "@id": "https://shop.example.com/#t4",
                "@type": "Service",
                "fields": {
                    "name": "Missing reference",
                    "provider": { "@id": "https://shop.example.com/#missing" }
                }
            },
            {
                "id": "t5",
                "@id": "https://shop.example.com/#t5",
                "@type": "NewsArticle",
                "fields": {
                    "headline": "Bad date",
                    "datePublished": "not a date"
                }
            },
            {
                "id": "t6",
                "@id": "https://shop.example.com/#t6",
                "@type": "Product",
                "fields": {
                    "name": "Bad rating",
                    "aggregateRating": { "@type": "AggregateRating", "ratingValue": "9" }
                }
            },
            {
                "id": "t7",
                "@id": "https://shop.example.com/#t7",
                "@type": "Service",
                "fields": {
                    "name": "Nested business",
                    "provider": { "@type": "LocalBusiness", "name": "No address" }
                }
            }
        ]
    }))
    .unwrap();

    let outcome = compile_and_validate(
        RawLayers {
            global: None,
            template: Some(doc),
            override_doc: None,
            variables: Map::new(),
            base_host: Some(AllowedHost::try_new("shop.example.com").unwrap()),
            is_paginated: false,
            previous_price: None,
            previous_prices: std::collections::HashMap::new(),
        },
        SchemaVocab::full_schemaorg().unwrap(),
        &RuleSet::mvp_default().unwrap(),
    )
    .unwrap();

    let CompileOutcome::Blocked {
        compiled_jsonld,
        diagnostics,
    } = outcome
    else {
        unreachable!("expected Blocked outcome for 7-node QA fixture");
    };

    let has = |node: &str, code: &str, sev: Severity, field: Option<&str>| {
        diagnostics.iter().any(|d| {
            d.node_id.as_deref() == Some(node)
                && d.code == code
                && d.severity == sev
                && (field.is_none() || d.field.as_deref() == field)
        })
    };

    // #t1: phone kept verbatim + warning, and RoofingContractor inherits LocalBusiness required address
    let t1_node = compiled_jsonld["@graph"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["@id"] == "https://shop.example.com/#t1")
        .expect("#t1 present");
    assert_eq!(t1_node["telephone"], "(312) 555-0123");
    assert!(
        has(
            "t1",
            "PHONE_NO_COUNTRY_CODE",
            Severity::Warning,
            Some("telephone")
        ),
        "{diagnostics:?}"
    );
    assert!(
        has(
            "https://shop.example.com/#t1",
            "RR_MISSING_REQUIRED",
            Severity::Error,
            Some("address")
        ),
        "{diagnostics:?}"
    );

    // #t2: ambiguous comma price blocked
    assert!(
        has(
            "https://shop.example.com/#t2",
            "SANITY_AMBIGUOUS_PRICE",
            Severity::Error,
            Some("price")
        ),
        "{diagnostics:?}"
    );

    // #t3: empty block dropped with warning
    assert!(
        has(
            "https://shop.example.com/#t3",
            "NODE_DROPPED_EMPTY",
            Severity::Warning,
            None
        ),
        "{diagnostics:?}"
    );

    // #t4: dangling @id reference warned
    assert!(
        has(
            "https://shop.example.com/#t4",
            "DANGLING_ID_REF",
            Severity::Warning,
            Some("provider")
        ),
        "{diagnostics:?}"
    );

    // #t5: invalid datePublished error + NewsArticle inherits Article recommended fields
    assert!(
        has(
            "t5",
            "INVALID_DATE_FORMAT",
            Severity::Error,
            Some("datePublished")
        ),
        "{diagnostics:?}"
    );
    assert!(
        has(
            "https://shop.example.com/#t5",
            "RR_MISSING_RECOMMENDED",
            Severity::Warning,
            Some("image")
        ),
        "{diagnostics:?}"
    );

    // #t6: AggregateRating missing count error + ratingValue 9 out of default [1, 5] scale
    assert!(
        has(
            "https://shop.example.com/#t6",
            "RR_MISSING_REQUIRED",
            Severity::Error,
            Some("ratingCount")
        ),
        "{diagnostics:?}"
    );
    assert!(
        has(
            "https://shop.example.com/#t6",
            "SANITY_RATING_OUT_OF_RANGE",
            Severity::Error,
            Some("ratingValue")
        ),
        "{diagnostics:?}"
    );

    // #t7: nested LocalBusiness missing address warned (not blocking error)
    assert!(
        has(
            "https://shop.example.com/#t7",
            "RR_MISSING_REQUIRED",
            Severity::Warning,
            Some("address")
        ),
        "{diagnostics:?}"
    );
}

#[test]
fn test_retest_offer_catalog_aggregate_offer_price_spec_dot_price_and_verb() {
    let vocab = SchemaVocab::full_schemaorg().unwrap();
    let rules = RuleSet::mvp_default().unwrap();

    // 1) Service with hasOfferCatalog -> OfferCatalog -> itemListElement -> Offer { itemOffered } (no price)
    let service_doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [{
            "id": "svc",
            "@id": "https://example.com/#svc",
            "@type": "Service",
            "fields": {
                "name": "Roofing Services",
                "hasOfferCatalog": {
                    "@type": "OfferCatalog",
                    "name": "Services",
                    "itemListElement": [{
                        "@type": "Offer",
                        "itemOffered": {
                            "@type": "Service",
                            "name": "Roof Inspection"
                        }
                    }]
                }
            }
        }]
    }))
    .unwrap();
    let svc_out = expect_emitted(
        compile_and_validate(
            RawLayers {
                global: None,
                template: Some(service_doc),
                override_doc: None,
                variables: Map::new(),
                base_host: None,
                is_paginated: false,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            },
            vocab,
            &rules,
        )
        .unwrap(),
    );
    assert!(svc_out
        .diagnostics
        .iter()
        .all(|d| d.severity != Severity::Error));

    // 2) Product with AggregateOffer { lowPrice, priceCurrency }
    let agg_doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [{
            "id": "p_agg",
            "@id": "https://example.com/#p-agg",
            "@type": "Product",
            "fields": {
                "name": "Multi-variant Item",
                "offers": {
                    "@type": "AggregateOffer",
                    "lowPrice": 19.99,
                    "priceCurrency": "USD"
                }
            }
        }]
    }))
    .unwrap();
    let agg_out = expect_emitted(
        compile_and_validate(
            RawLayers {
                global: None,
                template: Some(agg_doc),
                override_doc: None,
                variables: Map::new(),
                base_host: None,
                is_paginated: false,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            },
            vocab,
            &rules,
        )
        .unwrap(),
    );
    assert!(agg_out
        .diagnostics
        .iter()
        .all(|d| d.severity != Severity::Error));

    // 3) Product with Offer { priceSpecification.price }
    let spec_doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [{
            "id": "p_spec",
            "@id": "https://example.com/#p-spec",
            "@type": "Product",
            "fields": {
                "name": "Spec Item",
                "offers": {
                    "@type": "Offer",
                    "priceSpecification": {
                        "@type": "UnitPriceSpecification",
                        "price": 99,
                        "priceCurrency": "USD"
                    }
                }
            }
        }]
    }))
    .unwrap();
    let spec_out = expect_emitted(
        compile_and_validate(
            RawLayers {
                global: None,
                template: Some(spec_doc),
                override_doc: None,
                variables: Map::new(),
                base_host: None,
                is_paginated: false,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            },
            vocab,
            &rules,
        )
        .unwrap(),
    );
    assert!(spec_out
        .diagnostics
        .iter()
        .all(|d| d.severity != Severity::Error));

    // 4) Offer with "price": "1.299" warns SANITY_AMBIGUOUS_PRICE
    let dot_doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [{
            "id": "p_dot",
            "@id": "https://example.com/#p-dot",
            "@type": "Product",
            "fields": {
                "name": "EU Price Item",
                "offers": {
                    "@type": "Offer",
                    "price": "1.299",
                    "priceCurrency": "EUR"
                }
            }
        }]
    }))
    .unwrap();
    let dot_out = expect_emitted(
        compile_and_validate(
            RawLayers {
                global: None,
                template: Some(dot_doc),
                override_doc: None,
                variables: Map::new(),
                base_host: None,
                is_paginated: false,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            },
            vocab,
            &rules,
        )
        .unwrap(),
    );
    assert!(
        dot_out
            .diagnostics
            .iter()
            .any(|d| { d.code == "SANITY_AMBIGUOUS_PRICE" && d.severity == Severity::Warning }),
        "{:?}",
        dot_out.diagnostics
    );

    // 5) Nested AggregateRating missing count emits Error with "requires" (not "recommends")
    let rating_doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [{
            "id": "p_rat",
            "@id": "https://example.com/#p-rat",
            "@type": "Product",
            "fields": {
                "name": "Rated Item",
                "aggregateRating": {
                    "@type": "AggregateRating",
                    "ratingValue": "4.5"
                }
            }
        }]
    }))
    .unwrap();
    let CompileOutcome::Blocked { diagnostics, .. } = compile_and_validate(
        RawLayers {
            global: None,
            template: Some(rating_doc),
            override_doc: None,
            variables: Map::new(),
            base_host: None,
            is_paginated: false,
            previous_price: None,
            previous_prices: std::collections::HashMap::new(),
        },
        vocab,
        &rules,
    )
    .unwrap() else {
        unreachable!("expected Blocked");
    };
    let count_diag = diagnostics
        .iter()
        .find(|d| d.code == "RR_MISSING_REQUIRED" && d.severity == Severity::Error)
        .expect("missing count error");
    assert!(
        count_diag.message.contains("requires"),
        "expected 'requires' in message, got: {}",
        count_diag.message
    );
}

#[test]
fn test_k1_currency_and_availability_validation() {
    let vocab = SchemaVocab::full_schemaorg().unwrap();
    let rules = RuleSet::mvp_default().unwrap();

    // Invalid currency "грн" and invalid availability "в наличии" -> Blocked with both errors
    let bad_doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [{
            "id": "p_bad",
            "@id": "https://example.com/#p-bad",
            "@type": "Product",
            "fields": {
                "name": "Widget",
                "offers": {
                    "@type": "Offer",
                    "price": "199.00",
                    "priceCurrency": "грн",
                    "availability": "в наличии"
                }
            }
        }]
    }))
    .unwrap();

    let diags = expect_blocked(
        compile_and_validate(
            RawLayers {
                global: None,
                template: Some(bad_doc),
                override_doc: None,
                variables: Map::new(),
                base_host: Some(AllowedHost::try_new("example.com").unwrap()),
                is_paginated: false,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            },
            vocab,
            &rules,
        )
        .unwrap(),
    );
    let codes: Vec<&str> = diags
        .iter()
        .filter(|d| d.severity == Severity::Error)
        .map(|d| d.code.as_str())
        .collect();
    assert!(codes.contains(&"INVALID_CURRENCY"), "{codes:?}");
    assert!(codes.contains(&"INVALID_AVAILABILITY"), "{codes:?}");

    // Valid short form ("UAH", "InStock") and full URL ("https://schema.org/InStock") -> Emitted
    for avail in ["InStock", "https://schema.org/InStock"] {
        let good_doc: GraphDocument = serde_json::from_value(json!({
            "ir_version": 1,
            "nodes": [{
                "id": "p_ok",
                "@id": "https://example.com/#p-ok",
                "@type": "Product",
                "fields": {
                    "name": "Widget",
                    "offers": {
                        "@type": "Offer",
                        "price": "199.00",
                        "priceCurrency": "UAH",
                        "availability": avail
                    }
                }
            }]
        }))
        .unwrap();
        let snap = expect_emitted(
            compile_and_validate(
                RawLayers {
                    global: None,
                    template: Some(good_doc),
                    override_doc: None,
                    variables: Map::new(),
                    base_host: Some(AllowedHost::try_new("example.com").unwrap()),
                    is_paginated: false,
                    previous_price: None,
                    previous_prices: std::collections::HashMap::new(),
                },
                vocab,
                &rules,
            )
            .unwrap(),
        );
        assert!(
            !snap
                .diagnostics
                .iter()
                .any(|d| d.code == "INVALID_CURRENCY" || d.code == "INVALID_AVAILABILITY"),
            "{:?}",
            snap.diagnostics
        );
    }
}

#[test]
fn test_k2_url_scheme_validation_blocks_non_http_urls() {
    let vocab = SchemaVocab::full_schemaorg().unwrap();
    let rules = RuleSet::mvp_default().unwrap();

    for bad_url in [
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "ftp://example.com/file",
    ] {
        let doc: GraphDocument = serde_json::from_value(json!({
            "ir_version": 1,
            "nodes": [{
                "id": "p_xss",
                "@id": "https://example.com/#p-xss",
                "@type": "Product",
                "fields": {
                    "name": "Widget",
                    "url": bad_url,
                    "offers": {
                        "@type": "Offer",
                        "price": "100",
                        "priceCurrency": "USD"
                    }
                }
            }]
        }))
        .unwrap();

        let diags = expect_blocked(
            compile_and_validate(
                RawLayers {
                    global: None,
                    template: Some(doc),
                    override_doc: None,
                    variables: Map::new(),
                    base_host: Some(AllowedHost::try_new("example.com").unwrap()),
                    is_paginated: false,
                    previous_price: None,
                    previous_prices: std::collections::HashMap::new(),
                },
                vocab,
                &rules,
            )
            .unwrap(),
        );
        assert!(
            diags.iter().any(|d| d.code == "INVALID_URL"
                && d.severity == Severity::Error
                && d.field.as_deref() == Some("url")),
            "expected INVALID_URL for {bad_url}, got {diags:?}"
        );
    }

    for ok_url in ["https://example.com/p", "http://example.com/p"] {
        let doc: GraphDocument = serde_json::from_value(json!({
            "ir_version": 1,
            "nodes": [{
                "id": "p_ok",
                "@id": "https://example.com/#p-ok",
                "@type": "Product",
                "fields": {
                    "name": "Widget",
                    "url": ok_url,
                    "offers": {
                        "@type": "Offer",
                        "price": "100",
                        "priceCurrency": "USD"
                    }
                }
            }]
        }))
        .unwrap();
        let snap = expect_emitted(
            compile_and_validate(
                RawLayers {
                    global: None,
                    template: Some(doc),
                    override_doc: None,
                    variables: Map::new(),
                    base_host: Some(AllowedHost::try_new("example.com").unwrap()),
                    is_paginated: false,
                    previous_price: None,
                    previous_prices: std::collections::HashMap::new(),
                },
                vocab,
                &rules,
            )
            .unwrap(),
        );
        assert!(!snap.diagnostics.iter().any(|d| d.code == "INVALID_URL"));
    }
}

#[test]
fn test_k5_organization_missing_at_id_warning_and_fallback() {
    let vocab = SchemaVocab::full_schemaorg().unwrap();
    let rules = RuleSet::mvp_default().unwrap();

    // 1) Raw Organization without @id -> emits MISSING_NODE_ID warning
    let no_id_doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [{
            "id": "org_no_id",
            "@type": "Organization",
            "fields": {
                "name": "Acme"
            }
        }]
    }))
    .unwrap();
    let snap_warn = expect_emitted(
        compile_and_validate(
            RawLayers {
                global: Some(no_id_doc),
                template: None,
                override_doc: None,
                variables: Map::new(),
                base_host: Some(AllowedHost::try_new("example.com").unwrap()),
                is_paginated: false,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            },
            vocab,
            &rules,
        )
        .unwrap(),
    );
    assert!(
        snap_warn
            .diagnostics
            .iter()
            .any(|d| d.code == "MISSING_NODE_ID" && d.severity == Severity::Warning),
        "{:?}",
        snap_warn.diagnostics
    );

    // 2) Organization with @id template when page.url & site.url are empty -> falls back to base_host
    let fallback_doc: GraphDocument = serde_json::from_value(json!({
        "ir_version": 1,
        "nodes": [{
            "id": "org_fallback",
            "@id": "{{page.url | site.url}}#organization",
            "@type": "Organization",
            "fields": {
                "name": "Acme"
            }
        }]
    }))
    .unwrap();
    let snap_ok = expect_emitted(
        compile_and_validate(
            RawLayers {
                global: Some(fallback_doc),
                template: None,
                override_doc: None,
                variables: vars_from_json(json!({ "page.url": "", "site.url": "" })),
                base_host: Some(AllowedHost::try_new("example.com").unwrap()),
                is_paginated: false,
                previous_price: None,
                previous_prices: std::collections::HashMap::new(),
            },
            vocab,
            &rules,
        )
        .unwrap(),
    );
    assert_eq!(
        snap_ok.compiled_jsonld["@graph"][0]["@id"],
        "https://example.com/#organization"
    );
    assert!(
        !snap_ok
            .diagnostics
            .iter()
            .any(|d| d.code == "MISSING_NODE_ID"),
        "{:?}",
        snap_ok.diagnostics
    );
}
