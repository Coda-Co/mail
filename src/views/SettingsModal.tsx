import { useEffect, useRef, useState } from 'react';
import { Bold, ImagePlus, Italic, Link, Palette, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { Account, Signature } from '../api/types';
import { useApp } from '../state/app';
import { Modal, Popover, useToast } from '../components/ui';
import { RichEditor, format, type RichEditorHandle } from '../components/RichEditor';
import { AddAccountForm, AddWebAccountForm, RemoveAccountDialog } from './AccountDialogs';
import { PALETTE } from '../lib/colors';
import { isMac, keyLabel } from '../lib/platform';
import { webCalendarStatus } from '../lib/webCalendar';
import { now } from '../lib/clock';
import { TimeField, dayTimes } from '../components/DateTimePicker';

function WebCalendarConfirm({ account, onClose, onConfirm }: { account: Account; onClose: () => void; onConfirm: () => void }) {
  return (
    <Modal
      title="Show this calendar in Calendar?"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            Turn on
          </button>
        </>
      }
    >
      <div className="modal-body">
        <p style={{ margin: 0 }}>
          This reads your {account.displayName} calendar from Outlook on the web, using your sign-in there, and stores the next few weeks on this device. You can see it in Calendar, but changes still happen in Outlook on
          the web.
        </p>
        <p style={{ margin: 0 }}>{account.displayName} blocks third-party apps, so check that the client is fine with this before turning it on.</p>
        <p className="hint" style={{ margin: 0 }}>
          Nothing leaves this device. Turning it off deletes the stored events straight away.
        </p>
      </div>
    </Modal>
  );
}

type Tab = 'general' | 'accounts' | 'signatures';

function UpdatesGroup() {
  const { update, setUpdate } = useApp();
  const [checked, setChecked] = useState(false);
  if (update.state === 'unavailable') {
    return (
      <div className="settings-group">
        <h3>Updates</h3>
        <span className="hint">Version {update.currentVersion || 'unknown'}. This build doesn’t update itself; release builds check for updates automatically.</span>
      </div>
    );
  }
  const check = async () => {
    setChecked(true);
    setUpdate({ ...update, state: 'checking', error: undefined });
    setUpdate(await api.checkForUpdate());
  };
  const busy = update.state === 'checking' || update.state === 'downloading' || update.state === 'installing';
  let line: string;
  switch (update.state) {
    case 'checking':
      line = 'Checking for updates…';
      break;
    case 'downloading':
      line = `Downloading ${update.version}${update.progress != null ? ` · ${Math.round(update.progress * 100)}%` : '…'}`;
      break;
    case 'ready':
      line = `Version ${update.version} is ready. Restart to update${isMac ? '; it also installs the next time you quit' : ''}.`;
      break;
    case 'installing':
      line = `Installing ${update.version}…`;
      break;
    case 'error':
      line = `Couldn’t check for updates: ${update.error ?? 'unknown error'}`;
      break;
    case 'upToDate':
      line = checked ? 'You have the latest version.' : 'Up to date.';
      break;
    default:
      line = 'Mail checks for updates automatically every few hours.';
  }
  return (
    <div className="settings-group">
      <h3>Updates</h3>
      <div className="form-inline" style={{ alignItems: 'center' }}>
        <span>Version {update.currentVersion}</span>
        <span className="spacer" style={{ flex: 1 }} />
        {update.state === 'ready' ? (
          <button type="button" className="btn btn-primary" onClick={() => api.installUpdate()}>
            Restart to update
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={check}>
            Check for updates
          </button>
        )}
      </div>
      <span className="hint" role="status">
        {line}
        {update.checkedAt && update.state !== 'checking' && update.state !== 'downloading' && ` Last checked ${new Date(update.checkedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.`}
      </span>
      {update.state === 'ready' && update.notes && <div className="hint" style={{ whiteSpace: 'pre-wrap' }}>{update.notes}</div>}
    </div>
  );
}

