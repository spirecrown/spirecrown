use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::json;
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

/// Whether the text is a minisign public key, as `tauri signer generate` writes it, in base64: an
/// untrusted comment, then the base64 of 42 bytes starting `Ed`.
fn is_public_key(text: &str) -> bool {
    let Some(decoded) = STANDARD
        .decode(text)
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
    else {
        return false;
    };
    let lines: Vec<&str> = decoded.lines().collect();
    let [comment, key] = lines.as_slice() else {
        return false;
    };
    let key = STANDARD.decode(key).unwrap_or_default();
    comment.starts_with("untrusted comment:") && key.len() == 42 && key.starts_with(b"Ed")
}

#[test]
fn configures_the_updater() {
    let updater = &config().plugins.0["updater"];
    assert_eq!(
        updater["endpoints"],
        json!(["https://spirecrown.com/download/latest.json"])
    );
    assert_eq!(updater["requireSignedVersion"], json!(true));
    assert!(matches!(
        updater.get("allowDowngrades"),
        None | Some(serde_json::Value::Bool(false))
    ));
    assert!(updater.get("dangerousInsecureTransportProtocol").is_none());
    let pubkey = updater["pubkey"].as_str().expect("a pubkey");
    assert!(pubkey.is_empty() || is_public_key(pubkey), "{pubkey}");
}

// Review: every bundle made the updater's artifacts, which a build without the signing key can't,
// and a local release build checked for updates, offering to replace itself with a download its
// empty pubkey couldn't verify. Only the release configuration, which release.yml builds with,
// does either.
#[test]
fn only_the_release_build_checks_for_updates() {
    // The CLI reads these from the files; the context built into the app leaves them out.
    let read =
        |text: &str| serde_json::from_str::<serde_json::Value>(text).expect("a configuration");
    let base = read(include_str!("../tauri.conf.json"));
    let release = read(include_str!("../tauri.release.json"));
    assert!(base["bundle"].get("createUpdaterArtifacts").is_none());
    assert!(base["build"].get("features").is_none());
    assert_eq!(release["bundle"]["createUpdaterArtifacts"], json!(true));
    assert_eq!(release["build"]["features"], json!(["updater"]));
}

#[test]
fn reads_a_minisign_public_key() {
    // A public key made by `tauri signer generate` for this test only.
    let key = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEVERkQ2MEUzQjFGQTQ2NzAKUldSd1J2cXg0MkQ5N1ZSL3licjQ0U2ZlS0xYeXc2RVVYUDh2Zk1RVzE5Ylhnc01xUklLNHQ3bzAK";
    assert!(is_public_key(key));
    assert!(!is_public_key("not a key"));
    assert!(!is_public_key(
        &STANDARD.encode("untrusted comment: x\nRWQ=\n")
    ));
}
