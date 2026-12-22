//! Tauri commands: one per `MailApi` method in src/api/types.ts.
//! All are async so database work never runs on the UI thread.

use crate::state::AppState;
use crate::MAIN;
use mail_core::auth::{self, SignIn, Tokens};
use mail_core::graph::GraphClient;
use mail_core::model::*;
use mail_core::sync::Syncer;
use mail_core::{ids, times, Error};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

type R<T> = Result<T, Error>;

// ---------------------------------------------------------------- accounts

#[tauri::command]
pub async fn me(s: State<'_, AppState>) -> R<Me> {
    s.svc.me()
}

#[tauri::command]
pub async fn list_accounts(s: State<'_, AppState>) -> R<Vec<Account>> {
    s.svc.list_accounts()
}

/// Sign in with Microsoft in the system browser. If the tenant needs admin approval,
/// return what the interface needs to offer: admin consent, a message for the admin, or web mode.
#[tauri::command]
pub async fn add_account(app: AppHandle, s: State<'_, AppState>, email: String) -> R<AddAccountResult> {
    sign_in_and_add(&app, &s, email.trim()).await
}

async fn sign_in_and_add(app: &AppHandle, s: &AppState, email: &str) -> R<AddAccountResult> {
    if !mail_core::service::valid_email(email) {
        return Ok(AddAccountResult::Error { message: "Enter a full email address".into() });
    }
    if s.demo {
        return Ok(AddAccountResult::Error { message: "Sign-in is not available in the demo".into() });
    }
    let opener = app.clone();
    let outcome = auth::sign_in(&s.http, &s.auth, email, move |url| opener.opener().open_url(url, None::<&str>).map_err(|e| Error::Other(e.to_string()))).await;
    match outcome {
        Ok(SignIn::Success(t)) => {
            let addr = t.claims.preferred_username.clone().filter(|u| u.contains('@')).unwrap_or_else(|| email.to_string());
            // Name the account after the organisation (User.Read allows this).
            let tmp = GraphClient::new(s.http.clone(), s.graph_base.clone(), Arc::new(Tokens::fixed(&t.access_token)));
            let org = tmp.get("/organization?$select=displayName").await.ok().and_then(|v| v["value"][0]["displayName"].as_str().map(String::from)).unwrap_or_default();
            let tenant = t.claims.tid.clone();
            let home = match (&t.claims.oid, &t.claims.tid) {
                (Some(o), Some(tid)) => Some(format!("{o}.{tid}")),
                _ => None,
            };
            let existed = s.svc.app().find_account_by_email(&addr)?.is_some();
            let account = s.svc.add_graph_account(&addr, &org, tenant, home)?;
            // Store the sign-in before sync can start. If that fails, don't leave a half-added account.
            if let Some(rt) = &t.refresh_token {
                if let Err(e) = s.tokens.set(&account.id, rt) {
                    if !existed {
                        let _ = s.svc.remove_account(&account.id);
                    }
                    return Ok(AddAccountResult::Error { message: format!("Signed in, but the sign-in couldn't be saved to the credential store: {e}") });
                }
            }
            s.tokens_for(&account).seed(&t).await;
            crate::webaccounts::close(app, &account.id);
            if s.svc.me()?.name.is_empty() {
                if let Some(n) = &t.claims.name {
                    s.svc.set_me(&Me { name: n.clone(), email: addr.clone() })?;
                }
            }
            s.wake.notify_one();
            Ok(AddAccountResult::Added { account: s.svc.get_account(&account.id)? })
        }
        Ok(SignIn::NeedsAdmin { code, .. }) => {
            let domain = email.split('@').nth(1).unwrap_or("organizations");
            let url = auth::admin_consent_url(&s.auth, domain, "http://localhost");
            Ok(AddAccountResult::NeedsAdminApproval {
                email: email.to_string(),
                tenant_id: None,
                error_code: code,
                request_message: auth::admin_request_message(email, &url, &s.auth.security_note_url),
                admin_consent_url: url,
            })
        }
        Ok(SignIn::Cancelled) => Ok(AddAccountResult::Cancelled),
        Err(e) => Ok(AddAccountResult::Error { message: e.to_string() }),
    }
}

