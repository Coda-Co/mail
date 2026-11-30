//! A message as an .eml file (RFC 5322 / MIME), for dragging out of the app into Explorer,
//! Finder or another app. Built from the local store so the drag starts at once; the server's
//! MIME copy is used only for header-only messages, which have no body stored.

use crate::db::account::StoredMessage;
use crate::model::{Address, Attachment};
use base64::Engine;
use chrono::DateTime;

/// Build a MIME message from what's stored locally: headers, the HTML body, and any
/// attachments already cached on disk (ones not downloaded yet are left out).
pub fn build(stored: &StoredMessage) -> Vec<u8> {
    let m = &stored.message;
    let s = &m.summary;
    let mut h = String::new();
    if !s.from.email.is_empty() {
        header(&mut h, "From", &address(&s.from));
    }
    for (name, list) in [("To", &s.to), ("Cc", &m.cc), ("Reply-To", &m.reply_to)] {
        if !list.is_empty() {
            header(&mut h, name, &list.iter().map(address).collect::<Vec<_>>().join(", "));
        }
    }
    header(&mut h, "Subject", &encode_word(&s.subject));
    if let Ok(d) = DateTime::parse_from_rfc3339(&s.received_at) {
        header(&mut h, "Date", &d.to_rfc2822());
    }
    if let Some(id) = stored.internet_message_id.as_deref().filter(|i| !i.is_empty()) {
        header(&mut h, "Message-ID", id);
    }
    header(&mut h, "MIME-Version", "1.0");

    let files: Vec<(&Attachment, Vec<u8>)> = m
        .attachments
        .iter()
        .filter_map(|a| Some((a, std::fs::read(a.local_path.as_deref()?).ok()?)))
        .collect();
    let body = part("text/html; charset=utf-8", None, m.body_html.as_bytes());
    if files.is_empty() {
        h.push_str(&body);
        return h.into_bytes();
    }
    let boundary = format!("=_mail_{}", uuid::Uuid::new_v4().simple());
    header(&mut h, "Content-Type", &format!("multipart/mixed; boundary=\"{boundary}\""));
    h.push_str("\r\n");
    h.push_str(&format!("--{boundary}\r\n{body}"));
    for (a, bytes) in files {
        let name = encode_word(&a.name);
        let mut extra = format!("Content-Disposition: {}; filename=\"{name}\"\r\n", if a.is_inline { "inline" } else { "attachment" });
        if let Some(cid) = a.content_id.as_deref().filter(|c| !c.is_empty()) {
            extra.push_str(&format!("Content-ID: <{}>\r\n", cid.trim_matches(['<', '>'])));
        }
        let ty = if a.content_type.is_empty() { "application/octet-stream" } else { &a.content_type };
        h.push_str(&format!("--{boundary}\r\n{}", part(&format!("{ty}; name=\"{name}\""), Some(&extra), &bytes)));
    }
    h.push_str(&format!("--{boundary}--\r\n"));
    h.into_bytes()
}

/// The file name a dragged message gets: its subject, as Outlook does.
pub fn file_name(subject: &str) -> String {
    let subject = subject.trim();
    let base = crate::sync::safe_file_name(if subject.is_empty() { "(no subject)" } else { subject });
    // safe_file_name falls back to "attachment" for names made only of dots and spaces.
    let base = if base == "attachment" { "message".to_string() } else { base };
    format!("{}.eml", base.chars().take(120).collect::<String>().trim_end())
}

fn header(out: &mut String, name: &str, value: &str) {
    // Header values come from mail; strip line breaks so none can start a header of its own.
    let value: String = value.chars().map(|c| if c == '\r' || c == '\n' { ' ' } else { c }).collect();
    out.push_str(&format!("{name}: {value}\r\n"));
}

/// A part's headers and base64 body, ending in a blank line's worth of CRLF.
fn part(content_type: &str, extra: Option<&str>, bytes: &[u8]) -> String {
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    let mut out = format!("Content-Type: {content_type}\r\nContent-Transfer-Encoding: base64\r\n{}\r\n", extra.unwrap_or(""));
    for chunk in b64.as_bytes().chunks(76) {
        out.push_str(std::str::from_utf8(chunk).unwrap_or_default());
        out.push_str("\r\n");
    }
    out
}

