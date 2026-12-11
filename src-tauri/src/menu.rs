//! macOS menu bar, which also carries the app's Cmd shortcuts.
//!
//! The interface is a child web view (so web accounts can sit beside it), and on macOS wry
//! makes a child web view turn down every Cmd+key (tauri-apps/tauri#9426): the page never
//! sees Cmd+1, Cmd+N or Cmd+R, and Cmd+C/V only work through a menu item. So each Cmd
//! shortcut is a menu item here. Choosing one (or pressing its keys) replays the keystroke in
//! the interface, where the usual handlers run; an edit item the interface leaves alone
//! (Copy, Paste, Undo…) then does the native action through `native_edit`.
//!
//! Pop-out windows (compose, message, calendar) are top-level web views: their pages see Cmd
//! keys first and the menu only acts on what they leave, so there only edit items act.

// Only macOS builds the menu; elsewhere this module is unused but still compiled (`native_edit`).
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use crate::MAIN;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime};

/// Payload: `{ combo, edit }`, e.g. `{ "combo": "Mod+C", "edit": "copy" }`.
pub const MENU_KEY_EVENT: &str = "menu://key";

/// Edit items: the shortcut, its label, and the native action (`native_edit`).
const EDIT: &[(&str, &str, &str)] = &[
    ("Mod+Z", "Undo", "undo"),
    ("Mod+Shift+Z", "Redo", "redo"),
    ("Mod+X", "Cut", "cut"),
    ("Mod+C", "Copy", "copy"),
    ("Mod+V", "Paste", "paste"),
    ("Mod+A", "Select All", "selectAll"),
];

/// The native action for an edit shortcut.
pub fn edit_action(combo: &str) -> Option<&'static str> {
    EDIT.iter().find(|(c, ..)| *c == combo).map(|(.., a)| *a)
}

fn accelerator(combo: &str) -> String {
    combo.replace("Mod", "CmdOrCtrl")
}

fn key<R: Runtime>(app: &AppHandle<R>, combo: &str, label: &str) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(
        app,
        format!("key:{combo}"),
        label,
        true,
        Some(accelerator(combo)),
    )
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let sep = || PredefinedMenuItem::separator(app);
    let name = crate::app_name();
    let app_menu = Submenu::with_items(
        app,
        name,
        true,
        &[
            &PredefinedMenuItem::about(app, Some(&format!("About {name}")), None)?,
            &sep()?,
            &PredefinedMenuItem::services(app, None)?,
            &sep()?,
            &PredefinedMenuItem::hide(app, Some(&format!("Hide {name}")))?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &sep()?,
            &PredefinedMenuItem::quit(app, Some(&format!("Quit {name}")))?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &key(app, "Mod+N", "New Message")?,
            &sep()?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;

    let edit_items = EDIT
        .iter()
        .map(|(c, l, _)| key(app, c, l))
        .collect::<tauri::Result<Vec<_>>>()?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &edit_items[0],
            &edit_items[1],
            &sep()?,
            &edit_items[2],
            &edit_items[3],
            &edit_items[4],
            &edit_items[5],
            &sep()?,
            &key(app, "Mod+E", "Search")?,
        ],
    )?;
    let message = Submenu::with_items(
        app,
        "Message",
        true,
        &[
            &key(app, "Mod+R", "Reply")?,
            &key(app, "Mod+Shift+R", "Reply All")?,
            // Forward or Find in Message, as chosen in Settings.
            &key(app, "Mod+F", "Forward / Find")?,
            &sep()?,
            &key(app, "Mod+U", "Mark as Unread")?,
            &sep()?,
            &key(app, "Mod+Enter", "Send")?,
        ],
    )?;
    // Cmd+U (underline) is already Mark as Unread above: in the message editor it underlines.
    let format_menu = Submenu::with_items(
        app,
        "Format",
        true,
        &[
            &key(app, "Mod+B", "Bold")?,
            &key(app, "Mod+I", "Italic")?,
            &sep()?,
            &key(app, "Mod+Shift+8", "Bulleted List")?,
            &key(app, "Mod+Shift+7", "Numbered List")?,
            &key(app, "Mod+[", "Decrease Indent")?,
            &key(app, "Mod+]", "Increase Indent")?,
            &sep()?,
            &key(app, "Mod+K", "Link…")?,
        ],
    )?;
    let mut go_items = vec![
        key(app, "Mod+1", "Mail")?,
        key(app, "Mod+2", "Calendar")?,
        key(app, "Mod+3", "People")?,
    ];
    for n in 1..=6 {
        go_items.push(key(
            app,
            &format!("Mod+{}", n + 3),
            &format!("Mailbox {n}"),
        )?);
    }
    let go_refs: Vec<&dyn tauri::menu::IsMenuItem<R>> = go_items
        .iter()
        .map(|i| i as &dyn tauri::menu::IsMenuItem<R>)
        .collect();
    let go = Submenu::with_items(app, "Go", true, &go_refs)?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &sep()?,
            &PredefinedMenuItem::bring_all_to_front(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &format_menu, &message, &go, &window])
}

/// A menu item was chosen, or its shortcut pressed.
pub fn on_event<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let Some(combo) = id.strip_prefix("key:") else {
        return;
    };
    let edit = edit_action(combo);
    let main_focused = app
        .get_window(MAIN)
        .is_some_and(|w| w.is_focused().unwrap_or(false));
    if main_focused && !crate::webaccounts::embedded_shown() {
        // The interface replays the key, then asks for the native action if nothing took it.
        let _ = app.emit_to(
            EventTarget::webview(MAIN),
            MENU_KEY_EVENT,
            serde_json::json!({ "combo": combo, "edit": edit }),
        );
    } else if let Some(action) = edit {
        // A web account or a pop-out window: its page has already seen the key.
        native_edit_now(app, action);
    } else if main_focused {
        // A web account is showing: Cmd+1–9 still switch views, as its injected script does.
        if let Some(digit) = combo
            .strip_prefix("Mod+")
            .and_then(|d| d.parse::<u8>().ok())
        {
            let _ = app.emit(
                "web-account://shortcut",
                serde_json::json!({ "digit": digit }),
            );
        }
    }
}

/// Sends a standard edit action (`copy:`, `paste:`…) to the focused view, as the standard
/// Edit menu would.
pub fn native_edit_now<R: Runtime>(app: &AppHandle<R>, action: &str) {
    #[cfg(target_os = "macos")]
    {
        let Some(sel) = (match action {
            "undo" => Some(objc2::sel!(undo:)),
            "redo" => Some(objc2::sel!(redo:)),
            "cut" => Some(objc2::sel!(cut:)),
            "copy" => Some(objc2::sel!(copy:)),
            "paste" => Some(objc2::sel!(paste:)),
            "selectAll" => Some(objc2::sel!(selectAll:)),
            _ => None,
        }) else {
            return;
        };
        let _ = app.run_on_main_thread(move || {
            let Some(mtm) = objc2::MainThreadMarker::new() else {
                return;
            };
            let ns_app = objc2_app_kit::NSApplication::sharedApplication(mtm);
            // SAFETY: a standard responder action with no target (the first responder) and no sender.
            unsafe { ns_app.sendAction_to_from(sel, None, None) };
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, action);
}

/// The interface replayed an edit shortcut and nothing in it acted: do the native action.
#[tauri::command]
pub fn native_edit(app: AppHandle, action: String) {
    if EDIT.iter().any(|(.., a)| *a == action) {
        native_edit_now(&app, &action);
    }
}
