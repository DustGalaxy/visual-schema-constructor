use std::collections::{HashMap, HashSet, VecDeque};

use serde::{Deserialize, Serialize};

use super::error::CoreError;
use super::vocab::SchemaVocab;

const DEFAULT_RULES_JSON: &str = include_str!("../../../../data/rules/google-rich-results.v1.json");

fn default_rule_kind() -> String {
    "rich_results".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TypeRule {
    #[serde(default = "default_rule_kind")]
    pub kind: String,
    #[serde(default)]
    pub verified_at: Option<String>,
    #[serde(default)]
    pub source_url: Option<String>,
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

    /// Finds the rule for `ty` or its nearest ancestor in `vocab` using breadth-first search.
    pub fn find_nearest_rule<'a>(
        &'a self,
        ty: &'a str,
        vocab: &'a SchemaVocab,
    ) -> Option<(&'a str, &'a TypeRule)> {
        if let Some(rule) = self.types.get(ty) {
            return Some((ty, rule));
        }

        let mut visited: HashSet<&str> = HashSet::new();
        let mut queue: VecDeque<&str> = VecDeque::new();
        visited.insert(ty);
        if let Some(def) = vocab.types.get(ty) {
            for parent in &def.parents {
                if visited.insert(parent.as_str()) {
                    queue.push_back(parent.as_str());
                }
            }
        }

        while let Some(curr) = queue.pop_front() {
            if let Some(rule) = self.types.get(curr) {
                return Some((curr, rule));
            }
            if let Some(def) = vocab.types.get(curr) {
                for parent in &def.parents {
                    if visited.insert(parent.as_str()) {
                        queue.push_back(parent.as_str());
                    }
                }
            }
        }

        None
    }
}