#[tauri::command]
pub async fn add_web_account(app: AppHandle, s: State<'_, AppState>, email: String, display_name: String) -> R<Account> {
    let a = s.svc.add_web_account(&email, &display_name)?;
    crate::webaccounts::ensure(&app, &a);
    Ok(a)
}

/// "Request approval": try Graph sign-in again for a web account.
#[tauri::command]
pub async fn upgrade_web_account(app: AppHandle, s: State<'_, AppState>, account_id: String) -> R<AddAccountResult> {
    let a = s.svc.get_account(&account_id)?;
    sign_in_and_add(&app, &s, &a.email).await
}

#[tauri::command]
pub async fn update_account(app: AppHandle, s: State<'_, AppState>, account_id: String, patch: AccountPatch) -> R<Account> {
    let a = s.svc.update_account(&account_id, &patch)?;
    if patch.web_calendar == Some(true) && a.web_calendar {
        crate::webaccounts::calendar_turned_on(&app, &account_id);
    }
    Ok(a)
}

/// Deletes the account's database, cache, web view storage and tokens.
#[tauri::command]
pub async fn remove_account(app: AppHandle, s: State<'_, AppState>, account_id: String) -> R<()> {
    crate::webaccounts::close(&app, &account_id);
    if let Some(cal) = app.try_state::<crate::webaccounts::WebCalendars>() {
        cal.forget(&account_id);
    }
    s.forget_tokens(&account_id);
    // Give a closed web view a moment to release its storage folder.
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    s.svc.remove_account(&account_id)
}

// ---------------------------------------------------------------- mail

#[tauri::command]
pub async fn list_folders(s: State<'_, AppState>, account_id: Option<String>) -> R<Vec<Folder>> {
    s.svc.list_folders(account_id.as_deref())
}

#[tauri::command]
pub async fn list_messages(s: State<'_, AppState>, scope: ViewScope, limit: i64, offset: i64) -> R<Vec<MessageSummary>> {
    s.svc.list_messages(&scope, limit, offset)
}

/// Local first. Headers outside the offline window get their body fetched; attachments and
/// inline images are fetched in the background and announced with mail://changed.
#[tauri::command]
pub async fn get_thread(s: State<'_, AppState>, message_id: String) -> R<Thread> {
    let stored = s.svc.stored_message(&message_id)?;
    if !stored.has_body && !s.demo {
        let account = s.svc.get_account(&stored.message.summary.account_id)?;
        if let Ok(g) = s.graph(&account) {
            let _ = Syncer::new(&s.svc, &g, account).fetch_message(&stored.raw_id).await;
        }
    }
    let thread = s.svc.get_thread(&message_id)?;
    if !s.demo {
        let svc = s.svc.clone();
        let factory = s.client_factory();
        let targets: Vec<(String, String)> = thread.messages.iter().filter_map(|m| ids::split(&m.summary.id).ok().map(|(a, r)| (a.to_string(), r.to_string()))).collect();
        tauri::async_runtime::spawn(async move {
            let mut changed = false;
            for (acc, raw) in targets {
                let Ok(account) = svc.get_account(&acc) else { continue };
                let Ok(g) = factory(&account) else { continue };
                let syncer = Syncer::new(&svc, &g, account);
                if let Ok(true) = syncer.ensure_meeting(&raw).await {
                    changed = true;
                }
                if let Ok(true) = syncer.ensure_attachments(&raw).await {
                    changed = true;
                }
            }
            if changed {
                svc.events().mail_changed(&[]);
            }
        });
    }
    Ok(thread)
}

#[tauri::command]
pub async fn get_message(s: State<'_, AppState>, message_id: String) -> R<Message> {
    s.svc.get_message(&message_id)
}

#[tauri::command]
pub async fn mark_read(s: State<'_, AppState>, ids: Vec<String>, read: bool) -> R<()> {
    s.svc.mark_read(&ids, read)
}

#[tauri::command]
pub async fn set_flag(s: State<'_, AppState>, ids: Vec<String>, flagged: bool) -> R<()> {
    s.svc.set_flag(&ids, flagged)
}

#[tauri::command]
pub async fn archive(s: State<'_, AppState>, ids: Vec<String>) -> R<()> {
    s.svc.archive(&ids)
}

#[tauri::command]
pub async fn delete_messages(s: State<'_, AppState>, ids: Vec<String>) -> R<()> {
    s.svc.delete_messages(&ids)
}

