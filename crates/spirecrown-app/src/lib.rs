//! Spirecrown as a desktop app: the site's pages, built into the binary, in the system webview.
//! A build for release checks for a newer version at launch and asks before installing it.

use tauri::webview::NewWindowResponse;
use tauri::{App, Context, Runtime, Url, WebviewWindowBuilder};

#[cfg(any(target_os = "macos", windows, target_os = "linux"))]
pub mod update;
mod zoom;

/// Gives the app's configuration and its pages, built in from `web/dist`.
pub fn context<R: Runtime>() -> Context<R> {
    tauri::generate_context!()
}

/// Says whether a page is one of the app's own, which the window may show.
///
/// The app's pages come from exactly `tauri://localhost`, or `http://tauri.localhost` on Windows;
/// in a debug build, from Vite's dev server on `http://localhost` too. Tauri treats the same host
/// on another scheme or port as a remote page, and so does this.
pub fn stays_in_app(url: &Url) -> bool {
    let (scheme, host) = if cfg!(windows) {
        ("http", "tauri.localhost")
    } else {
        ("tauri", "localhost")
    };
    (url.scheme() == scheme && url.host_str() == Some(host) && url.port().is_none())
        || (cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("localhost"))
}

/// Says whether an address outside the app is one the default browser should open: a web page or
/// an email address, never a file or a scheme another app registered.
fn opens_in_browser(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto")
}

/// Hands an address that isn't the app's to the default browser, if it is one the browser should
/// open; anything else goes nowhere.
fn leave(url: &Url) {
    if opens_in_browser(url) {
        // The end-to-end tests read what the browser would open from this file, a line for each
        // address, so they open none.
        #[cfg(feature = "webdriver")]
        if let Some(path) = std::env::var_os("SPIRECROWN_OPENED") {
            use std::io::Write;
            let file = std::fs::File::options()
                .create(true)
                .append(true)
                .open(path);
            let _ = file.and_then(|mut file| writeln!(file, "{url}"));
            return;
        }
        // A system with no browser to open it leaves the link doing nothing, as a blocked pop-up
        // does.
        let _ = open::that_detached(url.as_str());
    }
}

/// Says whether the window may show an address, handing one outside the app to the default
/// browser. Navigations and new windows both come through here, so the app's own pages never
/// reach the browser.
fn admits(url: &Url) -> bool {
    let stays = stays_in_app(url);
    if !stays {
        leave(url);
    }
    stays
}

/// Opens the configured main window, which keeps outside pages out of the app.
///
/// A link to another site, in the page or in a new window, opens in the default browser, and the
/// window stays where it was. A new window for one of the app's own pages opens nowhere.
pub fn open_window<R: Runtime>(app: &App<R>) -> tauri::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .ok_or(tauri::Error::WindowNotFound)?;
    WebviewWindowBuilder::from_config(app, config)?
        .on_navigation(admits)
        .on_new_window(|url, _features| {
            admits(&url);
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

/// Runs the app until its window closes.
pub fn run() {
    let builder = zoom::add(tauri::Builder::default());
    #[cfg(feature = "webdriver")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .setup(|app| {
            open_window(app)?;
            // Only release.yml's builds check; local builds and the end-to-end tests never do.
            #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
            if cfg!(feature = "updater") {
                tauri::async_runtime::spawn(update::offer_update(app.handle().clone()));
            }
            Ok(())
        })
        .run(context())
        .expect("the app failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stays(address: &str) -> bool {
        stays_in_app(&Url::parse(address).unwrap())
    }

    // Review: any address on tauri.localhost stayed, on any scheme or port, and so did any tauri:
    // address. Only the app's one origin on this system stays, as Tauri's own check has it.
    #[test]
    fn app_pages_stay() {
        let (here, elsewhere) = if cfg!(windows) {
            ("http://tauri.localhost", "tauri://localhost")
        } else {
            ("tauri://localhost", "http://tauri.localhost")
        };
        assert!(stays(&format!("{here}/team.html")));
        assert!(stays(&format!("{here}/")));
        assert!(!stays(&format!("{elsewhere}/play.html")));
        assert_eq!(stays("http://localhost:5173/"), cfg!(debug_assertions));
    }

    #[test]
    fn other_pages_leave() {
        for address in [
            "https://spirecrown.com/play.html",
            "https://example.com/",
            "https://tauri.localhost/",
            "http://tauri.localhost:8080/",
            "tauri://localhost:8080/",
            "tauri://other/",
            "file:///etc/hosts",
            "mailto:a@b.c",
        ] {
            assert!(!stays(address), "{address}");
        }
    }

    // Review: every address outside the app went to the system, so a `file:`, `smb:`, or `ms-*:`
    // link would have opened whatever handles it. Only web pages and email addresses open.
    #[test]
    fn only_web_pages_and_email_open_in_the_browser() {
        let opens = |address: &str| opens_in_browser(&Url::parse(address).unwrap());
        for address in [
            "https://example.com/",
            "http://example.com/",
            "mailto:a@b.c",
        ] {
            assert!(opens(address), "{address}");
        }
        for address in [
            "file:///etc/hosts",
            "smb://host/share",
            "ms-settings:privacy",
            "javascript:alert(1)",
            "tel:+15555550100",
        ] {
            assert!(!opens(address), "{address}");
        }
    }
}
