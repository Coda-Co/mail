//! Pending operations: local changes waiting to be replayed against the server.
//! All ids are raw ids within the account.

use crate::model::{EventResponse, ShowAs};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Op {
    MarkRead { ids: Vec<String>, read: bool },
    Flag { ids: Vec<String>, flagged: bool },
    /// destination: raw folder id or a Graph well-known folder name.
    Move { ids: Vec<String>, destination: String },
    DeleteMessages { ids: Vec<String> },
    SaveDraft { draft_id: String },
    DeleteServerDraft { server_id: String },
    Send { draft_id: String },
    CreateEvent { event_id: String },
    UpdateEvent {
        event_id: String,
        /// Send only the attendee list, so Exchange invites the people added and cancels
        /// for the people removed without sending everyone else an update.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        attendees_only: bool,
    },
    RespondEvent {
        event_id: String,
        response: EventResponse,
        /// Whether the organiser is told. Ops queued before this existed always sent.
        #[serde(default = "yes")]
        send_response: bool,
        /// A note to the organiser with the response.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        comment: Option<String>,
    },
    /// Carries the value: an update's reply can overwrite the stored event before this is sent.
    SetEventShowAs { event_id: String, show_as: ShowAs },
    DeleteEvent { event_id: String },
}

fn yes() -> bool {
    true
}

impl Op {
    pub fn kind(&self) -> &'static str {
        match self {
            Op::MarkRead { .. } => "markRead",
            Op::Flag { .. } => "flag",
            Op::Move { .. } => "move",
            Op::DeleteMessages { .. } => "deleteMessages",
            Op::SaveDraft { .. } => "saveDraft",
            Op::DeleteServerDraft { .. } => "deleteServerDraft",
            Op::Send { .. } => "send",
            Op::CreateEvent { .. } => "createEvent",
            Op::UpdateEvent { .. } => "updateEvent",
            Op::RespondEvent { .. } => "respondEvent",
            Op::SetEventShowAs { .. } => "setEventShowAs",
            Op::DeleteEvent { .. } => "deleteEvent",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn serialises_with_draft_id_key() {
        let v = serde_json::to_value(Op::Send { draft_id: "d1".into() }).unwrap();
        assert_eq!(v, serde_json::json!({"op": "send", "draftId": "d1"}));
        let back: Op = serde_json::from_value(v).unwrap();
        assert_eq!(back.kind(), "send");
    }

    #[test]
    fn responses_queued_before_send_response_existed_still_send() {
        let op: Op = serde_json::from_str(r#"{"op":"respondEvent","eventId":"E1","response":"accepted"}"#).unwrap();
        assert_eq!(op, Op::RespondEvent { event_id: "E1".into(), response: EventResponse::Accepted, send_response: true, comment: None });
    }

    #[test]
    fn event_updates_queued_before_attendees_only_existed_update_everything() {
        let op: Op = serde_json::from_str(r#"{"op":"updateEvent","eventId":"E1"}"#).unwrap();
        assert_eq!(op, Op::UpdateEvent { event_id: "E1".into(), attendees_only: false });
        let v = serde_json::to_value(Op::UpdateEvent { event_id: "E1".into(), attendees_only: false }).unwrap();
        assert_eq!(v, serde_json::json!({"op": "updateEvent", "eventId": "E1"}));
    }
}