#[tauri::command]
pub async fn move_messages(s: State<'_, AppState>, ids: Vec<String>, folder_id: String) -> R<()> {
    s.svc.move_messages(&ids, &folder_id)
}

#[tauri::command]
pub async fn allow_remote_images(s: State<'_, AppState>, sender_email: String) -> R<()> {
    s.svc.allow_remote_images(&sender_email)
}

#[tauri::command]
pub async fn show_remote_images_once(s: State<'_, AppState>, message_id: String) -> R<Message> {
    s.svc.show_remote_images_once(&message_id)
}

/// Download on demand (cached), then open with the system's default app.
#[tauri::command]
pub async fn open_attachment(app: AppHandle, s: State<'_, AppState>, message_id: String, attachment_id: String) -> R<()> {
    let (acc, raw) = ids::split(&message_id)?;
    let account = s.svc.get_account(acc)?;
    let g = s.graph(&account)?;
    let path = Syncer::new(&s.svc, &g, account).download_attachment(raw, &attachment_id).await?;
    app.opener().open_path(path, None::<&str>).map_err(|e| Error::Other(e.to_string()))
}

/// Download on demand (cached), then put the files on the system clipboard so they paste
/// into Explorer or Finder as files.
#[tauri::command]
pub async fn copy_attachments(app: AppHandle, s: State<'_, AppState>, message_id: String, attachment_ids: Vec<String>) -> R<()> {
    let (acc, raw) = ids::split(&message_id)?;
    let account = s.svc.get_account(acc)?;
    let g = s.graph(&account)?;
    let syncer = Syncer::new(&s.svc, &g, account);
    let mut paths = Vec::with_capacity(attachment_ids.len());
    for id in &attachment_ids {
        let path = syncer.download_attachment(raw, id).await?;
        // Pruning spares files touched in the last hour, so a paste soon after still finds it.
        if let Ok(f) = std::fs::File::options().write(true).open(&path) {
            let _ = f.set_modified(std::time::SystemTime::now());
        }
        paths.push(path);
    }
    if paths.is_empty() {
        return Ok(());
    }
    // The clipboard lives on the main thread: AppKit wants it there, and on Linux the
    // context must outlive this call to keep serving the paste.
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(crate::clipboard::set_files(paths));
    })
    .map_err(|e| Error::Other(e.to_string()))?;
    rx.await.map_err(|e| Error::Other(e.to_string()))?
}

/// Drag messages out of the app as .eml files, into Explorer, Finder or another app, as
/// Outlook does. Called from the list row's dragstart: the files are written first, then the
/// system drag starts while the mouse button is still held. The file is built from the local
/// store, so the drag starts at once; only a header-only message (outside the offline window)
/// waits for the server's MIME copy, since locally it has no body.
#[tauri::command]
pub async fn drag_messages(app: AppHandle, window: tauri::WebviewWindow, s: State<'_, AppState>, message_ids: Vec<String>) -> R<()> {
    let mut paths = Vec::with_capacity(message_ids.len());
    for id in &message_ids {
        let has_body = s.svc.stored_message(id)?.has_body;
        let mime = if has_body || s.demo || !s.svc.is_online() { None } else { server_mime(&s, id).await };
        paths.push(s.svc.export_message(id, mime)?);
    }
    if paths.is_empty() {
        return Ok(());
    }
    // The drag runs on the main thread, as the system wants (on Windows it blocks there until
    // the drop, pumping messages as it goes).
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(crate::drag::start(&window, paths));
    })
    .map_err(|e| Error::Other(e.to_string()))?;
    rx.await.map_err(|e| Error::Other(e.to_string()))?
}

/// The server's MIME copy, or None (logged) if it can't be had quickly: the user is holding
/// the mouse button down, so a slow fetch falls back to the local copy.
async fn server_mime(s: &AppState, id: &str) -> Option<Vec<u8>> {
    let (acc, raw) = ids::split(id).ok()?;
    let account = s.svc.get_account(acc).ok()?;
    let g = s.graph(&account).ok()?;
    let syncer = Syncer::new(&s.svc, &g, account);
    match tokio::time::timeout(std::time::Duration::from_secs(4), syncer.message_mime(raw)).await {
        Ok(Ok(bytes)) => Some(bytes),
        Ok(Err(e)) => {
            tracing::warn!("MIME for {id}: {e}; dragging the local copy");
            None
        }
        Err(_) => {
            tracing::warn!("MIME for {id} timed out; dragging the local copy");
            None
        }
    }
}

