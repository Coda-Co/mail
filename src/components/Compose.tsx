import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import { ExternalLink, Paperclip, X } from 'lucide-react';
import { api, EVENTS, onEvent } from '../api';
import type { Draft, Message } from '../api/types';
import { AccountPicker } from './AccountPicker';
import { AddressField } from './AddressField';
import { SignaturePicker } from './SignaturePicker';
import { RichEditor, type RichEditorHandle } from './RichEditor';
import { FormatToolbar } from './FormatToolbar';
import { useFieldCapitals } from './Spelling';
import { useToast } from './ui';
import { useCommand } from '../lib/commands';
import { MessageBody } from './MessageBody';
import { FileIcon } from './FileIcon';
import { keyLabel, isMac } from '../lib/platform';
import { matches } from '../lib/shortcuts';
import { hasNoContent } from '../lib/drafts';
import { formatSize } from '../lib/text';
import { fullTime } from '../lib/dates';
import { useApp } from '../state/app';

type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

/** Local editing state for a draft, autosaved to the core (and from there to the server's Drafts). */
export function useDraft(initial: Draft) {
  const [draft, setDraft] = useState(initial);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const latest = useRef(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);
  // Changed in this window, saved or not.
  const touched = useRef(false);
  // Bumped on every local edit, so a fetch that started before one can tell it is stale.
  const edits = useRef(0);

  const save = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current) return latest.current;
    dirty.current = false;
    setSaveState('saving');
    try {
      const saved = await api.updateDraft(latest.current);
      if (!dirty.current) {
        // Keep local text; take server-side fields.
        latest.current = { ...latest.current, savedToServer: saved.savedToServer, updatedAt: saved.updatedAt };
        setDraft(latest.current);
        setSaveState('saved');
      }
      return latest.current;
    } catch {
      dirty.current = true;
      setSaveState('error');
      return latest.current;
    }
  }, []);

  const update = useCallback(
    (patch: Partial<Draft>) => {
      latest.current = { ...latest.current, ...patch };
      setDraft(latest.current);
      dirty.current = true;
      touched.current = true;
      edits.current += 1;
      setSaveState('dirty');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(save, 800);
    },
    [save],
  );

  const replace = useCallback((d: Draft) => {
    latest.current = d;
    setDraft(d);
  }, []);

  // Pick up edits made in another window (pop-out) while we're not editing.
  // Our own autosaves fire this event too. If the user typed while the fetch was
  // in flight, the fetched copy is older than the editor, and taking it would
  // reset the editor (caret to the start, newest keystrokes lost), so drop it.
  useEffect(
    () =>
      onEvent<{ draftId: string }>(EVENTS.draftChanged, ({ draftId }) => {
        if (draftId !== initial.id || dirty.current) return;
        const seen = edits.current;
        api
          .getDraft(draftId)
          .then((d) => {
            if (dirty.current || edits.current !== seen) return;
            replace(d);
          })
          .catch(() => {});
      }),
    [initial.id, replace],
  );

  // Save on unmount.
  useEffect(
    () => () => {
      if (dirty.current) api.updateDraft(latest.current).catch(() => {});
    },
    [],
  );

  return { draft, update, replace, save, saveState, touched };
}

export type ComposeLayout = 'inline' | 'popout';

const MODE_TITLE: Record<Draft['mode'], string> = { new: 'New message', reply: 'Reply', replyAll: 'Reply all', forward: 'Forward' };

interface Props {
  initial: Draft;
  layout: ComposeLayout;
  /** Called after send, discard, pop-out, or close (Escape: saved, kept in Drafts). */
  onDone: (outcome: 'sent' | 'discarded' | 'poppedOut' | 'closed') => void;
  autoFocus?: boolean;
}