/** Words added to the dictionary, each removable. */
function OwnWords() {
  const { settings, updateSettings } = useApp();
  return (
    <div className="own-words">
      <span className="form-label">Your words</span>
      <div className="own-words-list">
        {settings.dictionary.map((w) => (
          <span key={w} className="own-word">
            {w}
            <button type="button" aria-label={`Remove ${w}`} onClick={() => updateSettings({ dictionary: settings.dictionary.filter((x) => x !== w) })}>
              <X size={12} />
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

/** The AI Gateway key (kept in the OS credential store) and model for "Find times". */
function FindTimesGroup() {
  const { settings, updateSettings } = useApp();
  const toast = useToast();
  const [saved, setSaved] = useState<boolean | null>(null);
  const [key, setKey] = useState('');
  const [model, setModel] = useState(settings.aiModel);

  useEffect(() => {
    api.aiKeySaved().then(setSaved, () => setSaved(false));
  }, []);
  useEffect(() => setModel(settings.aiModel), [settings.aiModel]);

  const saveKey = async (value: string | null) => {
    try {
      setSaved(await api.setAiKey(value));
      setKey('');
      toast(value ? 'AI Gateway key saved' : 'AI Gateway key removed');
    } catch (e) {
      toast(`Couldn’t save the key: ${e instanceof Error ? e.message : e}`);
    }
  };

  const saveModel = async () => {
    if (model.trim() === settings.aiModel) return;
    try {
      await updateSettings({ aiModel: model.trim() });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
      setModel(settings.aiModel);
    }
  };

  return (
    <div className="settings-group">
      <h3>Find times</h3>
      <div className="form-row">
        <label htmlFor="ai-key">AI Gateway key</label>
        <div className="form-inline">
          <input
            id="ai-key"
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            style={{ maxWidth: 260 }}
            placeholder={saved ? 'Saved · paste to replace' : 'Paste your Vercel AI Gateway key'}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && key.trim()) void saveKey(key);
            }}
          />
          <button type="button" className="btn btn-primary" disabled={!key.trim()} onClick={() => void saveKey(key)}>
            Save
          </button>
          {saved && (
            <button type="button" className="btn btn-ghost" onClick={() => void saveKey(null)}>
              Remove
            </button>
          )}
        </div>
      </div>
      <div className="form-row">
        <label htmlFor="ai-model">Model</label>
        <input
          id="ai-model"
          className="input"
          spellCheck={false}
          style={{ maxWidth: 260 }}
          value={model}
          placeholder="openai/gpt-6-luna"
          onChange={(e) => setModel(e.target.value)}
          onBlur={() => void saveModel()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void saveModel();
          }}
        />
      </div>
      <span className="hint">
        {saved === false && 'Add a key to use Find times. '}
        Find times reads the meeting times an email proposes and checks them against your calendars. When you press it, that one email’s text (with the quoted thread,
        subject and sender’s name) is sent to the Vercel AI Gateway and the model above. Nothing is sent otherwise, and your calendar never leaves this device. The key
        is kept in the {isMac ? 'Keychain' : 'Windows Credential Manager'}.
      </span>
    </div>
  );
}

function GeneralTab() {
  const { settings, updateSettings, disk } = useApp();
  return (
    <>
      <div className="settings-group">
        <h3>Appearance</h3>
        <div className="form-inline">
          {(['light', 'dark', 'system'] as const).map((t) => (
            <label key={t} className="check">
              <input type="radio" name="theme" checked={settings.theme === t} onChange={() => updateSettings({ theme: t })} />
              {t === 'system' ? 'Match system' : t[0].toUpperCase() + t.slice(1)}
            </label>
          ))}
        </div>
      </div>
      <div className="settings-group">
        <h3>Notifications</h3>
        <label className="check">
          <input type="checkbox" checked={settings.notifications} onChange={(e) => updateSettings({ notifications: e.target.checked })} />
          Desktop notifications for new mail and reminders
        </label>
        <span className="hint">Turn them off for single accounts under Accounts.</span>
      </div>
      <div className="settings-group">
        <h3>Calendar</h3>
        <div className="form-row">
          <span className="form-label">Working hours</span>
          <div className="when-row">
            <TimeField
              label="Working hours start"
              value={settings.workStart}
              options={dayTimes().filter((o) => o.minutes < settings.workEnd)}
              onChange={(m) => updateSettings({ workStart: m })}
            />
            <span className="when-sep">–</span>
            <TimeField
              label="Working hours end"
              value={settings.workEnd}
              options={[...dayTimes(), { minutes: 24 * 60 }].filter((o) => o.minutes > settings.workStart)}
              onChange={(m) => updateSettings({ workEnd: m })}
            />
          </div>
        </div>
        <span className="hint">The calendar shades the hours outside these.</span>
      </div>
      <FindTimesGroup />
      <div className="settings-group">
        <h3>Spelling</h3>
        <label className="check">
          <input type="checkbox" checked={settings.spellcheck} onChange={(e) => updateSettings({ spellcheck: e.target.checked })} />
          Underline misspelt words
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.autocorrect} onChange={(e) => updateSettings({ autocorrect: e.target.checked })} />
          Correct common typos as I type
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.autocapitalize} onChange={(e) => updateSettings({ autocapitalize: e.target.checked })} />
          Capitalise sentences, days and months
        </label>
        <div className="form-row">
          <label htmlFor="spelling-language">Language</label>
          <select
            id="spelling-language"
            className="select"
            style={{ maxWidth: 260 }}
            value={settings.spellingLanguage}
            onChange={(e) => updateSettings({ spellingLanguage: e.target.value as 'en-GB' | 'en-US' })}
          >
            <option value="en-GB">English (UK)</option>
            <option value="en-US">English (US)</option>
          </select>
        </div>
        <span className="hint">
          Click an underlined word for suggestions, or press {keyLabel('Mod+;')} to go to the next one. Backspace straight after a correction or capital puts back what you typed.
        </span>
        {settings.dictionary.length > 0 && <OwnWords />}
      </div>
      <div className="settings-group">
        <h3>Keyboard</h3>
        <div className="form-row">
          <label htmlFor="ctrlf">{keyLabel('Mod+F')} in mail</label>
          <select id="ctrlf" className="select" style={{ maxWidth: 260 }} value={settings.ctrlF} onChange={(e) => updateSettings({ ctrlF: e.target.value as 'forward' | 'find' })}>
            <option value="forward">Forward (like Outlook)</option>
            <option value="find">Find in this view</option>
          </select>
        </div>
        <span className="hint">
          {keyLabel('Mod+N')} new · {keyLabel('Mod+R')} reply · {keyLabel('Mod+Shift+R')} reply all · E archive · Delete delete · {keyLabel('Mod+U')} mark unread · {keyLabel('Mod+Z')} undo · {keyLabel('Mod+Enter')} send · {keyLabel('Mod+E')} search · Esc close (empty or unchanged drafts are discarded) ·{' '}
          {keyLabel('Mod+1')} mail · {keyLabel('Mod+2')} calendar · {keyLabel('Mod+3')} people · {keyLabel('Mod+4')}–{keyLabel('Mod+9')} mailboxes, in tab order · J/K next, previous
        </span>
        <span className="hint">
          Writing: {keyLabel('Mod+B')} bold · {keyLabel('Mod+I')} italic · {keyLabel('Mod+U')} underline · {keyLabel('Mod+K')} link · {keyLabel('Mod+Shift+8')} bullets · {keyLabel('Mod+Shift+7')} numbers · Tab / Shift+Tab nest a list item · start a line with “- ” or “1. ” for a list
        </span>
      </div>
      <div className="settings-group">
        <h3>Images</h3>
        <div className="form-row">
          <label htmlFor="remote-images">Images in mail</label>
          <select
            id="remote-images"
            className="select"
            style={{ maxWidth: 260 }}
            value={settings.remoteImages}
            onChange={(e) => updateSettings({ remoteImages: e.target.value as 'show' | 'ask' })}
          >
            <option value="show">Show automatically</option>
            <option value="ask">Ask before showing</option>
          </select>
        </div>
        <span className="hint">
          Images load from the sender’s server, which can tell them when you opened the message. Images in Junk are never shown automatically. Senders you choose to always show are allowed either way.
        </span>
      </div>
      <div className="settings-group">
        <h3>Data on this device</h3>
        <span className="hint">
          Mail for Graph accounts is stored on this device so it works offline. Full-disk encryption (BitLocker or FileVault) is{' '}
          <b>{disk === 'on' ? 'on' : disk === 'off' ? 'off' : 'unknown'}</b>.
        </span>
      </div>
      <UpdatesGroup />
    </>
  );
}

