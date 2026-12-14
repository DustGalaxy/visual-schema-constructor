set shell := ["powershell.exe", "-NoLogo", "-Command"]

check:
    cargo fmt --all -- --check
    cargo clippy --workspace --all-targets -- -D warnings
    cargo test --workspace
    cargo check -p schema-core --target wasm32-unknown-unknown
    cargo check -p schema-wasm --target wasm32-unknown-unknown
    cargo deny check
    cargo deny --config deny-wasm.toml --manifest-path crates/schema-wasm/Cargo.toml check

mutants:
    cargo mutants -p schema-core

fuzz:
    cargo bolero test --package schema-core --test invariants prop_safe_script_tag_xss_proof_and_valid_json