// ---------------------------------------------------------------- drafts

#[tauri::command]
pub async fn create_draft(s: State<'_, AppState>, req: CreateDraftRequest) -> R<Draft> {
    s.svc.create_draft(&req)
}

#[tauri::command]
pub async fn get_draft(s: State<'_, AppState>, draft_id: String) -> R<Draft> {
    s.svc.get_draft(&draft_id)
}

#[tauri::command]
pub async fn update_draft(s: State<'_, AppState>, draft: Draft) -> R<Draft> {
    s.svc.update_draft(&draft)
}

#[tauri::command]
pub async fn set_draft_signature(s: State<'_, AppState>, draft_id: String, signature_id: Option<String>) -> R<Draft> {
    s.svc.set_draft_signature(&draft_id, signature_id.as_deref())
}

#[tauri::command]
pub async fn change_draft_account(app: AppHandle, s: State<'_, AppState>, draft_id: String, account_id: String) -> R<Draft> {
    let d = s.svc.change_draft_account(&draft_id, &account_id)?;
    // A pop-out window keeps working: tell every window the id changed.
    let _ = app.emit("draft://changed", json!({ "draftId": draft_id, "newDraftId": d.id }));
    Ok(d)
}

#[tauri::command]
pub async fn add_attachment(app: AppHandle, s: State<'_, AppState>, draft_id: String) -> R<Draft> {
    let picked = app.dialog().file().set_title("Attach files").blocking_pick_files();
    let mut d = s.svc.get_draft(&draft_id)?;
    for f in picked.unwrap_or_default() {
        let path = f.into_path().map_err(|e| Error::Other(e.to_string()))?;
        d = s.svc.add_attachment(&draft_id, &path)?;
    }
    Ok(d)
}

/// Attach a file dropped onto a draft. The bytes arrive as the raw request body; the draft id
/// and the file name come in headers (URI-encoded, since header values must be ASCII).
#[tauri::command]
pub async fn add_attachment_data(s: State<'_, AppState>, request: tauri::ipc::Request<'_>) -> R<Draft> {
    let header = |k: &str| -> R<String> {
        let v = request.headers().get(k).and_then(|v| v.to_str().ok()).ok_or_else(|| Error::Invalid(format!("missing {k}")))?;
        urlencoding::decode(v).map(|c| c.into_owned()).map_err(|e| Error::Invalid(e.to_string()))
    };
    let draft_id = header("x-draft-id")?;
    let name = header("x-file-name")?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(Error::Invalid("expected file bytes".into()));
    };
    s.svc.add_attachment_bytes(&draft_id, &name, bytes)
}

/// Attach the files on the system clipboard: copied in Explorer or Finder, or copied from a
/// message here. `None` when the clipboard holds no files, so the caller can fall back to what
/// the web view saw (a screenshot, say). Folders are skipped.
#[tauri::command]
pub async fn paste_attachments(app: AppHandle, s: State<'_, AppState>, draft_id: String) -> R<Option<Draft>> {
    // The clipboard context lives on the main thread; see copy_attachments.
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(crate::clipboard::get_files());
    })
    .map_err(|e| Error::Other(e.to_string()))?;
    let paths = rx.await.map_err(|e| Error::Other(e.to_string()))??;
    if paths.is_empty() {
        return Ok(None);
    }
    let mut d = s.svc.get_draft(&draft_id)?;
    for path in paths.iter().filter(|p| p.is_file()) {
        d = s.svc.add_attachment(&draft_id, path)?;
    }
    Ok(Some(d))
}

#[tauri::command]
pub async fn remove_attachment(s: State<'_, AppState>, draft_id: String, attachment_id: String) -> R<Draft> {
    s.svc.remove_attachment(&draft_id, &attachment_id)
}

#[tauri::command]
pub async fn discard_if_untouched(s: State<'_, AppState>, draft_id: String) -> R<bool> {
    s.svc.discard_if_untouched(&draft_id)
}

#[tauri::command]
pub async fn discard_draft(app: AppHandle, s: State<'_, AppState>, draft_id: String) -> R<()> {
    s.svc.discard_draft(&draft_id)?;
    close_popout(&app, &draft_id);
    Ok(())
}

