use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::error::CoreError;

const DEFAULT_RULES_JSON: &str = include_str!("../../../../data/rules/google-rich-results.v1.json");

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TypeRule {
    #[serde(default)]
    pub required: Vec<String>,
    #[serde(default)]
    pub required_any_of: Vec<Vec<String>>,
    #[serde(default)]
    pub recommended: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RuleSet {
    pub version: String,
    pub types: HashMap<String, TypeRule>,
}

impl RuleSet {
    pub fn from_json_str(json: &str) -> Result<Self, CoreError> {
        Ok(serde_json::from_str(json)?)
    }

    pub fn mvp_default() -> Result<Self, CoreError> {
        Self::from_json_str(DEFAULT_RULES_JSON)
    }
}
