//! Native drag of files out of a window, so a message dragged from the list drops into
//! Explorer, Finder, a chat app or anything else that takes files.

use mail_core::Error;
use std::path::PathBuf;

/// Start the system drag of `files` from `window`. Call on the main thread, while the mouse
/// button is down.
pub fn start(window: &tauri::WebviewWindow, files: Vec<PathBuf>) -> Result<(), Error> {
    let item = drag::DragItem::Files(files);
    let icon = drag::Image::Raw(include_bytes!("../icons/32x32.png").to_vec());
    #[cfg(target_os = "linux")]
    let gtk = window.gtk_window().map_err(|e| Error::Other(format!("drag: {e}")))?;
    #[cfg(target_os = "linux")]
    let target = &gtk;
    #[cfg(not(target_os = "linux"))]
    let target = window;
    drag::start_drag(target, item, icon, |_, _| {}, drag::Options::default()).map_err(|e| Error::Other(format!("drag: {e}")))
}