#[tauri::command]
pub async fn send_draft(app: AppHandle, s: State<'_, AppState>, draft_id: String) -> R<Draft> {
    let d = s.svc.send_draft(&draft_id)?;
    close_popout(&app, &draft_id);
    Ok(d)
}

#[tauri::command]
pub async fn cancel_send(s: State<'_, AppState>, draft_id: String) -> R<Draft> {
    s.svc.cancel_send(&draft_id)
}

// ---------------------------------------------------------------- search & people

#[tauri::command]
pub async fn search(s: State<'_, AppState>, query: SearchQuery) -> R<SearchResult> {
    // Typing fires a search per pause; once a newer one arrives, older ones stop instead of
    // holding the database while the newest waits.
    use std::sync::atomic::Ordering::SeqCst;
    let gen = s.search_gen.fetch_add(1, SeqCst) + 1;
    let svc = s.svc.clone();
    let latest = s.search_gen.clone();
    tauri::async_runtime::spawn_blocking(move || svc.search_unless(&query, || latest.load(SeqCst) != gen))
        .await
        .map_err(|e| Error::Other(e.to_string()))?
}

/// Extend results beyond the offline window.
#[tauri::command]
pub async fn search_server(s: State<'_, AppState>, query: SearchQuery) -> R<SearchResult> {
    let local = s.svc.search(&query)?;
    if s.demo {
        return Ok(SearchResult { from_server: true, ..local });
    }
    let mut found = vec![];
    for a in s.svc.graph_accounts()? {
        if query.account_id.as_deref().is_some_and(|x| x != a.id) || query.scope.account_id.as_deref().is_some_and(|x| x != a.id) {
            continue;
        }
        let g = s.graph(&a)?;
        match Syncer::new(&s.svc, &g, a.clone()).search_server(&query).await {
            Ok(ids) => found.extend(ids),
            Err(e) if e.is_network() => return Err(Error::Network("You're offline. Showing what's on this device.".into())),
            Err(e) => return Err(e),
        }
    }
    mail_core::sync::merge_search(&s.svc, local, &found)
}

#[tauri::command]
pub async fn list_people(s: State<'_, AppState>, query: String, limit: usize) -> R<Vec<Person>> {
    s.svc.list_people(&query, limit)
}

#[tauri::command]
pub async fn get_person(s: State<'_, AppState>, email: String) -> R<Option<Person>> {
    s.svc.get_person(&email)
}

#[tauri::command]
pub async fn person_mail(s: State<'_, AppState>, email: String, account_id: Option<String>, limit: i64) -> R<Vec<MessageSummary>> {
    let svc = s.svc.clone();
    tauri::async_runtime::spawn_blocking(move || svc.person_mail(&email, account_id.as_deref(), limit)).await.map_err(|e| Error::Other(e.to_string()))?
}

// ---------------------------------------------------------------- calendar

#[tauri::command]
pub async fn list_calendars(s: State<'_, AppState>) -> R<Vec<CalendarInfo>> {
    s.svc.list_calendars()
}

#[tauri::command]
pub async fn set_calendar_visible(s: State<'_, AppState>, calendar_id: String, visible: bool) -> R<()> {
    s.svc.set_calendar_visible(&calendar_id, visible)
}

#[tauri::command]
pub async fn search_events(s: State<'_, AppState>, query: EventQuery) -> R<Vec<CalendarEvent>> {
    s.svc.search_events(&query)
}

#[tauri::command]
pub async fn list_events(s: State<'_, AppState>, start: String, end: String) -> R<Vec<CalendarEvent>> {
    s.svc.list_events(&start, &end)
}

#[tauri::command]
pub async fn agenda(s: State<'_, AppState>, days: i64) -> R<Vec<AgendaDay>> {
    s.svc.agenda(days)
}

#[tauri::command]
pub async fn create_event(s: State<'_, AppState>, input: EventInput) -> R<CalendarEvent> {
    s.svc.create_event(&input)
}

#[tauri::command]
pub async fn update_event(s: State<'_, AppState>, event_id: String, input: EventInput) -> R<CalendarEvent> {
    s.svc.update_event(&event_id, &input)
}

