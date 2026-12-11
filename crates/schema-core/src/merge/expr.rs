use serde_json::{Map, Value};

pub(super) fn lookup<'a>(vars: &'a Map<String, Value>, path: &str) -> Option<&'a Value> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(exact) = vars.get(trimmed) {
        return Some(exact);
    }

    let mut parts = trimmed.split('.');
    let first = parts.next()?;
    let mut curr = vars.get(first)?;
    for part in parts {
        curr = curr.get(part)?;
    }
    Some(curr)
}

pub(super) fn is_truthy(val: Option<&Value>) -> bool {
    match val {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(_)) => true,
        Some(Value::String(s)) => !s.trim().is_empty(),
        Some(Value::Array(arr)) => !arr.is_empty(),
        Some(Value::Object(obj)) => !obj.is_empty(),
    }
}

pub(super) fn eval_expression(expr: &str, vars: &Map<String, Value>) -> Option<Value> {
    for part in split_fallbacks(expr) {
        let token = part.trim();
        if token.is_empty() {
            continue;
        }
        if let Some(lit) = parse_quoted_literal(token) {
            if !lit.trim().is_empty() {
                return Some(Value::String(lit));
            }
            continue;
        }
        if let Some(val) = lookup(vars, token) {
            if is_truthy(Some(val)) {
                return Some(val.clone());
            }
        }
    }
    None
}

pub(super) fn resolve_string(input: &str, vars: &Map<String, Value>) -> Option<Value> {
    let trimmed = input.trim();
    if let Some(inner) = strip_single_mustache(trimmed) {
        return eval_expression(inner, vars);
    }

    if !input.contains("{{") {
        return Some(Value::String(input.to_string()));
    }

    let mut out = String::with_capacity(input.len());
    let mut rest = input;

    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after_open = &rest[start + 2..];
        let Some(end) = after_open.find("}}") else {
            out.push_str(&rest[start..]);
            rest = "";
            break;
        };
        let expr = &after_open[..end];
        let resolved = eval_expression(expr, vars)?;
        match resolved {
            Value::String(s) => out.push_str(&s),
            Value::Number(n) => out.push_str(&n.to_string()),
            Value::Bool(b) => out.push_str(if b { "true" } else { "false" }),
            _ => return None,
        }
        rest = &after_open[end + 2..];
    }
    out.push_str(rest);

    if out.trim().is_empty() {
        None
    } else {
        Some(Value::String(out))
    }
}

fn strip_single_mustache(s: &str) -> Option<&str> {
    if !(s.starts_with("{{") && s.ends_with("}}")) {
        return None;
    }
    let inner = &s[2..s.len() - 2];
    if inner.contains("{{") || inner.contains("}}") {
        return None;
    }
    Some(inner)
}

fn parse_quoted_literal(token: &str) -> Option<String> {
    if token.len() >= 2
        && ((token.starts_with('"') && token.ends_with('"'))
            || (token.starts_with('\'') && token.ends_with('\'')))
    {
        Some(token[1..token.len() - 1].to_string())
    } else {
        None
    }
}

fn split_fallbacks(expr: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut last = 0;

    for (idx, ch) in expr.char_indices() {
        match ch {
            '\'' if !in_double => in_single = !in_single,
            '"' if !in_single => in_double = !in_double,
            '|' if !in_single && !in_double => {
                parts.push(&expr[last..idx]);
                last = idx + 1;
            }
            _ => {}
        }
    }
    parts.push(&expr[last..]);
    parts
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn is_truthy_handles_all_json_variants() {
        assert!(!is_truthy(None));
        assert!(!is_truthy(Some(&Value::Null)));
        assert!(!is_truthy(Some(&Value::Bool(false))));
        assert!(is_truthy(Some(&Value::Bool(true))));
        assert!(is_truthy(Some(&json!(0))));
        assert!(!is_truthy(Some(&json!(""))));
        assert!(!is_truthy(Some(&json!("   "))));
        assert!(is_truthy(Some(&json!("ok"))));
        assert!(!is_truthy(Some(&json!([]))));
        assert!(is_truthy(Some(&json!([1]))));
        assert!(!is_truthy(Some(&json!({}))));
        assert!(is_truthy(Some(&json!({"a": 1}))));
    }

    #[test]
    fn eval_expression_handles_quoted_literals_with_pipes() {
        let vars = Map::new();
        assert_eq!(
            eval_expression("missing | '' | 'a|b'", &vars),
            Some(Value::String("a|b".to_string()))
        );
        assert_eq!(
            eval_expression("missing | \"\" | \"x|y\"", &vars),
            Some(Value::String("x|y".to_string()))
        );
        assert_eq!(eval_expression("missing | \"\"", &vars), None);
        assert_eq!(eval_expression("a", &vars), None);
    }

    #[test]
    fn resolve_string_interpolates_types_and_handles_edge_cases() {
        let vars = json!({
            "num": 42,
            "flag": true,
            "name": "item"
        })
        .as_object()
        .cloned()
        .unwrap();

        assert_eq!(
            resolve_string("id={{num}}-{{flag}}-{{name}}", &vars),
            Some(Value::String("id=42-true-item".to_string()))
        );
        assert_eq!(resolve_string("{{num}}", &vars), Some(json!(42)));
        assert_eq!(resolve_string("{{missing}}", &vars), None);
        assert_eq!(resolve_string("prefix-{{missing}}", &vars), None);
        assert_eq!(
            resolve_string("unclosed-{{var", &vars),
            Some(Value::String("unclosed-{{var".to_string()))
        );
        assert_eq!(
            resolve_string("{{num}}-{{name}}", &vars),
            Some(Value::String("42-item".to_string()))
        );
        assert_eq!(
            resolve_string("   ", &vars),
            Some(Value::String("   ".to_string()))
        );
    }
}
