//! Spirecrown as a desktop and phone app: the site's pages, built into the binary, in the system
//! webview. A desktop build for release checks for a newer version at launch and asks before
//! installing it. On the phones, links to the site's play and team pages, and tapped turn
//! notifications, open in the app.

use tauri::webview::NewWindowResponse;
use tauri::{App, AppHandle, Context, Manager, Runtime, Url, WebviewWindowBuilder};

#[cfg(any(target_os = "macos", windows, target_os = "linux"))]
pub mod update;
#[cfg(desktop)]
mod zoom;

/// The site, whose play and team pages open in the app, at their addresses with or without
/// `.html`: the site links the clean ones, and links shared before then end in `.html`.
const SITE_HOST: &str = "spirecrown.com";
const LINKED_PAGES: [&str; 4] = ["/play", "/team", "/play.html", "/team.html"];

/// Gives the app's configuration and its pages, built in from `web/dist`.
pub fn context<R: Runtime>() -> Context<R> {
    tauri::generate_context!()
}

/// Says whether a page is one of the app's own, which the window may show.
///
/// The app's pages come from exactly `tauri://localhost`, or `http://tauri.localhost` on Windows
/// and Android; in a debug build, from Vite's dev server on `http://localhost` too. Tauri treats
/// the same host on another scheme or port as a remote page, and so does this.
pub fn stays_in_app(url: &Url) -> bool {
    let (scheme, host) = if cfg!(any(windows, target_os = "android")) {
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

/// The app's own address for a link to the site's play or team page, on `app`'s origin, with the
/// link's query and fragment, which carry the room and the team; None for any other link.
pub fn app_address(link: &Url, app: &Url) -> Option<Url> {
    let linked = link.scheme() == "https"
        && link.host_str() == Some(SITE_HOST)
        && link.username().is_empty()
        && link.password().is_none()
        && link.port().is_none()
        && LINKED_PAGES.contains(&link.path());
    if !linked {
        return None;
    }
    let mut address = app.join(link.path()).ok()?;
    address.set_query(link.query());
    address.set_fragment(link.fragment());
    Some(address)
}

/// The invite link to a room, for a tapped notification; None unless the room is ten lowercase
/// letters or digits. The page checks the exact alphabet.
pub fn room_link(room: &str) -> Option<Url> {
    let plain = room.len() == 10
        && room
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit());
    plain
        .then(|| Url::parse(&format!("https://{SITE_HOST}/play?room={room}")).ok())
        .flatten()
}

/// Shows a link to the site's play or team page in the main window, on the app's own origin.
pub fn open_link<R: Runtime>(app: &AppHandle<R>, link: &Url) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let address = window.url().ok().and_then(|here| app_address(link, &here));
    if let Some(address) = address {
        let _ = window.navigate(address);
    }
}

/// Hands an address that isn't the app's to the system, if it is one the browser should open;
/// anything else goes nowhere.
fn leave<R: Runtime>(app: &AppHandle<R>, url: &Url) {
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
        open_outside(app, url);
    }
}

#[cfg(desktop)]
fn open_outside<R: Runtime>(_app: &AppHandle<R>, url: &Url) {
    let _ = open::that_detached(url.as_str());
}

#[cfg(mobile)]
fn open_outside<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    use tauri_plugin_opener::OpenerExt;
    let _ = app.opener().open_url(url.as_str(), None::<&str>);
}

/// Says whether the window may show an address, handing one outside the app to the system.
/// Navigations and new windows both come through here, so the app's own pages never leave it.
fn admits<R: Runtime>(app: &AppHandle<R>, url: &Url) -> bool {
    let stays = stays_in_app(url);
    if !stays {
        leave(app, url);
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
    let (navigating, opening) = (app.handle().clone(), app.handle().clone());
    WebviewWindowBuilder::from_config(app, config)?
        .on_navigation(move |url| admits(&navigating, url))
        .on_new_window(move |url, _features| {
            admits(&opening, &url);
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

/// On the phones, opens the link the app was started from, and each one after, in the window.
#[cfg(mobile)]
fn follow_links<R: Runtime>(app: &App<R>) {
    use tauri_plugin_deep_link::DeepLinkExt;
    let links = app.deep_link();
    let first = links.get_current().ok().flatten().unwrap_or_default();
    if let Some(link) = first.first() {
        open_link(app.handle(), link);
    }
    let handle = app.handle().clone();
    links.on_open_url(move |event| {
        if let Some(link) = event.urls().first() {
            open_link(&handle, link);
        }
    });
}

/// Runs the app until its window closes.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = zoom::add(builder);
    #[cfg(feature = "webdriver")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(mobile)]
    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(spirecrown_phone::init(|app, room| {
            if let Some(link) = room_link(&room) {
                open_link(app, &link);
            }
        }));
    builder
        .setup(|app| {
            open_window(app)?;
            #[cfg(mobile)]
            follow_links(app);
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
        let (here, elsewhere) = if cfg!(any(windows, target_os = "android")) {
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

    #[test]
    fn site_links_open_in_the_app() {
        let link = |address: &str, app: &str| {
            app_address(&Url::parse(address).unwrap(), &Url::parse(app).unwrap())
                .map(|url| url.to_string())
        };
        let invite = "https://spirecrown.com/play?room=k7m2q9xr4t";
        assert_eq!(
            link(invite, "tauri://localhost/").as_deref(),
            Some("tauri://localhost/play?room=k7m2q9xr4t")
        );
        assert_eq!(
            link(invite, "http://tauri.localhost/team?x=1#y").as_deref(),
            Some("http://tauri.localhost/play?room=k7m2q9xr4t")
        );
        assert_eq!(
            link(
                "https://spirecrown.com/team#t=ABC&n=Mine",
                "tauri://localhost/"
            )
            .as_deref(),
            Some("tauri://localhost/team#t=ABC&n=Mine")
        );
        // Links shared before the site linked its clean addresses.
        assert_eq!(
            link(
                "https://spirecrown.com/play.html?room=k7m2q9xr4t",
                "tauri://localhost/"
            )
            .as_deref(),
            Some("tauri://localhost/play.html?room=k7m2q9xr4t")
        );
        assert_eq!(
            link(
                "https://spirecrown.com/team.html#t=ABC&n=Mine",
                "tauri://localhost/"
            )
            .as_deref(),
            Some("tauri://localhost/team.html#t=ABC&n=Mine")
        );
    }

    #[test]
    fn other_links_stay_out() {
        for address in [
            "http://spirecrown.com/play.html",
            "https://example.com/play.html",
            "https://spirecrown.com.example.com/play.html",
            "https://user@spirecrown.com/play.html",
            "https://spirecrown.com:8443/play.html",
            "https://spirecrown.com/player",
            "https://spirecrown.com/play/",
            "https://spirecrown.com/download/macos",
            "https://spirecrown.com/api/rooms",
            "https://spirecrown.com/",
        ] {
            let app = Url::parse("tauri://localhost/").unwrap();
            assert_eq!(
                app_address(&Url::parse(address).unwrap(), &app),
                None,
                "{address}"
            );
        }
    }

    #[test]
    fn room_links_name_a_room() {
        assert_eq!(
            room_link("k7m2q9xr4t").map(String::from).as_deref(),
            Some("https://spirecrown.com/play?room=k7m2q9xr4t")
        );
        for room in ["K7M2Q9XR4T", "k7m2q9xr4", "k7m2q9xr4t&x=1", ""] {
            assert_eq!(room_link(room), None, "{room}");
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