function AccountCard({ account, highlight }: { account: Account; highlight: boolean }) {
  const app = useApp();
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const [confirmingCalendar, setConfirmingCalendar] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView({ block: 'center' });
  }, [highlight]);
  const patch = async (p: Parameters<typeof api.updateAccount>[1]) => {
    try {
      await api.updateAccount(account.id, p);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
    await app.reloadAccounts();
  };
  return (
    <div className="account-card" ref={ref} style={highlight ? { borderColor: 'var(--accent)' } : undefined}>
      <div className="top">
        <span className="acc-square" style={{ background: account.color }} />
        <div className="grow">
          <input
            className="input"
            style={{ border: 'none', padding: 0, minHeight: 0, fontWeight: 600, width: '100%' }}
            aria-label="Account name"
            defaultValue={account.displayName}
            onBlur={(e) => e.target.value.trim() && e.target.value !== account.displayName && patch({ displayName: e.target.value.trim() })}
          />
          <div className="email">
            {account.email} · {account.kind === 'web' ? 'Web account' : 'Microsoft Graph'}
            {account.syncState === 'needsAuth' && ' · sign in again'}
            {account.syncState === 'error' && ` · ${account.syncError ?? 'sync error'}`}
          </div>
        </div>
        <button type="button" className="btn btn-ghost btn-icon" aria-label={`Remove ${account.displayName}`} onClick={() => setRemoving(true)}>
          <Trash2 size={15} />
        </button>
      </div>
      {account.kind === 'graph' && (
        <div className="swatches" role="radiogroup" aria-label="Colour">
          {PALETTE.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={account.color === c} aria-label={c} className={`swatch${account.color === c ? ' selected' : ''}`} style={{ background: c }} onClick={() => patch({ color: c })} />
          ))}
        </div>
      )}
      <div className="form-inline">
        <label className="check">
          <input type="checkbox" checked={account.notifications} onChange={(e) => patch({ notifications: e.target.checked })} /> Notifications
        </label>
        {account.kind === 'graph' && (
          <>
            <label className="check">
              Keep offline
              <select className="select" value={account.offlineMonths} onChange={(e) => patch({ offlineMonths: Number(e.target.value) })}>
                {[1, 3, 6, 12, 24].map((m) => (
                  <option key={m} value={m}>
                    {m === 1 ? '1 month' : `${m} months`}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {account.kind === 'web' && (
          <button
            type="button"
            className="btn btn-small"
            onClick={async () => {
              const r = await api.upgradeWebAccount(account.id);
              if (r.kind === 'needsAdminApproval') await api.openExternal(r.adminConsentUrl);
              await app.reloadAccounts();
            }}
          >
            Request approval
          </button>
        )}
      </div>
      {account.kind === 'web' && (
        <div className="web-calendar-setting">
          <label className="check">
            <input type="checkbox" checked={account.webCalendar} onChange={(e) => (e.target.checked ? setConfirmingCalendar(true) : patch({ webCalendar: false }))} /> Show this calendar in Calendar
          </label>
          <span className="hint">{account.webCalendar ? webCalendarStatus(account, now()) : 'Read-only, from Outlook on the web. Off by default.'}</span>
        </div>
      )}
      {confirmingCalendar && <WebCalendarConfirm account={account} onClose={() => setConfirmingCalendar(false)} onConfirm={() => patch({ webCalendar: true })} />}
      {removing && <RemoveAccountDialog account={account} onClose={() => setRemoving(false)} />}
    </div>
  );
}

function AccountsTab({ focus }: { focus?: string }) {
  const { accounts } = useApp();
  return (
    <>
      <div className="settings-group">
        <h3>Accounts</h3>
        {accounts.length === 0 && <span className="hint">No accounts yet.</span>}
        {accounts.map((a) => (
          <AccountCard key={a.id} account={a} highlight={a.id === focus} />
        ))}
      </div>
      <div className="settings-group">
        <AddAccountForm onDone={() => {}} />
      </div>
      <div className="settings-group">
        <AddWebAccountForm onDone={() => {}} />
      </div>
    </>
  );
}

function SignatureEditor({ signature, onSaved, onDeleted }: { signature: Signature; onSaved: (s: Signature) => void; onDeleted: () => void }) {
  const [sig, setSig] = useState(signature);
  const [dirty, setDirty] = useState(false);
  const editor = useRef<RichEditorHandle>(null);
  const savedRange = useRef<Range | null>(null);
  const [linkAnchor, setLinkAnchor] = useState<HTMLElement | null>(null);
  const toast = useToast();
  useEffect(() => {
    setSig(signature);
    setDirty(false);
  }, [signature]);
  const set = (p: Partial<Signature>) => {
    setSig((s) => ({ ...s, ...p }));
    setDirty(true);
  };
  const exec = (cmd: string, value?: string) => {
    editor.current?.element()?.focus();
    format(cmd, value);
    const html = editor.current?.element()?.innerHTML ?? sig.html;
    set({ html });
  };
  return (
    <div className="form-row" style={{ gap: 10 }}>
      <div className="form-inline">
        <input className="input" style={{ flex: 1 }} aria-label="Signature name" value={sig.name} onChange={(e) => set({ name: e.target.value })} />
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          aria-label="Delete signature"
          onClick={async () => {
            await api.deleteSignature(sig.id);
            onDeleted();
          }}
        >
          <Trash2 size={15} />
        </button>
      </div>
      <div className="signature-editor">
        <div className="editor-toolbar" onMouseDown={(e) => (e.target as HTMLElement).tagName !== 'INPUT' && e.preventDefault()}>
          <button type="button" aria-label="Bold" onClick={() => exec('bold')}>
            <Bold size={15} />
          </button>
          <button type="button" aria-label="Italic" onClick={() => exec('italic')}>
            <Italic size={15} />
          </button>
          <button
            type="button"
            aria-label="Link"
            onClick={(e) => {
              const sel = window.getSelection();
              savedRange.current = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
              setLinkAnchor(e.currentTarget);
            }}
          >
            <Link size={15} />
          </button>
          <label aria-label="Text colour" title="Text colour">
            <Palette size={15} />
            <input type="color" onChange={(e) => exec('foreColor', e.target.value)} />
          </label>
          <label aria-label="Insert logo image" title="Insert logo image">
            <ImagePlus size={15} />
            <input
              type="file"
              accept="image/png,image/jpeg,image/gif,image/svg+xml"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (file.size > 200_000) {
                  toast('Choose an image under 200 KB for a signature.');
                  return;
                }
                const reader = new FileReader();
                reader.onload = () => exec('insertHTML', `<img src="${reader.result}" alt="" style="max-height:60px">`);
                reader.readAsDataURL(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>
        <RichEditor ref={editor} label="Signature" html={sig.html} onChange={(html) => set({ html })} placeholder="Your signature" />
      </div>
      {linkAnchor && (
        <Popover anchor={linkAnchor} onClose={() => setLinkAnchor(null)} width={300}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const url = new FormData(e.currentTarget).get('url')?.toString().trim();
              setLinkAnchor(null);
              if (!url) return;
              editor.current?.element()?.focus();
              const sel = window.getSelection();
              if (savedRange.current && sel) {
                sel.removeAllRanges();
                sel.addRange(savedRange.current);
              }
              if (sel && sel.isCollapsed) exec('insertHTML', `<a href="${url.replace(/"/g, '&quot;')}">${url.replace(/</g, '&lt;')}</a>`);
              else exec('createLink', url);
            }}
          >
            <input name="url" className="menu-input" autoFocus placeholder="https://" aria-label="Link address" defaultValue="https://" />
          </form>
        </Popover>
      )}
      <div className="form-inline">
        <label className="check">
          <input type="checkbox" checked={sig.defaultNew} onChange={(e) => set({ defaultNew: e.target.checked })} /> Default for new messages
        </label>
        <label className="check">
          <input type="checkbox" checked={sig.defaultReply} onChange={(e) => set({ defaultReply: e.target.checked })} /> Default for replies and forwards
        </label>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="btn btn-primary"
          disabled={!dirty}
          onClick={async () => {
            onSaved(await api.saveSignature(sig));
            setDirty(false);
            toast('Signature saved');
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}

function SignaturesTab() {
  const { graphAccounts } = useApp();
  const [accountId, setAccountId] = useState(graphAccounts[0]?.id ?? '');
  const [sigs, setSigs] = useState<Signature[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const reload = async (keep?: string) => {
    const list = await api.listSignatures(accountId);
    setSigs(list);
    setSelected(keep && list.some((s) => s.id === keep) ? keep : (list[0]?.id ?? null));
  };
  useEffect(() => {
    if (accountId) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);
  const current = sigs.find((s) => s.id === selected);
  return (
    <div className="settings-group">
      <h3>Signatures</h3>
      <span className="hint">Inserted when a draft opens and swapped when you change From. Stored on this device.</span>
      <div className="form-inline">
        <select className="select" aria-label="Account" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {graphAccounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.displayName}
            </option>
          ))}
        </select>
        <div className="form-inline" style={{ gap: 4 }}>
          {sigs.map((s) => (
            <button key={s.id} type="button" className={`chip${s.id === selected ? ' active' : ''}`} onClick={() => setSelected(s.id)}>
              {s.name}
            </button>
          ))}
          <button
            type="button"
            className="chip"
            onClick={async () => {
              const s = await api.saveSignature({ id: '', accountId, name: 'New signature', html: '<div><br></div>', defaultNew: sigs.length === 0, defaultReply: sigs.length === 0 });
              reload(s.id);
            }}
          >
            + New
          </button>
        </div>
      </div>
      {current ? <SignatureEditor signature={current} onSaved={(s) => reload(s.id)} onDeleted={() => reload()} /> : <span className="hint">No signatures for this account.</span>}
    </div>
  );
}

export function SettingsModal() {
  const app = useApp();
  const raw = app.settingsTab ?? 'general';
  const [tab, setTab] = useState<Tab>(raw.startsWith('account:') ? 'accounts' : (raw as Tab));
  const focus = raw.startsWith('account:') ? raw.slice(8) : undefined;
  const tabs: [Tab, string][] = [
    ['general', 'General'],
    ['accounts', 'Accounts'],
    ['signatures', 'Signatures'],
  ];
  return (
    <Modal title="Settings" onClose={app.closeSettings} wide>
      <div className="settings">
        <div className="settings-nav">
          {tabs.map(([t, label]) => (
            <button key={t} type="button" className={`nav-item${tab === t ? ' selected' : ''}`} onClick={() => setTab(t)}>
              {label}
            </button>
          ))}
        </div>
        <div className="settings-content">
          {tab === 'general' && <GeneralTab />}
          {tab === 'accounts' && <AccountsTab focus={focus} />}
          {tab === 'signatures' && <SignaturesTab />}
        </div>
      </div>
    </Modal>
  );
}
