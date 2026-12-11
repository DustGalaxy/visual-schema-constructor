use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

use serde::Deserialize;
use serde_json::Value;

#[derive(Debug, Deserialize)]
struct BoundariesConfig {
    crates: HashMap<String, CrateRule>,
    modules: HashMap<String, Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct CrateRule {
    allowed_workspace_deps: Vec<String>,
    forbidden_deps: Vec<String>,
}

fn main() -> ExitCode {
    let root = find_workspace_root();
    match check_all_boundaries(&root) {
        Ok(summary) => {
            println!("{summary}");
            ExitCode::SUCCESS
        }
        Err(errors) => {
            eprintln!("Architectural boundary violations detected:");
            for err in errors {
                eprintln!("  - {err}");
            }
            ExitCode::FAILURE
        }
    }
}

fn find_workspace_root() -> PathBuf {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    manifest_dir
        .parent()
        .and_then(Path::parent)
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn check_all_boundaries(root: &Path) -> Result<String, Vec<String>> {
    let config_path = root.join("arch-boundaries.json");
    let raw_cfg = fs::read_to_string(&config_path)
        .map_err(|e| vec![format!("Failed to read {}: {e}", config_path.display())])?;
    let cfg: BoundariesConfig = serde_json::from_str(&raw_cfg)
        .map_err(|e| vec![format!("Invalid arch-boundaries.json: {e}")])?;

    let mut errors = Vec::new();
    let crate_count = check_crate_boundaries(root, &cfg, &mut errors);
    let module_count = check_schema_core_layers(root, &cfg, &mut errors);

    if errors.is_empty() {
        Ok(format!(
            "arch-check OK: verified {crate_count} workspace crates and {module_count} schema-core layers"
        ))
    } else {
        Err(errors)
    }
}

fn check_crate_boundaries(root: &Path, cfg: &BoundariesConfig, errors: &mut Vec<String>) -> usize {
    let output = match Command::new("cargo")
        .args(["metadata", "--format-version", "1", "--no-deps"])
        .current_dir(root)
        .output()
    {
        Ok(o) if o.status.success() => o,
        Ok(o) => {
            errors.push(format!(
                "cargo metadata failed: {}",
                String::from_utf8_lossy(&o.stderr)
            ));
            return 0;
        }
        Err(e) => {
            errors.push(format!("Failed to execute cargo metadata: {e}"));
            return 0;
        }
    };

    let meta: Value = match serde_json::from_slice(&output.stdout) {
        Ok(v) => v,
        Err(e) => {
            errors.push(format!("Failed to parse cargo metadata JSON: {e}"));
            return 0;
        }
    };

    let packages = meta
        .get("packages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let workspace_names: HashSet<String> = packages
        .iter()
        .filter_map(|p| {
            p.get("name")
                .and_then(Value::as_str)
                .map(ToString::to_string)
        })
        .collect();

    for pkg in &packages {
        let Some(name) = pkg.get("name").and_then(Value::as_str) else {
            continue;
        };
        let Some(rule) = cfg.crates.get(name) else {
            errors.push(format!(
                "Workspace crate '{name}' is missing from arch-boundaries.json"
            ));
            continue;
        };

        let deps = pkg
            .get("dependencies")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        for dep in deps {
            let Some(dep_name) = dep.get("name").and_then(Value::as_str) else {
                continue;
            };
            if rule.forbidden_deps.iter().any(|f| f == dep_name) {
                errors.push(format!(
                    "Crate '{name}' depends on forbidden crate '{dep_name}'"
                ));
            }
            if workspace_names.contains(dep_name)
                && !rule.allowed_workspace_deps.iter().any(|a| a == dep_name)
            {
                errors.push(format!(
                    "Crate '{name}' depends on workspace crate '{dep_name}', which is not in allowed_workspace_deps"
                ));
            }
        }
    }

    packages.len()
}

fn check_schema_core_layers(
    root: &Path,
    cfg: &BoundariesConfig,
    errors: &mut Vec<String>,
) -> usize {
    let src_dir = root.join("crates").join("schema-core").join("src");
    let entries = match fs::read_dir(&src_dir) {
        Ok(e) => e,
        Err(err) => {
            errors.push(format!("Failed to read {}: {err}", src_dir.display()));
            return 0;
        }
    };

    let mut checked_layers = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };

        if path.is_dir() {
            let Some(allowed) = cfg.modules.get(name) else {
                errors.push(format!(
                    "Layer 'schema-core::{name}' is not registered in arch-boundaries.json"
                ));
                continue;
            };
            checked_layers += 1;
            check_rs_files_in_dir(&path, name, allowed, errors);
        } else if path.extension().and_then(|s| s.to_str()) == Some("rs") {
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            let Some(allowed) = cfg.modules.get(stem) else {
                errors.push(format!(
                    "Module 'schema-core::{stem}' is not registered in arch-boundaries.json"
                ));
                continue;
            };
            checked_layers += 1;
            check_rs_file(&path, stem, allowed, errors);
        }
    }

    checked_layers
}

fn check_rs_files_in_dir(dir: &Path, layer: &str, allowed: &[String], errors: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            check_rs_files_in_dir(&p, layer, allowed, errors);
        } else if p.extension().and_then(|s| s.to_str()) == Some("rs") {
            check_rs_file(&p, layer, allowed, errors);
        }
    }
}

fn check_rs_file(path: &Path, layer: &str, allowed: &[String], errors: &mut Vec<String>) {
    let Ok(content) = fs::read_to_string(path) else {
        return;
    };

    for (line_no, raw_line) in content.lines().enumerate() {
        let line = raw_line.split("//").next().unwrap_or("").trim();
        if let Some(rest) = line.strip_prefix("use crate::") {
            let target_mod = rest.split([':', ';', ' ', '{']).next().unwrap_or("").trim();
            if !target_mod.is_empty()
                && target_mod != layer
                && target_mod != "self"
                && target_mod != "super"
                && !allowed.iter().any(|m| m == target_mod)
            {
                errors.push(format!(
                    "{} (line {}): forbidden import 'crate::{target_mod}' in layer '{layer}' (allowed: {:?})",
                    path.display(),
                    line_no + 1,
                    allowed
                ));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforce_workspace_boundaries() {
        let root = find_workspace_root();
        let res = check_all_boundaries(&root);
        assert!(
            res.is_ok(),
            "Architectural boundary violations: {:?}",
            res.err()
        );
    }
}
