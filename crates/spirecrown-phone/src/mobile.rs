// The plugin on the phones: the page's six commands go to the native plugin, and a tapped
// notification's room comes back from it on a channel.
use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::plugin::{Builder, PluginHandle};
use tauri::{AppHandle, Manager, Runtime, command};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_phone);

/// The native plugin, as Rust reaches it.
struct Native<R: Runtime>(PluginHandle<R>);

/// A command's answer, or what went wrong, for the page.
type Answer<T> = Result<T, String>;

#[derive(Deserialize)]
struct Permission {
    state: String,
}

#[derive(Deserialize)]
struct Token {
    token: String,
}

/// Where the room sends this phone's notifications: the protocol's `PushTarget`.
#[derive(Serialize)]
struct Target {
    service: &'static str,
    token: String,
}

#[derive(Serialize)]
struct Awake {
    on: bool,
}

#[derive(Serialize)]
struct Shared {
    text: String,
    url: String,
}

#[derive(Deserialize)]
struct Opened {
    room: String,
}

#[derive(Serialize)]
struct OpenHandler {
    handler: Channel,
}

/// Runs a method of the native plugin and reads its answer.
async fn run<R: Runtime, T: for<'de> Deserialize<'de>>(
    app: &AppHandle<R>,
    method: &str,
    args: impl Serialize,
) -> Answer<T> {
    let native = app.state::<Native<R>>().0.clone();
    native
        .run_mobile_plugin_async(method, args)
        .await
        .map_err(|error| error.to_string())
}

#[command]
async fn notification_state<R: Runtime>(app: AppHandle<R>) -> Answer<String> {
    let answer: Permission = run(&app, "notificationState", ()).await?;
    Ok(answer.state)
}

#[command]
async fn request_notifications<R: Runtime>(app: AppHandle<R>) -> Answer<String> {
    let answer: Permission = run(&app, "requestNotifications", ()).await?;
    Ok(answer.state)
}

#[command]
async fn notification_target<R: Runtime>(app: AppHandle<R>) -> Answer<Target> {
    let Token { token } = run(&app, "notificationTarget", ()).await?;
    let service = crate::push_service(cfg!(target_os = "ios"), cfg!(debug_assertions));
    Ok(Target { service, token })
}

#[command]
async fn open_settings<R: Runtime>(app: AppHandle<R>) -> Answer<()> {
    run::<R, IgnoredAny>(&app, "openSettings", ())
        .await
        .map(drop)
}

#[command]
async fn keep_awake<R: Runtime>(app: AppHandle<R>, on: bool) -> Answer<()> {
    run::<R, IgnoredAny>(&app, "keepAwake", Awake { on })
        .await
        .map(drop)
}

#[command]
async fn share<R: Runtime>(app: AppHandle<R>, text: String, url: String) -> Answer<()> {
    run::<R, IgnoredAny>(&app, "share", Shared { text, url })
        .await
        .map(drop)
}

/// Registers the commands and the native plugin, and hands it the channel for tapped
/// notifications.
pub fn wire<R: Runtime>(
    builder: Builder<R>,
    on_open: impl Fn(&AppHandle<R>, String) + Send + Sync + 'static,
) -> Builder<R> {
    builder
        .invoke_handler(tauri::generate_handler![
            notification_state,
            request_notifications,
            notification_target,
            open_settings,
            keep_awake,
            share
        ])
        .setup(move |app, api| {
            #[cfg(target_os = "android")]
            let handle = api.register_android_plugin("com.spirecrown.phone", "PhonePlugin")?;
            #[cfg(target_os = "ios")]
            let handle = api.register_ios_plugin(init_plugin_phone)?;
            let opened = app.clone();
            let handler = Channel::new(move |body| {
                if let Ok(Opened { room }) = body.deserialize() {
                    on_open(&opened, room);
                }
                Ok(())
            });
            handle.run_mobile_plugin::<IgnoredAny>("setOpenHandler", OpenHandler { handler })?;
            app.manage(Native(handle));
            Ok(())
        })
}
