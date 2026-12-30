use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::process;

use schema_core::{PropDef, SchemaVocab, TypeDef};
use serde_json::Value;

fn main() {
    let args: Vec<String> = env::args().collect();
    let mut input_path: Option<String> = None;
    let mut output_path: Option<String> = None;
    let mut strip_descriptions = false;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--input" if i + 1 < args.len() => {
                input_path = Some(args[i + 1].clone());
                i += 2;
            }
            "--output" if i + 1 < args.len() => {
                output_path = Some(args[i + 1].clone());
                i += 2;
            }
            "--strip-descriptions" => {
                strip_descriptions = true;
                i += 1;
            }
            other => {
                eprintln!("Unknown or incomplete argument: {other}");
                print_usage_and_exit();
            }
        }
    }

    let (Some(input), Some(output)) = (input_path, output_path) else {
        print_usage_and_exit();
    };

    let raw = fs::read_to_string(&input).unwrap_or_else(|e| {
        eprintln!("Failed to read input '{input}': {e}");
        process::exit(1);
    });

    let vocab =
        build_vocab_from_jsonld_with_options(&raw, strip_descriptions).unwrap_or_else(|e| {
            eprintln!("Failed to parse Schema.org JSON-LD: {e}");
            process::exit(1);
        });

    let compact = serde_json::to_string(&vocab).unwrap_or_else(|e| {
        eprintln!("Failed to serialize compact vocab: {e}");
        process::exit(1);
    });

    if let Some(parent) = std::path::Path::new(&output).parent() {
        if !parent.as_os_str().is_empty() {
            let _ = fs::create_dir_all(parent);
        }
    }

    fs::write(&output, compact).unwrap_or_else(|e| {
        eprintln!("Failed to write output '{output}': {e}");
        process::exit(1);
    });

    println!(
        "Indexed {} types and {} properties -> {}",
        vocab.types.len(),
        vocab.properties.len(),
        output
    );
}

fn print_usage_and_exit() -> ! {
    eprintln!(
        "Usage: schemaorg-indexer --input <schemaorg-current-https.jsonld> --output <vocab.json> [--strip-descriptions]"
    );
    process::exit(2);
}

pub fn build_vocab_from_jsonld(raw: &str) -> Result<SchemaVocab, String> {
    build_vocab_from_jsonld_with_options(raw, false)
}

pub fn build_vocab_from_jsonld_with_options(
    raw: &str,
    strip_descriptions: bool,
) -> Result<SchemaVocab, String> {
    let root: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    let graph = root
        .get("@graph")
        .and_then(Value::as_array)
        .ok_or_else(|| "Missing @graph array".to_string())?;

    let mut types: BTreeMap<String, TypeDef> = BTreeMap::new();
    let mut properties: BTreeMap<String, PropDef> = BTreeMap::new();

    for entry in graph {
        let Some(obj) = entry.as_object() else {
            continue;
        };
        let Some(raw_id) = obj.get("@id").and_then(Value::as_str) else {
            continue;
        };
        let short_name = strip_prefix(raw_id);
        let entry_types = extract_id_list(obj.get("@type"));

        if entry_types.iter().any(|t| t == "rdfs:Class") {
            let mut parents: Vec<String> = extract_id_list(obj.get("rdfs:subClassOf"))
                .into_iter()
                .map(|s| strip_prefix(&s))
                .collect();
            parents.sort();
            parents.dedup();
            let description = if strip_descriptions {
                String::new()
            } else {
                extract_comment(obj.get("rdfs:comment"))
            };
            types.insert(
                short_name,
                TypeDef {
                    parents,
                    description,
                },
            );
        } else if entry_types.iter().any(|t| t == "rdf:Property") {
            let mut domains: Vec<String> = extract_id_list(obj.get("schema:domainIncludes"))
                .into_iter()
                .map(|s| strip_prefix(&s))
                .collect();
            domains.sort();
            domains.dedup();
            let mut ranges: Vec<String> = extract_id_list(obj.get("schema:rangeIncludes"))
                .into_iter()
                .map(|s| strip_prefix(&s))
                .collect();
            ranges.sort();
            ranges.dedup();
            let description = if strip_descriptions {
                String::new()
            } else {
                extract_comment(obj.get("rdfs:comment"))
            };
            properties.insert(
                short_name,
                PropDef {
                    domains,
                    ranges,
                    description,
                },
            );
        }
    }

    // Google Sitelinks Searchbox uses the de-facto `query-input` property on `SearchAction`
    // which is not formally part of Schema.org RDFa/JSON-LD.
    if types.contains_key("SearchAction") && !properties.contains_key("query-input") {
        properties.insert(
            "query-input".to_string(),
            PropDef {
                domains: vec!["SearchAction".to_string()],
                ranges: vec!["PropertyValueSpecification".to_string(), "Text".to_string()],
                description: String::new(),
            },
        );
    }

    Ok(SchemaVocab {
        version: "schemaorg-current".to_string(),
        types,
        properties,
    })
}

fn strip_prefix(id: &str) -> String {
    if let Some(rest) = id.strip_prefix("schema:") {
        rest.to_string()
    } else if let Some(idx) = id.rfind('/') {
        id[idx + 1..].to_string()
    } else {
        id.to_string()
    }
}

fn extract_id_list(val: Option<&Value>) -> Vec<String> {
    match val {
        Some(Value::String(s)) => vec![s.clone()],
        Some(Value::Object(o)) => o
            .get("@id")
            .and_then(Value::as_str)
            .map(|s| vec![s.to_string()])
            .unwrap_or_default(),
        Some(Value::Array(arr)) => arr
            .iter()
            .flat_map(|item| extract_id_list(Some(item)))
            .collect(),
        _ => Vec::new(),
    }
}

fn extract_comment(val: Option<&Value>) -> String {
    match val {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Object(o)) => o
            .get("@value")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indexes_classes_and_properties() {
        let fixture = r#"{
          "@graph": [
            {
              "@id": "schema:Thing",
              "@type": "rdfs:Class",
              "rdfs:comment": "The most generic type of item."
            },
            {
              "@id": "schema:Product",
              "@type": ["rdfs:Class"],
              "rdfs:subClassOf": { "@id": "schema:Thing" },
              "rdfs:comment": { "@value": "Any offered product or service." }
            },
            {
              "@id": "schema:name",
              "@type": "rdf:Property",
              "schema:domainIncludes": [{ "@id": "schema:Thing" }],
              "schema:rangeIncludes": { "@id": "schema:Text" },
              "rdfs:comment": "The name of the item."
            }
          ]
        }"#;

        let vocab = build_vocab_from_jsonld(fixture).expect("fixture parses");
        assert!(vocab.is_known_type("Product"));
        assert!(vocab.is_subtype_of("Product", "Thing"));
        assert!(vocab.is_property_allowed_for_type("name", "Product"));
        assert_eq!(
            vocab.types["Product"].description,
            "Any offered product or service."
        );
    }
}
