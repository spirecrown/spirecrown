//! The phone apps' native side, a Tauri plugin named `phone`, in Kotlin (`android/`) and Swift
//! (`ios/`). The page asks it six things: whether the app may notify, to ask the player, the
//! app's notification address, to open the app's settings, to keep the screen on, and to share a
//! link. A tapped notification names its room, which reaches Rust through a channel. On the
//! desktop the plugin is empty, so that the workspace builds everywhere.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Runtime};

#[cfg(any(target_os = "android", target_os = "ios"))]
mod mobile;

/// The push service a notification address belongs to: Firebase Cloud Messaging on Android, and
/// on iOS Apple's, or its sandbox for a debug build, which Xcode installs.
pub fn push_service(ios: bool, debug: bool) -> &'static str {
    match (ios, debug) {
        (false, _) => "fcm",
        (true, true) => "apns-sandbox",
        (true, false) => "apns",
    }
}

/// The plugin; `on_open` is given the room of each notification the player taps.
pub fn init<R: Runtime>(
    on_open: impl Fn(&AppHandle<R>, String) + Send + Sync + 'static,
) -> TauriPlugin<R> {
    let builder = Builder::new("phone");
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let builder = mobile::wire(builder, on_open);
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let _ = on_open;
    builder.build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_build_names_its_push_service() {
        assert_eq!(push_service(false, true), "fcm");
        assert_eq!(push_service(false, false), "fcm");
        assert_eq!(push_service(true, true), "apns-sandbox");
        assert_eq!(push_service(true, false), "apns");
    }

    #[test]
    fn the_desktop_plugin_is_empty() {
        let app = tauri::test::mock_builder()
            .plugin(init(|_app, _room| {
                unreachable!("no notification on the desktop")
            }))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("the mock app");
        drop(app);
    }
}