fn address(a: &Address) -> String {
    let name = a.name.trim();
    if name.is_empty() || name == a.email {
        return format!("<{}>", a.email);
    }
    let shown = if name.is_ascii() { format!("\"{}\"", name.replace('\\', "\\\\").replace('"', "\\\"")) } else { encode_word(name) };
    format!("{shown} <{}>", a.email)
}

/// RFC 2047 encoded word for text that isn't plain ASCII.
fn encode_word(s: &str) -> String {
    if s.is_ascii() && !s.contains("=?") {
        return s.to_string();
    }
    format!("=?UTF-8?B?{}?=", base64::engine::general_purpose::STANDARD.encode(s.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Message, MessageSummary};

    fn stored(subject: &str, from_name: &str, attachments: Vec<Attachment>) -> StoredMessage {
        StoredMessage {
            message: Message {
                summary: MessageSummary {
                    id: "acc:m1".into(),
                    account_id: "acc".into(),
                    folder_id: "acc:inbox".into(),
                    conversation_id: "c".into(),
                    from: Address { name: from_name.into(), email: "ann@example.com".into() },
                    to: vec![Address { name: "Bob".into(), email: "bob@example.com".into() }],
                    subject: subject.into(),
                    snippet: String::new(),
                    received_at: "2026-11-30T09:15:00Z".into(),
                    is_read: true,
                    is_flagged: false,
                    has_attachments: !attachments.is_empty(),
                    is_draft: false,
                    has_draft: false,
                },
                cc: vec![],
                bcc: vec![],
                reply_to: vec![],
                body_html: "<p>Hello</p>".into(),
                remote_images_blocked: false,
                attachments,
                meeting: None,
            },
            raw_id: "m1".into(),
            raw_folder_id: "inbox".into(),
            has_body: true,
            internet_message_id: Some("<abc@example.com>".into()),
        }
    }

    fn body_of(eml: &str) -> String {
        let b64: String = eml.split("\r\n\r\n").nth(1).unwrap().lines().take_while(|l| !l.starts_with("--")).collect();
        String::from_utf8(base64::engine::general_purpose::STANDARD.decode(b64.trim()).unwrap()).unwrap()
    }

    #[test]
    fn single_part_message() {
        let eml = String::from_utf8(build(&stored("Budget", "Ann Lee", vec![]))).unwrap();
        assert!(eml.contains("From: \"Ann Lee\" <ann@example.com>\r\n"));
        assert!(eml.contains("To: \"Bob\" <bob@example.com>\r\n"));
        assert!(eml.contains("Subject: Budget\r\n"));
        assert!(eml.contains("Date: Mon, 30 Nov 2026 09:15:00 +0000\r\n"));
        assert!(eml.contains("Message-ID: <abc@example.com>\r\n"));
        assert!(eml.contains("Content-Type: text/html; charset=utf-8\r\n"));
        assert_eq!(body_of(&eml), "<p>Hello</p>");
    }

    #[test]
    fn non_ascii_and_line_breaks_are_encoded() {
        let eml = String::from_utf8(build(&stored("Café\r\nBcc: x@y.z", "Zoë", vec![]))).unwrap();
        assert!(eml.contains("Subject: =?UTF-8?B?"));
        assert!(!eml.contains("\r\nBcc:"));
        assert!(eml.contains("From: =?UTF-8?B?Wm/Dqw==?= <ann@example.com>"));
    }

    #[test]
    fn cached_attachments_are_included() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        std::fs::write(&path, "file body").unwrap();
        let cached = Attachment { id: "a1".into(), name: "a.txt".into(), content_type: "text/plain".into(), size: 9, is_inline: false, content_id: None, local_path: Some(path.to_string_lossy().into()) };
        let missing = Attachment { id: "a2".into(), name: "b.pdf".into(), content_type: "application/pdf".into(), size: 9, is_inline: false, content_id: None, local_path: None };
        let eml = String::from_utf8(build(&stored("With file", "Ann", vec![cached, missing]))).unwrap();
        assert!(eml.contains("Content-Type: multipart/mixed; boundary="));
        assert!(eml.contains("Content-Disposition: attachment; filename=\"a.txt\""));
        assert!(!eml.contains("b.pdf"));
        assert!(eml.trim_end().ends_with("--"));
    }

    #[test]
    fn file_names() {
        assert_eq!(file_name("Re: Q3 budget?"), "Re_ Q3 budget_.eml");
        assert_eq!(file_name("  "), "(no subject).eml");
        assert_eq!(file_name("..."), "message.eml");
    }
}
