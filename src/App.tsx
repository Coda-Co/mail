import { useEffect } from 'react';
import { WifiOff } from 'lucide-react';
import { AppProvider, isCalendarWindow, parseHash, useApp } from './state/app';
import { ToastProvider } from './components/ui';
import { Rail } from './components/Rail';
import { TopBar } from './components/TopBar';
import { SyncIndicator } from './components/SyncIndicator';
import { MailView } from './views/MailView';
import { CalendarView } from './views/CalendarView';
import { PeopleView } from './views/PeopleView';
import { WebAccountView } from './views/WebAccountView';
import { SettingsModal } from './views/SettingsModal';
import { ComposeWindow, MessageWindow, closeWindow } from './views/PopOutWindows';
import { EventWindow } from './views/EventForm';
import { runCommand, useCommand } from './lib/commands';
import { api, EVENTS, onEvent } from './api';
import { isBrowserReserved, isTypingTarget, replayMenuKey, resolveShortcut } from './lib/shortcuts';
import { isMac } from './lib/platform';

function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      // Swallow reload keys up front: if reply/reply all has no handler yet
      // (thread still loading), letting them through reloads the whole app.
      if (isBrowserReserved(e, isMac)) e.preventDefault();
      const id = resolveShortcut(e, isTypingTarget(e.target), isMac);
      if (id && runCommand(id)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Ctrl+1–9 (Cmd on macOS) pressed inside Outlook on the web, forwarded by its injected script. */
function useWebAccountShortcuts() {
  useEffect(
    () =>
      onEvent<{ digit: number }>(EVENTS.webShortcut, ({ digit }) => {
        const key = { key: String(digit), ctrlKey: !isMac, metaKey: isMac, shiftKey: false, altKey: false };
        const id = resolveShortcut(key, true, isMac);
        if (id) runCommand(id);
      }),
    [],
  );
}

/**
 * macOS menu items (and their Cmd shortcuts) chosen in the main window: replay the key where
 * focus is; an edit item nothing here took (Copy, Paste, Undo…) does the native action.
 */
function useMenuKeys() {
  useEffect(
    () =>
      onEvent<{ combo: string; edit: string | null }>(EVENTS.menuKey, ({ combo, edit }) => {
        const handled = replayMenuKey(combo, document.activeElement ?? document.body);
        if (!handled && edit) void api.nativeEdit(edit);
      }),
    [],
  );
}

function Shell() {
  const app = useApp();
  useGlobalShortcuts();
  useWebAccountShortcuts();
  useMenuKeys();
  useCommand('goCalendar', () => app.navigate({ view: 'calendar' }));
  useCommand('goPeople', () => app.navigate({ view: 'people' }));
  // Sent by the calendar window when something there opens mail, people or a web account.
  const { navigate } = app;
  useEffect(() => onEvent<{ hash: string }>(EVENTS.navigate, ({ hash }) => navigate(parseHash(hash))), [navigate]);
  // Outside the mail view, mail shortcuts switch to it first. In the mail
  // view these return false so MailView's own handlers run.
  useCommand('search', () => {
    if (app.route.view === 'mail') return false;
    app.navigate({ view: 'mail' });
    app.setSearchActive(true);
  });
  useCommand('newMessage', () => {
    if (app.route.view === 'mail') return false;
    app.navigate({ view: 'mail' });
    setTimeout(() => runCommand('newMessage'), 0);
  });

  const { route } = app;
  return (
    <div className="app">
      <Rail />
      <main className="app-main">
        <TopBar />
        {!app.sync.online && (
          <div className="banner" style={{ background: 'var(--panel-muted)', borderColor: 'var(--border)' }}>
            <WifiOff size={15} />
            Offline. Mail and calendar still work; changes and sends will go when you reconnect.
          </div>
        )}
        <div className="app-body">
          {route.view === 'mail' && <MailView />}
          {route.view === 'calendar' && <CalendarView />}
          {route.view === 'people' && <PeopleView />}
          {route.view === 'web' && route.param && <WebAccountView key={route.param} accountId={route.param} />}
        </div>
      </main>
      {app.settingsTab && <SettingsModal />}
    </div>
  );
}

/** The calendar in a window of its own (#/calendar-window): the calendar view under a slim top bar. */
function CalendarWindow() {
  const app = useApp();
  useGlobalShortcuts();
  useEffect(() => {
    document.title = 'Calendar';
  }, []);
  // Ctrl+1 and Ctrl+3 go to the main window; Ctrl+2 is already here.
  useCommand('goMail', () => void api.showMain('#/mail'));
  useCommand('goPeople', () => void api.showMain('#/people'));
  useCommand('goCalendar', () => {});
  return (
    <div className="app">
      <main className="app-main">
        <div className="app-body">
          <CalendarView trailing={<SyncIndicator />} />
        </div>
      </main>
      {app.settingsTab && <SettingsModal />}
    </div>
  );
}

type PopKind = 'compose' | 'message' | 'event';

function PopOut({ kind, id }: { kind: PopKind; id: string }) {
  useGlobalShortcuts();
  const app = useApp();
  return (
    <>
      {kind === 'compose' ? <ComposeWindow draftId={id} /> : kind === 'event' ? <EventWindow handoffKey={id} onDone={() => void closeWindow()} /> : <MessageWindow messageId={id} />}
      {/* The compose window's signature picker can open signature settings. */}
      {app.settingsTab && <SettingsModal />}
    </>
  );
}

export function App() {
  const hash = window.location.hash;
  const popout = hash.match(/^#\/(compose|message|event)\/(.+)$/);
  return (
    <ToastProvider>
      <AppProvider>{popout ? <PopOut kind={popout[1] as PopKind} id={decodeURIComponent(popout[2])} /> : isCalendarWindow ? <CalendarWindow /> : <Shell />}</AppProvider>
    </ToastProvider>
  );
}
