//! Runs the mock server standalone: `cargo run -p gembarq-mock-server -- [port]` (default 8080).

#[tokio::main]
async fn main() {
    let port: u16 = std::env::args()
        .nth(1)
        .and_then(|p| p.parse().ok())
        .unwrap_or(8080);
    let server = gembarq_mock_server::spawn_on(([127, 0, 0, 1], port).into()).await;
    println!("gembarq mock server listening on {}", server.url());
    std::future::pending::<()>().await;
}
