//! The check for a new version at launch, and the question before installing it.
//!
//! The updater accepts only versions newer than the installed one whose signature carries their
//! version (`plugins.updater` in `tauri.conf.json`), so a forged manifest can't force a downgrade.

use tauri::{AppHandle, Runtime};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogBuilder, MessageDialogButtons, MessageDialogKind,
};
use tauri_plugin_updater::UpdaterExt;

macro_rules! failed {
    () => {
        "The update couldn't be installed. Spirecrown will offer it again the next time it opens."
    };
}

/// The question that offers a new version.
pub fn prompt(version: &str) -> String {
    format!(
        "Spirecrown {version} is available. Install it now? Spirecrown will close and open again, \
         and a game in progress ends."
    )
}

/// What the player is told when the update couldn't be installed. A Mac runs an app opened
/// straight from its download from a read-only copy, which can't be updated in place.
pub fn failure(macos: bool) -> &'static str {
    if macos {
        concat!(
            "Move Spirecrown to your Applications folder if it isn't there. ",
            failed!()
        )
    } else {
        failed!()
    }
}

/// Shows the dialog and waits, off the async runtime's threads, for the player's answer: whether
/// they chose its first button.
async fn answer<R: Runtime>(dialog: MessageDialogBuilder<R>) -> bool {
    tauri::async_runtime::spawn_blocking(move || dialog.blocking_show())
        .await
        .unwrap_or(false)
}

/// Offers a newer version, if there is one, and installs it and restarts on yes. A check that
/// fails, offline included, says nothing, and the app opens as usual.
pub async fn offer_update<R: Runtime>(app: AppHandle<R>) {
    let found = match app.updater() {
        Ok(updater) => updater.check().await,
        Err(error) => Err(error),
    };
    let Ok(Some(update)) = found else { return };
    let question = app
        .dialog()
        .message(prompt(&update.version))
        .title("Update available")
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Install and restart".into(),
            "Later".into(),
        ));
    if !answer(question).await {
        return;
    }
    if update.download_and_install(|_, _| {}, || {}).await.is_ok() {
        app.restart();
    }
    let failed = app
        .dialog()
        .message(failure(cfg!(target_os = "macos")))
        .title("Update not installed")
        .kind(MessageDialogKind::Error)
        .buttons(MessageDialogButtons::OkCustom("OK".into()));
    answer(failed).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompt_names_the_version() {
        assert_eq!(
            prompt("0.3.0"),
            "Spirecrown 0.3.0 is available. Install it now? Spirecrown will close and open again, \
             and a game in progress ends."
        );
    }

    #[test]
    fn failure_tells_a_mac_to_use_applications() {
        let everywhere = "The update couldn't be installed. Spirecrown will offer it again the next time it opens.";
        assert_eq!(failure(false), everywhere);
        assert!(
            failure(true)
                .starts_with("Move Spirecrown to your Applications folder if it isn't there.")
        );
        assert!(failure(true).ends_with(failure(false)));
    }
}
