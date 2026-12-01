import { MailboxTabs } from './MailboxTabs';
import { ArrowDownToLine, SquarePen } from 'lucide-react';
import { api } from '../api';
import { runCommand } from '../lib/commands';
import { useApp } from '../state/app';
import { isMac, keyLabel } from '../lib/platform';
import { SyncIndicator } from './SyncIndicator';

/**
 * The bar across the top of the main area: mailbox tabs, sync, and New email outside Mail.
 * Search isn't here; each view puts its own on the canvas, beneath the tabs.
 */
export function TopBar() {
  // In Mail, New email sits above the reading pane instead.
  const inMail = useApp().route.view === 'mail';
  return (
    <header className="topbar">
      <MailboxTabs />
      <span className="topbar-fill" />
      <span className="spacer" />
      <UpdateButton />
      <SyncIndicator />
      {!inMail && (
        <button
          type="button"
          className="btn btn-ghost btn-icon topbar-new"
          onClick={() => runCommand('newMessage')}
          title={`New email (${keyLabel('Mod+N')})`}
          aria-label="New email"
        >
          <SquarePen size={18} />
        </button>
      )}
    </header>
  );
}

/** Shown once a new version has downloaded; installs it and relaunches. */
function UpdateButton() {
  const { update } = useApp();
  if (update.state !== 'ready' && update.state !== 'installing') return null;
  const installing = update.state === 'installing';
  return (
    <button
      type="button"
      className="btn btn-ghost btn-small"
      disabled={installing}
      onClick={() => api.installUpdate()}
      title={installing ? undefined : `Mail ${update.version} is ready${isMac ? '. It also installs the next time you quit.' : ''}`}
    >
      <ArrowDownToLine size={14} />
      {installing ? 'Updating…' : 'Restart to update'}
    </button>
  );
}
