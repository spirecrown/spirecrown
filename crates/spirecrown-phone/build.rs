/// The commands the page may call; each needs a permission, which the build writes.
const COMMANDS: &[&str] = &[
    "notification_state",
    "request_notifications",
    "notification_target",
    "open_settings",
    "keep_awake",
    "share",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();
    // Turn notifications need the push entitlement in the app's Xcode project (gen/apple); release
    // builds take `production` from the App Store profile.
    #[cfg(target_os = "macos")]
    tauri_plugin::mobile::update_entitlements(|entitlements| {
        entitlements.insert("aps-environment".into(), "development".into());
    })
    .expect("the iOS app's entitlements");
}