export function Compose({ initial, layout, onDone, autoFocus }: Props) {
  const { draft, update, replace, save, saveState, touched } = useDraft(initial);
  const mounted = useRef(false);
  // Sent, discarded, closed, popped out or docked back: not abandoned.
  const ended = useRef(false);
  const done = (outcome: Parameters<Props['onDone']>[0]) => {
    ended.current = true;
    onDone(outcome);
  };
  const toast = useToast();
  const { sync, openSettings, settings } = useApp();
  const subjectField = useFieldCapitals(settings.autocapitalize);
  const editor = useRef<RichEditorHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  // Cc is always offered; Bcc stays behind its toggle unless the draft already has some.
  const [showCc, setShowCc] = useState(true);
  const [showBcc, setShowBcc] = useState(initial.bcc.length > 0);
  const [sending, setSending] = useState(false);
  // A held or failed send shows why on the card.
  const [error, setError] = useState<string | null>(
    initial.status === 'unknown' || initial.status === 'failed' ? (initial.error ?? null) : null,
  );
  const [source, setSource] = useState<Message | null>(null);
  const isNewLike = draft.mode === 'new' || draft.mode === 'forward';

  useEffect(() => {
    if (layout === 'popout' && draft.sourceMessageId && draft.mode !== 'forward') api.getMessage(draft.sourceMessageId).then(setSource).catch(() => {});
  }, [layout, draft.sourceMessageId, draft.mode]);

  useEffect(() => {
    if (autoFocus && draft.to.length > 0) setTimeout(() => editor.current?.focus(), 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = async () => {
    if (sending) return;
    setError(null);
    setSending(true);
    try {
      await save();
      const result = await api.sendDraft(draft.id);
      // Sending goes through the outbox: online it leaves within seconds, offline on reconnect.
      if (result.status === 'queued' || result.status === 'sending')
        toast(sync.online ? 'Sending…' : 'Queued. It will send when you’re back online.');
      else if (result.status === 'unknown') toast('Held: it may not have sent. Check Sent before trying again.');
      else if (result.status === 'failed') throw new Error(result.error ?? 'Sending failed.');
      else toast('Sent');
      done('sent');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const discard = async () => {
    await api.discardDraft(draft.id);
    done('discarded');
  };

  // Left without a change (moved to another message, closed the thread): a reply or
  // forward nobody touched isn't kept in Drafts. Once sent, discarded, closed, popped out
  // or docked back, the draft carries on elsewhere and is left alone. The check waits a
  // tick after unmount so React's dev double-mount doesn't count as leaving, and the core
  // keeps any draft that has been changed, here or in another window.
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const d = draftRef.current;
      if (d.mode === 'new' || d.edited !== false || touched.current || ended.current) return;
      setTimeout(() => {
        if (!mounted.current) api.discardIfUntouched(d.id).catch(() => {});
      }, 0);
    };
  }, [touched]);

  // Escape closes the draft, like closing a compose window in Outlook: a
  // reply or forward nobody has changed, or a new message with no content,
  // is discarded; anything else is saved. A pop-out window always takes it;
  // an inline draft only while focus is inside it, so Escape elsewhere in
  // the thread works as before.
  const worthKeeping = async () => {
    if (draft.mode !== 'new') return draft.edited !== false || touched.current;
    const sig = draft.signatureId ? (await api.listSignatures(draft.accountId)).find((x) => x.id === draft.signatureId) : undefined;
    return !hasNoContent(draft, sig?.html);
  };
  useCommand('escape', () => {
    if (layout === 'inline' && !root.current?.contains(document.activeElement)) return false;
    void worthKeeping()
      .catch(() => true)
      .then((keep) => (keep ? save().then(() => done('closed')) : discard()));
  });

  const popOut = async () => {
    await save();
    await api.popOut('draft', draft.id);
    done('poppedOut');
  };

  const dockBack = async () => {
    ended.current = true;
    await save();
    await api.dockBack(draft.id);
  };

  const attach = async () => {
    await save();
    replace(await api.addAttachment(draft.id));
  };

  // Files pasted with Ctrl/Cmd+V: copied in Explorer or Finder, copied from a message here, or
  // a screenshot. Taken in the capture phase, before the editor or an address field sees it.
  // A paste that carries HTML (a selection from Word or a web page, perhaps with a picture in
  // it) is left to the editor, so pasting formatted text works as before.
  const onPaste = (e: ClipboardEvent) => {
    const data = e.clipboardData;
    const types = Array.from(data.types);
    if (types.includes('text/html')) return;
    const fileUris = /^file:/m.test(data.getData('text/uri-list'));
    if (!types.includes('Files') && !fileUris) return;
    e.preventDefault();
    e.stopPropagation();
    // Read now: the event's data is gone once the handler returns.
    const carried = Array.from(data.files);
    void pasteFiles(carried);
  };
  const pasteFiles = async (carried: File[]) => {
    await save();
    setError(null);
    // The system clipboard gives real files with their names, and works where the web view
    // hands over only an icon or nothing at all (Finder). Fall back to what the event carried.
    let fromClipboard: Draft | null;
    try {
      fromClipboard = await api.pasteAttachments(draft.id);
    } catch (err) {
      setError(`Couldn't paste attachments: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (fromClipboard) replace(fromClipboard);
    else await attachFiles(carried);
  };

  // Files dragged in from Explorer, Finder or the desktop. Only drags that carry files
  // are taken over, so dragging text within the editor still works as normal.
  const [dropping, setDropping] = useState(false);
  const dragDepth = useRef(0);
  const carriesFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  const onDragEnter = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDropping(true);
  };
  const onDragOver = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDropping(false);
  };
  const onDrop = async (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    // Stop the editor (or the web view) from inserting or opening the file.
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = 0;
    setDropping(false);
    // Folders show up as entries with no file behind them; skip those.
    const files = Array.from(e.dataTransfer.items ?? [])
      .filter((i) => i.kind === 'file' && !i.webkitGetAsEntry?.()?.isDirectory)
      .map((i) => i.getAsFile())
      .filter((f): f is File => f !== null);
    if (files.length === 0) return;
    await save();
    setError(null);
    await attachFiles(files);
  };
  const attachFiles = async (files: File[]) => {
    for (const f of files) {
      try {
        replace(await api.addAttachmentFile(draft.id, f));
      } catch (err) {
        setError(`Couldn't attach ${f.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };
  const dropProps = { onDragEnter, onDragOver, onDragLeave, onDrop, onPasteCapture: onPaste };
  const dropHint = dropping && (
    <div className="drop-hint" aria-hidden>
      <Paperclip size={18} />
      Drop to attach
    </div>
  );

  const removeAttachment = async (id: string) => {
    await save();
    replace(await api.removeAttachment(draft.id, id));
  };

  const changeAccount = async (accountId: string) => {
    await save();
    replace(await api.changeDraftAccount(draft.id, accountId));
  };

  const changeSignature = async (signatureId: string | null) => {
    await save();
    try {
      replace(await api.setDraftSignature(draft.id, signatureId));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (matches(e, 'Mod+Enter', isMac)) {
      e.preventDefault();
      e.stopPropagation();
      send();
    }
  };

  const saveLabel = saveState === 'saved' ? 'Draft saved' : saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Not saved' : '';

  const fromRow = (
    <div className="field-row">
      <span className="field-label">From</span>
      <AccountPicker accountId={draft.accountId} onChange={changeAccount} />
      <SignaturePicker accountId={draft.accountId} signatureId={draft.signatureId} onChange={changeSignature} onManage={() => openSettings('signatures')} />
    </div>
  );
  const toRow = (
    <div className="field-row">
      <span className="field-label">To</span>
      <AddressField label="To" value={draft.to} onChange={(to) => update({ to })} autoFocus={autoFocus && draft.to.length === 0} />
      {/* Out of the tab order, so Tab goes from To straight on to the next field. */}
      {(!showCc || !showBcc) && (
        <span className="cc-toggles">
          {!showCc && (
            <button type="button" tabIndex={-1} onClick={() => setShowCc(true)}>
              Cc
            </button>
          )}
          {!showBcc && (
            <button type="button" tabIndex={-1} onClick={() => setShowBcc(true)}>
              Bcc
            </button>
          )}
        </span>
      )}
    </div>
  );
  const ccRow = showCc && (
    <div className="field-row">
      <span className="field-label">Cc</span>
      <AddressField label="Cc" value={draft.cc} onChange={(cc) => update({ cc })} />
    </div>
  );
  const bccRow = showBcc && (
    <div className="field-row">
      <span className="field-label">Bcc</span>
      <AddressField label="Bcc" value={draft.bcc} onChange={(bcc) => update({ bcc })} />
    </div>
  );
  const subjectRow = (isNewLike || layout === 'popout') && (
    <div className="field-row">
      <span className="field-label">Subject</span>
      <input ref={subjectField} className="plain" aria-label="Subject" autoCapitalize={settings.autocapitalize ? 'off' : undefined} value={draft.subject} onChange={(e) => update({ subject: e.target.value })} />
    </div>
  );
  const toolbar = <FormatToolbar editor={editor} onChange={(bodyHtml) => update({ bodyHtml })} />;
  const body = (
    <RichEditor
      ref={editor}
      className="draft-editor"
      label="Message text"
      spelling
      html={draft.bodyHtml}
      onChange={(bodyHtml) => update({ bodyHtml })}
      placeholder={draft.mode === 'new' ? 'Write your message…' : 'Write your reply…'}
    />
  );
  const attachments = draft.attachments.length > 0 && (
    <div className="attachments draft-attachments">
      {draft.attachments.map((a) => (
        <span key={a.id} className="attachment-chip">
          <FileIcon name={a.name} contentType={a.contentType} />
          <span className="name">{a.name}</span>
          <span className="size">{formatSize(a.size)}</span>
          <button type="button" className="remove" aria-label={`Remove ${a.name}`} onClick={() => removeAttachment(a.id)}>
            <X size={14} />
          </button>
        </span>
      ))}
    </div>
  );

  if (layout === 'popout') {
    return (
      <div className={`popout${dropping ? ' dropping' : ''}`} ref={root} onKeyDown={onKeyDown} {...dropProps}>
        {dropHint}
        <div className="popout-toolbar">
          <button type="button" className="btn btn-primary" onClick={send} disabled={sending}>
            Send
          </button>
          <span className="kbd-hint">{keyLabel('Mod+Enter')}</span>
          <span className="spacer" />
          <span className="kbd-hint">{saveLabel}</span>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Attach a file" title="Attach a file" onClick={attach}>
            <Paperclip size={16} />
          </button>
          <button type="button" className="btn btn-ghost" onClick={dockBack}>
            Dock back
          </button>
          <button type="button" className="btn btn-ghost" onClick={discard}>
            Discard
          </button>
        </div>
        {error && <div className="draft-error">{error}</div>}
        {fromRow}
        {toRow}
        {ccRow}
        {bccRow}
        {subjectRow}
        {/* Attachments sit above the message, under the address fields. */}
        {attachments}
        {toolbar}
        <div className="popout-body">
          {body}
          {source && (
            <div className="quoted">
              <span className="meta">
                {source.from.name || source.from.email} · {fullTime(source.receivedAt)}
              </span>
              <MessageBody html={source.bodyHtml} />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`draft-section${dropping ? ' dropping' : ''}`} ref={root} aria-label={`${MODE_TITLE[draft.mode]} draft`} onKeyDown={onKeyDown} {...dropProps}>
      {dropHint}
      {/* Send leads the draft, so it's reachable without scrolling past a long message. */}
      <div className="draft-section-header">
        <button type="button" className="btn btn-primary" onClick={send} disabled={sending}>
          Send
        </button>
        <span className="kbd-hint">{keyLabel('Mod+Enter')}</span>
        <span className="spacer" />
        <span className="kbd-hint">{saveLabel}</span>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Attach a file" title="Attach a file" onClick={attach}>
          <Paperclip size={16} />
        </button>
        <button type="button" className="btn btn-ghost" onClick={popOut}>
          <ExternalLink size={14} />
          Pop out
        </button>
        <button type="button" className="btn btn-ghost" onClick={discard}>
          Discard
        </button>
      </div>
      {fromRow}
      {toRow}
      {ccRow}
      {bccRow}
      {subjectRow}
      {/* Attachments sit above the message, under the address fields. */}
      {attachments}
      {toolbar}
      {body}
      {error && <div className="draft-error">{error}</div>}
    </div>
  );
}

/** Shown in place of a draft that's open in its own window. */
export function PoppedOutDraft({ draft }: { draft: Draft }) {
  return (
    <div className="draft-section">
      <div className="draft-popped">
        <ExternalLink size={14} />
        <span style={{ flex: 1 }}>{MODE_TITLE[draft.mode]} is open in its own window.</span>
        <button type="button" className="btn btn-small" onClick={() => api.dockBack(draft.id)}>
          Dock back
        </button>
      </div>
    </div>
  );
}

/** Shown in place of an inline draft closed with Escape; the draft stays saved. */
export function ClosedDraft({ draft, onOpen }: { draft: Draft; onOpen: () => void }) {
  return (
    <div className="draft-section">
      <div className="draft-popped">
        <span style={{ flex: 1 }}>{MODE_TITLE[draft.mode]} draft saved.</span>
        <button type="button" className="btn btn-small" onClick={onOpen}>
          Continue editing
        </button>
      </div>
    </div>
  );
}
