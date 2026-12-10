//! Zooming the window from the View menu.
//!
//! The webview keeps its zoom from page to page, so the level lives here, beside it, rather than
//! in a page, which would start over at each load.

use std::sync::{Mutex, PoisonError};

use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID};
use tauri::{AppHandle, Builder, Manager, Runtime};

/// The levels the menu steps through, a browser's from half size to three times.
const LEVELS: [f64; 13] = [
    0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0,
];

/// A change the View menu makes to the zoom.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Zoom {
    In,
    Out,
    Reset,
}

/// The View menu's items: ID, label, shortcut, and change. Zoom In takes Command or Control with
/// `=` and with `+` (Shift and `=`), as a browser does, and a menu item holds one shortcut.
const ITEMS: [(&str, &str, &str, Zoom); 4] = [
    ("zoom-in", "Zoom In", "CmdOrCtrl+=", Zoom::In),
    ("zoom-in-plus", "Zoom In", "CmdOrCtrl+Shift+=", Zoom::In),
    ("zoom-out", "Zoom Out", "CmdOrCtrl+-", Zoom::Out),
    ("actual-size", "Actual Size", "CmdOrCtrl+0", Zoom::Reset),
];

/// The main window's zoom level.
struct Level(Mutex<f64>);

impl Zoom {
    /// The level after this change from `level`, which stays put at either end.
    fn from(self, level: f64) -> f64 {
        match self {
            Self::In => LEVELS
                .into_iter()
                .find(|&next| next > level)
                .unwrap_or(level),
            Self::Out => LEVELS
                .into_iter()
                .rfind(|&next| next < level)
                .unwrap_or(level),
            Self::Reset => 1.0,
        }
    }

    /// Changes the main window's zoom.
    fn apply<R: Runtime>(self, app: &AppHandle<R>) {
        if let Some(window) = app.get_webview_window("main") {
            let state = app.state::<Level>();
            let mut level = state.0.lock().unwrap_or_else(PoisonError::into_inner);
            *level = self.from(*level);
            let _ = window.set_zoom(*level);
        }
    }
}

/// Gives the app Tauri's default menu with the zoom items in its View menu.
pub fn add<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    builder
        .manage(Level(Mutex::new(1.0)))
        .menu(menu)
        .on_menu_event(|app, event| {
            let item = ITEMS.iter().find(|(id, ..)| event.id() == *id);
            if let Some(&(.., zoom)) = item {
                zoom.apply(app);
            }
        })
}

/// Tauri's default menu, with the zoom items at the top of its View menu: macOS's has one, with
/// Enter Full Screen, and elsewhere the items get one of their own before Window.
fn menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::default(app)?;
    let items = menu.items()?;
    let existing = items
        .iter()
        .filter_map(MenuItemKind::as_submenu)
        .find(|submenu| submenu.text().is_ok_and(|text| text == "View"));
    let view = match existing {
        Some(view) => {
            view.prepend(&PredefinedMenuItem::separator(app)?)?;
            view.clone()
        }
        None => {
            let view = Submenu::new(app, "View", true)?;
            let window = items.iter().position(|item| item.id() == WINDOW_SUBMENU_ID);
            menu.insert(&view, window.unwrap_or(items.len()))?;
            view
        }
    };
    for (position, &(id, text, shortcut, _)) in ITEMS.iter().enumerate() {
        view.insert(
            &MenuItem::with_id(app, id, text, true, Some(shortcut))?,
            position,
        )?;
    }
    Ok(menu)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every level `zoom` reaches from `start`, until it stops changing.
    fn steps(zoom: Zoom, start: f64) -> Vec<f64> {
        std::iter::successors(Some(start), |&level| {
            Some(zoom.from(level)).filter(|&next| next != level)
        })
        .collect()
    }

    #[test]
    fn zooms_in_through_every_level_to_three_times() {
        assert_eq!(steps(Zoom::In, 0.5), LEVELS);
        assert_eq!(Zoom::In.from(1.0), 1.1);
    }

    #[test]
    fn zooms_out_through_every_level_to_half_size() {
        let mut down = LEVELS;
        down.reverse();
        assert_eq!(steps(Zoom::Out, 3.0), down);
        assert_eq!(Zoom::Out.from(1.0), 0.9);
    }

    #[test]
    fn actual_size_goes_back_to_one() {
        for level in [0.5, 1.0, 1.75, 3.0] {
            assert_eq!(Zoom::Reset.from(level), 1.0, "{level}");
        }
    }
}