#[tauri::command]
pub async fn respond_event(
    s: State<'_, AppState>,
    event_id: String,
    response: EventResponse,
    send_response: Option<bool>,
    comment: Option<String>,
) -> R<CalendarEvent> {
    s.svc.respond_event_with(&event_id, response, send_response.unwrap_or(true), comment)
}

#[tauri::command]
pub async fn set_event_show_as(s: State<'_, AppState>, event_id: String, show_as: ShowAs) -> R<CalendarEvent> {
    s.svc.set_event_show_as(&event_id, show_as)
}

#[tauri::command]
pub async fn delete_event(s: State<'_, AppState>, event_id: String) -> R<()> {
    s.svc.delete_event(&event_id)
}

// ---------------------------------------------------------------- signatures & settings

#[tauri::command]
pub async fn list_signatures(s: State<'_, AppState>, account_id: Option<String>) -> R<Vec<Signature>> {
    s.svc.list_signatures(account_id.as_deref())
}

#[tauri::command]
pub async fn save_signature(s: State<'_, AppState>, signature: Signature) -> R<Signature> {
    s.svc.save_signature(&signature)
}

#[tauri::command]
pub async fn delete_signature(s: State<'_, AppState>, signature_id: String) -> R<()> {
    s.svc.delete_signature(&signature_id)
}

#[tauri::command]
pub async fn get_settings(s: State<'_, AppState>) -> R<Settings> {
    s.svc.settings()
}

#[tauri::command]
pub async fn update_settings(s: State<'_, AppState>, patch: SettingsPatch) -> R<Settings> {
    s.svc.update_settings(&patch)
}

// ---------------------------------------------------------------- find times

/// Sends the message's text to the AI Gateway and returns the times it proposes. Only runs
/// when the user asks; the calendar is checked in the interface, never sent.
#[tauri::command]
pub async fn find_times(s: State<'_, AppState>, message_id: String) -> R<times::TimeProposals> {
    if s.demo {
        return Err(Error::Invalid("Not available in the demo".into()));
    }
    let key = s.tokens.get(times::KEY_ID)?.filter(|k| !k.trim().is_empty()).ok_or_else(|| Error::Invalid("Add an AI Gateway key in Settings to find times".into()))?;
    let model = s.svc.settings()?.ai_model;
    let email = s.svc.times_input(&message_id)?;
    let url = std::env::var("MAIL_APP_AI_GATEWAY_URL").unwrap_or_else(|_| times::GATEWAY_URL.to_string());
    times::find(&s.http, &url, key.trim(), &model, &email, times::local_tz()).await
}

/// Whether an AI Gateway key is saved (the key itself never goes to the interface).
#[tauri::command]
pub async fn ai_key_saved(s: State<'_, AppState>) -> R<bool> {
    Ok(s.tokens.get(times::KEY_ID)?.is_some_and(|k| !k.trim().is_empty()))
}

/// Saves the AI Gateway key in the OS credential store, or removes it (None or empty).
#[tauri::command]
pub async fn set_ai_key(s: State<'_, AppState>, key: Option<String>) -> R<bool> {
    match key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        Some(k) => s.tokens.set(times::KEY_ID, k)?,
        None => s.tokens.delete(times::KEY_ID)?,
    }
    ai_key_saved(s).await
}

#[tauri::command]
pub async fn sync_now(s: State<'_, AppState>, account_id: Option<String>) -> R<()> {
    let _ = account_id;
    s.wake.notify_one();
    Ok(())
}

#[tauri::command]
pub async fn sync_status(s: State<'_, AppState>) -> R<SyncStatus> {
    s.sync_status()
}

#[tauri::command]
pub async fn disk_encryption() -> R<DiskEncryption> {
    Ok(tauri::async_runtime::spawn_blocking(mail_core::disk::check).await.unwrap_or(DiskEncryption::Unknown))
}

// ---------------------------------------------------------------- windows

