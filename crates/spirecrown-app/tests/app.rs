use tauri::Manager;
use tauri::test::{MockRuntime, mock_builder};
use tauri::utils::config::{Config, FrontendDist, WebviewUrl, WindowConfig};

fn config() -> Config {
    spirecrown_app::context::<MockRuntime>().config().clone()
}

fn main_window() -> WindowConfig {
    config().app.windows.into_iter().next().expect("a window")
}

/// The CSP's sources for one directive.
fn sources(directive: &str) -> Vec<String> {
    let csp = config().app.security.csp.expect("a CSP").to_string();
    let found = csp
        .split(';')
        .map(str::trim)
        .find_map(|each| each.strip_prefix(directive)?.strip_prefix(' '))
        .unwrap_or_else(|| panic!("no {directive} in {csp}"));
    found.split_whitespace().map(String::from).collect()
}

// The pages are in the binary, and the window loads them from the app's origin, only with
// custom-protocol, as in a real build; without it the window loads the dev server.
#[test]
#[cfg_attr(
    not(feature = "custom-protocol"),
    ignore = "needs --features custom-protocol"
)]
fn embeds_the_built_site() {
    let context = spirecrown_app::context::<MockRuntime>();
    assert_eq!(
        context.config().build.frontend_dist,
        Some(FrontendDist::Directory("../../web/dist".into()))
    );
    let assets = context.assets();
    for page in ["index.html", "play.html", "team.html"] {
        assert!(assets.get(&page.into()).is_some(), "{page}");
    }
    let wasm = assets
        .iter()
        .filter(|(path, _)| path.ends_with(".wasm"))
        .count();
    assert_eq!(wasm, 1);
}

#[test]
fn configures_the_window() {
    let window = main_window();
    assert_eq!(window.label, "main");
    assert!(!window.create);
    assert_eq!(window.url, WebviewUrl::App("play.html".into()));
    assert_eq!(window.title, "Spirecrown");
    assert_eq!((window.width, window.height), (1280.0, 800.0));
    assert_eq!(
        (window.min_width, window.min_height),
        (Some(480.0), Some(600.0))
    );
    // The View menu zooms, not Tauri's page script, whose count starts over at each page load.
    assert!(!window.zoom_hotkeys_enabled);
}

#[test]
fn csp_allows_only_the_site() {
    let script = sources("script-src");
    assert!(script.contains(&"'wasm-unsafe-eval'".into()));
    assert!(!script.contains(&"'unsafe-inline'".into()));
    assert!(!script.contains(&"'unsafe-eval'".into()));

    let connect = sources("connect-src");
    assert!(connect.contains(&"https://spirecrown.com".into()));
    assert!(connect.contains(&"wss://spirecrown.com".into()));
    assert!(
        connect.iter().all(|source| !source.contains('*')),
        "{connect:?}"
    );
}

#[test]
#[cfg_attr(
    not(feature = "custom-protocol"),
    ignore = "needs --features custom-protocol"
)]
fn opens_the_board_on_the_app_origin() {
    let app = mock_builder()
        .build(spirecrown_app::context())
        .expect("the mock app");
    spirecrown_app::open_window(&app).expect("the window");
    let window = app.get_webview_window("main").expect("the main window");
    let expected = if cfg!(windows) {
        "http://tauri.localhost/play.html"
    } else {
        "tauri://localhost/play.html"
    };
    assert_eq!(window.url().expect("an address").as_str(), expected);
}
