use std::env;
use std::process::ExitCode;
use std::sync::Arc;

use api_server::adapters::{
    http::{self, RouterConfig},
    memory::InMemoryStore,
    postgres::PgStore,
};
use api_server::application::AppService;

#[tokio::main]
async fn main() -> ExitCode {
    let bind_addr = env::var("API_BIND").unwrap_or_else(|_| "127.0.0.1:8080".to_string());
    let dev_mode = !matches!(
        env::var("DEV_MODE").as_deref(),
        Ok("0") | Ok("false") | Ok("FALSE")
    );
    let listener = match tokio::net::TcpListener::bind(&bind_addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("Failed to bind {bind_addr}: {e}");
            return ExitCode::FAILURE;
        }
    };

    if let Ok(db_url) = env::var("DATABASE_URL") {
        let store = match PgStore::connect_and_migrate(&db_url).await {
            Ok(s) => s,
            Err(e) => {
                eprintln!("PostgreSQL initialization failed: {e}");
                return ExitCode::FAILURE;
            }
        };
        let service = match AppService::new(store) {
            Ok(s) => Arc::new(s),
            Err(e) => {
                eprintln!("Failed to initialize AppService: {e}");
                return ExitCode::FAILURE;
            }
        };
        println!(
            "Agency Schema Ops API listening on http://{bind_addr} (PostgreSQL, dev_mode={dev_mode})"
        );
        let router = http::build_router_with_config(
            service,
            RouterConfig {
                dev_mode,
                storage_engine: "postgresql".to_string(),
            },
        );
        if let Err(e) = axum::serve(listener, router).await {
            eprintln!("Server error: {e}");
            return ExitCode::FAILURE;
        }
    } else {
        let service = match AppService::new(InMemoryStore::default()) {
            Ok(s) => Arc::new(s),
            Err(e) => {
                eprintln!("Failed to initialize AppService: {e}");
                return ExitCode::FAILURE;
            }
        };
        println!(
            "Agency Schema Ops API listening on http://{bind_addr} (InMemoryStore, dev_mode={dev_mode}; set DATABASE_URL for PostgreSQL)"
        );
        let router = http::build_router_with_config(
            service,
            RouterConfig {
                dev_mode,
                storage_engine: "in_memory".to_string(),
            },
        );
        if let Err(e) = axum::serve(listener, router).await {
            eprintln!("Server error: {e}");
            return ExitCode::FAILURE;
        }
    }

    ExitCode::SUCCESS
}
