use std::collections::HashMap;

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::types::AllowedHost;

fn default_ir_version() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GraphDocument {
    #[serde(default = "default_ir_version")]
    pub ir_version: u32,
    #[serde(default)]
    pub nodes: Vec<NodeIr>,
}

impl Default for GraphDocument {
    fn default() -> Self {
        Self {
            ir_version: 1,
            nodes: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum TypeValue {
    Single(String),
    Multiple(Vec<String>),
}

impl TypeValue {
    pub fn as_vec(&self) -> Vec<&str> {
        match self {
            TypeValue::Single(s) => vec![s.as_str()],
            TypeValue::Multiple(v) => v.iter().map(|s| s.as_str()).collect(),
        }
    }

    pub fn to_json(&self) -> Value {
        match self {
            TypeValue::Single(s) => Value::String(s.clone()),
            TypeValue::Multiple(v) => Value::Array(v.iter().cloned().map(Value::String).collect()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct NodeIr {
    pub id: String,
    #[serde(rename = "@id", default, skip_serializing_if = "Option::is_none")]
    pub at_id: Option<String>,
    #[serde(rename = "@type", default, skip_serializing_if = "Option::is_none")]
    pub at_type: Option<TypeValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled: Option<bool>,
    #[serde(rename = "$if", default, skip_serializing_if = "Option::is_none")]
    pub cond_if: Option<String>,
    #[serde(default)]
    pub fields: IndexMap<String, Value>,
}

/// Entry stage of the Typestate compilation pipeline.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RawLayers {
    pub global: Option<GraphDocument>,
    pub template: Option<GraphDocument>,
    pub override_doc: Option<GraphDocument>,
    #[serde(default)]
    pub variables: Map<String, Value>,
    pub base_host: Option<AllowedHost>,
    #[serde(default)]
    pub is_paginated: bool,
    pub previous_price: Option<f64>,
    #[serde(default)]
    pub previous_prices: HashMap<String, f64>,
}
