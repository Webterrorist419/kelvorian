use kelvorian::{env, server::App};
#[tokio::main(worker_threads = 2)]
async fn main() {
    let port: u16 = env("KELVORIAN_PORT", "8081")
        .parse()
        .expect("KELVORIAN_PORT");
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
        .await
        .expect("listen");
    let router = App::init().expect("initialize application data").router();
    axum::serve(
        listener,
        router.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .await
    .unwrap();
}