fn window_label(prefix: &str, id: &str) -> String {
    use sha2::{Digest, Sha256};
    let h: String = Sha256::digest(id.as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect();
    format!("{prefix}-{h}")
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum PopKind {
    Message,
    Draft,
    /// A new or edited event. The id is a key the page left in localStorage with the form's contents.
    Event,
}

/// Open a message, draft or event form in its own window.
#[tauri::command]
pub async fn pop_out(app: AppHandle, s: State<'_, AppState>, kind: PopKind, id: String) -> R<()> {
    let (mut width, mut height) = (960.0, 720.0);
    let (label, route, title) = match kind {
        PopKind::Draft => {
            let d = s.svc.set_popped_out(&id, true)?;
            (window_label("compose", &id), format!("index.html#/compose/{}", urlencode(&id)), if d.subject.is_empty() { "New message".to_string() } else { d.subject })
        }
        PopKind::Message => {
            let m = s.svc.get_message(&id)?;
            (window_label("message", &id), format!("index.html#/message/{}", urlencode(&id)), m.summary.subject)
        }
        PopKind::Event => {
            (width, height) = (640.0, 760.0);
            (window_label("event", &id), format!("index.html#/event/{}", urlencode(&id)), "Event".to_string())
        }
    };
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.set_focus();
        return Ok(());
    }
    let w = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(route.into()))
        .title(title)
        .inner_size(width, height)
        .min_inner_size(560.0, 420.0)
        // Let files dragged from Explorer or Finder reach the page as HTML drop events
        // (the native handler swallows them on Windows), like the main window.
        .disable_drag_drop_handler()
        .build()
        .map_err(|e| Error::Other(e.to_string()))?;
    let _ = w.set_focus();
    Ok(())
}

/// Label of the calendar's own window (Ctrl+click Calendar in the rail).
pub const CALENDAR_WINDOW: &str = "calendar";

/// Open the calendar in a window of its own, or bring that window forward.
#[tauri::command]
pub async fn open_calendar_window(app: AppHandle) -> R<()> {
    if let Some(w) = app.get_webview_window(CALENDAR_WINDOW) {
        let _ = w.unminimize();
        let _ = w.set_focus();
        return Ok(());
    }
    let w = WebviewWindowBuilder::new(&app, CALENDAR_WINDOW, WebviewUrl::App("index.html#/calendar-window".into()))
        .title("Calendar")
        .inner_size(1200.0, 800.0)
        .min_inner_size(640.0, 480.0)
        .disable_drag_drop_handler()
        .build()
        .map_err(|e| Error::Other(e.to_string()))?;
    let _ = w.set_focus();
    Ok(())
}

/// Bring the main window forward and send it to a route (`#/mail`, `#/web/<id>`…): the
/// calendar window has no mail or web accounts of its own, so it hands those off.
#[tauri::command]
pub async fn show_main(app: AppHandle, hash: String) -> R<()> {
    if let Some(w) = app.get_window(MAIN) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    let _ = app.emit_to(MAIN, "app://navigate", json!({ "hash": hash }));
    Ok(())
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

/// Close the pop-out and show the draft inline again.
#[tauri::command]
pub async fn dock_back(app: AppHandle, s: State<'_, AppState>, draft_id: String) -> R<()> {
    s.svc.set_popped_out(&draft_id, false)?;
    close_popout(&app, &draft_id);
    let _ = app.emit("draft://docked", json!({ "draftId": draft_id }));
    if let Some(w) = app.get_window(MAIN) {
        let _ = w.set_focus();
    }
    Ok(())
}

fn close_popout(app: &AppHandle, draft_id: &str) {
    if let Some(w) = app.get_webview_window(&window_label("compose", draft_id)) {
        let _ = w.close();
    }
}

/// A pop-out compose window was closed with the window's close button: dock the draft back.
pub fn on_window_closed(app: &AppHandle, label: &str) {
    if !label.starts_with("compose-") {
        return;
    }
    let Some(s) = app.try_state::<AppState>() else { return };
    let drafts: Vec<Draft> = s.svc.graph_accounts().unwrap_or_default().iter().flat_map(|a| s.svc.with_account(&a.id, |db| db.list_drafts()).unwrap_or_default()).collect();
    for d in drafts.into_iter().filter(|d| d.popped_out && window_label("compose", &d.id) == label) {
        let _ = s.svc.set_popped_out(&d.id, false);
        let _ = app.emit("draft://docked", json!({ "draftId": d.id }));
    }
}

/// Links from messages, the admin consent page and Teams links open in the system browser.
#[tauri::command]
pub async fn open_external(app: AppHandle, url: String) -> R<()> {
    let lower = url.trim().to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("mailto:") || lower.starts_with("msteams:") || lower.starts_with("tel:")) {
        return Err(Error::Invalid("Only web, mail and Teams links can be opened".into()));
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| Error::Other(e.to_string()))
}
