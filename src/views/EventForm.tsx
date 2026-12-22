import { useEffect, useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { api } from '../api';
import type { Address, CalendarEvent, EventInput, ShowAs } from '../api/types';
import { useApp } from '../state/app';
import { Modal } from '../components/ui';
import { AddressField } from '../components/AddressField';
import { RichEditor } from '../components/RichEditor';
import { DateButton, TimeField, dayTimes, type TimeOption } from '../components/DateTimePicker';
import { addDays, sameDay, startOfDay } from '../lib/dates';
import { now } from '../lib/clock';
import { SHOW_AS, shownAs } from '../lib/showAs';
import { durationLabel, snapDate, STEP_MIN } from '../lib/timeEntry';

const MIN = 60000;
const DEFAULT_MIN = 30;

/** The next half hour. */
function defaultStart(): Date {
  const n = now();
  const d = new Date(n);
  d.setMinutes(n.getMinutes() < 30 ? 30 : 60, 0, 0);
  return d;
}

/** What the form holds, handed to a pop-out window. Dates are ISO strings. */
export interface EventFormState {
  accountId: string;
  subject: string;
  allDay: boolean;
  from: string;
  to: string;
  location: string;
  attendees: Address[];
  optional: Address[];
  showOptional: boolean;
  online: boolean;
  reminder: number;
  showAs: ShowAs;
  body: string;
}

/** What a pop-out window opens on: the event being edited (if any) and the form as it was. */
export interface EventHandoff {
  event?: CalendarEvent;
  state: EventFormState;
}

const HANDOFF = 'event-popout:';
const taken = new Map<string, EventHandoff | null>();

/** Read the form a pop-out window was opened with (once: it's removed from storage). */
export function takeEventHandoff(key: string): EventHandoff | null {
  if (!taken.has(key)) {
    let h: EventHandoff | null = null;
    try {
      const raw = localStorage.getItem(HANDOFF + key);
      localStorage.removeItem(HANDOFF + key);
      h = raw ? (JSON.parse(raw) as EventHandoff) : null;
    } catch {
      /* storage unavailable */
    }
    taken.set(key, h);
  }
  return taken.get(key) ?? null;
}

async function popOutEvent(h: EventHandoff): Promise<void> {
  const key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  localStorage.setItem(HANDOFF + key, JSON.stringify(h));
  await api.popOut('event', key);
}

const isOrganizer = (a: CalendarEvent['attendees'][number]) => a.response === 'organizer';
const emailKey = (list: Address[]) => list.map((a) => a.email.trim().toLowerCase()).sort().join('\n');

/** Required attendees for the form: everyone who isn't optional (rooms included) and isn't the organiser. */
const requiredOf = (e?: CalendarEvent) => e?.attendees.filter((a) => !isOrganizer(a) && a.type !== 'optional').map((a) => a.address) ?? [];
const optionalOf = (e?: CalendarEvent) => e?.attendees.filter((a) => !isOrganizer(a) && a.type === 'optional').map((a) => a.address) ?? [];

const minutesInto = (d: Date, day: Date) => Math.round((d.getTime() - startOfDay(day).getTime()) / MIN);
const atMinutes = (day: Date, m: number) => new Date(startOfDay(day).getTime() + m * MIN);

export function EventForm({
  event,
  start,
  allDay: allDayAt,
  initial,
  layout = 'modal',
  onClose,
  onSaved,
}: {
  event?: CalendarEvent;
  start?: Date;
  /** A new all-day event on start's day. */
  allDay?: boolean;
  /** The form as it was in the window it was popped out of. */
  initial?: EventFormState;
  /** A dialog over the calendar, or the whole of a pop-out window. */
  layout?: 'modal' | 'window';
  onClose: () => void;
  onSaved: (e: CalendarEvent) => void;
}) {
  const { graphAccounts } = useApp();
  const s0 = event ? new Date(event.start) : snapDate(start ?? defaultStart());
  const e0 = event ? new Date(event.end) : allDayAt ? addDays(startOfDay(s0), 1) : new Date(s0.getTime() + DEFAULT_MIN * MIN);
  const allDay0 = event?.isAllDay ?? !!allDayAt;
  const [accountId, setAccountId] = useState(initial?.accountId ?? event?.accountId ?? graphAccounts[0]?.id ?? '');
  const [subject, setSubject] = useState(initial?.subject ?? event?.subject ?? '');
  const [allDay, setAllDay] = useState(initial?.allDay ?? allDay0);
  // Timed: start and end instants. All day: the first and last day (inclusive), at midnight.
  const [from, setFrom] = useState(initial ? new Date(initial.from) : allDay0 ? startOfDay(s0) : s0);
  const [to, setTo] = useState(initial ? new Date(initial.to) : allDay0 ? addDays(startOfDay(e0), -1) : e0);
  const [location, setLocation] = useState(initial?.location ?? event?.location ?? '');
  const [attendees, setAttendees] = useState<Address[]>(initial?.attendees ?? requiredOf(event));
  const [optional, setOptional] = useState<Address[]>(initial?.optional ?? optionalOf(event));
  const [showOptional, setShowOptional] = useState(initial?.showOptional ?? optionalOf(event).length > 0);
  // New invitations are Teams meetings unless unticked; existing events keep their setting.
  const [online, setOnline] = useState(initial?.online ?? event?.isOnlineMeeting ?? true);
  const [reminder, setReminder] = useState(initial?.reminder ?? event?.reminderMinutes ?? 15);
  const [showAs, setShowAs] = useState<ShowAs>(initial?.showAs ?? (event ? shownAs(event) : 'busy'));
  const [body, setBody] = useState(initial?.body ?? event?.bodyHtml ?? '');
  // When only the attendee list changed: tell just the people added or removed, as Outlook offers.
  const [sendUpdates, setSendUpdates] = useState<'changed' | 'all'>('changed');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A new Teams meeting with no one invited is usually a slip: the first Save asks, the second saves.
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const invitees = attendees.length + optional.length;
  const noInvitees = !event && online && invitees === 0;
  const changeAttendees = (list: Address[]) => {
    setAttendees(list);
    setConfirmEmpty(false);
  };
  const changeOptional = (list: Address[]) => {
    setOptional(list);
    setConfirmEmpty(false);
  };

  useEffect(() => {
    if (layout === 'window') document.title = subject.trim() || (event ? 'Edit event' : 'New event');
  }, [layout, subject, event]);

  const toggleAllDay = (v: boolean) => {
    setAllDay(v);
    if (v) {
      setFrom(startOfDay(from));
      // An event ending at midnight ends the day before.
      setTo(startOfDay(to.getTime() === startOfDay(to).getTime() && to > from ? addDays(to, -1) : to));
    } else {
      // Back to a timed event: 09:00 for half an hour on the first day.
      const s = atMinutes(from, 9 * 60);
      setFrom(s);
      setTo(new Date(s.getTime() + DEFAULT_MIN * MIN));
    }
  };

  // Moving the start keeps the length; so does a new start date.
  const moveStart = (s: Date) => {
    if (allDay) {
      const days = Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86400000);
      setFrom(startOfDay(s));
      setTo(addDays(startOfDay(s), Math.max(0, days)));
      return;
    }
    const len = Math.max(STEP_MIN * MIN, to.getTime() - from.getTime());
    setFrom(s);
    setTo(new Date(s.getTime() + len));
  };

  // End times: each quarter hour after the start, up to a day later, with how long that makes it.
  const startMin = minutesInto(from, from);
  const endOptions: TimeOption[] = Array.from({ length: 1440 / STEP_MIN }, (_, i) => {
    const len = (i + 1) * STEP_MIN;
    return { minutes: startMin + len, sub: durationLabel(len) };
  });
  const lengthMin = Math.round((to.getTime() - from.getTime()) / MIN);
  const multiDay = !sameDay(from, new Date(to.getTime() - 1));
  const startAt = allDay ? startOfDay(from) : from;
  const endAt = allDay ? addDays(startOfDay(to), 1) : to;

  // What an edit changes: the attendee list, and anything attendees see.
  const attendeesChanged = !!event && (emailKey(attendees) !== emailKey(requiredOf(event)) || emailKey(optional) !== emailKey(optionalOf(event)));
  const detailsChanged =
    !!event &&
    (subject.trim() !== event.subject ||
      startAt.getTime() !== new Date(event.start).getTime() ||
      endAt.getTime() !== new Date(event.end).getTime() ||
      allDay !== event.isAllDay ||
      location !== event.location ||
      body !== event.bodyHtml ||
      online !== event.isOnlineMeeting);
  // Outlook asks who to tell only when the attendee list is all that changed.
  const askWhoToTell = attendeesChanged && !detailsChanged;
  const hadInvitees = !!event && requiredOf(event).length + optionalOf(event).length > 0;

  const formState = (): EventFormState => ({
    accountId,
    subject,
    allDay,
    from: from.toISOString(),
    to: to.toISOString(),
    location,
    attendees,
    optional,
    showOptional,
    online,
    reminder,
    showAs,
    body,
  });

  const popOut = async () => {
    try {
      await popOutEvent({ event, state: formState() });
      onClose();
    } catch (e) {
      setError(`Couldn’t open a new window: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const save = async () => {
    setError(null);
    if (endAt <= startAt) return setError('The end must be after the start.');
    if (noInvitees && !confirmEmpty) return setConfirmEmpty(true);
    const input: EventInput = {
      accountId,
      subject: subject.trim(),
      start: startAt.toISOString(),
      end: endAt.toISOString(),
      isAllDay: allDay,
      location,
      bodyHtml: body,
      attendees,
      optionalAttendees: optional,
      isOnlineMeeting: online,
      reminderMinutes: reminder,
      // Not known yet and not touched: leave the server's setting alone.
      showAs: event && !event.showAs && showAs === shownAs(event) ? undefined : showAs,
      sendUpdates: askWhoToTell ? sendUpdates : 'all',
    };
    setBusy(true);
    try {
      onSaved(event ? await api.updateEvent(event.id, input) : await api.createEvent(input));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const title = event ? 'Edit event' : 'New event';
  const footer = (
    <>
      {askWhoToTell ? (
        <label className="hint send-updates" style={{ marginRight: 'auto' }}>
          Send updates to
          <select className="select" value={sendUpdates} onChange={(e) => setSendUpdates(e.target.value as 'changed' | 'all')}>
            <option value="changed">Only people added or removed</option>
            <option value="all">All attendees</option>
          </select>
        </label>
      ) : (
        <span className="hint" style={{ marginRight: 'auto' }}>
          {event ? ((detailsChanged || attendeesChanged) && (invitees > 0 || hadInvitees) ? 'Attendees get an update.' : '') : invitees > 0 ? 'Invitations are sent when you save.' : ''}
        </span>
      )}
      <button type="button" className="btn" onClick={onClose}>
        Cancel
      </button>
      <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !accountId}>
        {invitees > 0 && !event ? 'Send' : noInvitees && confirmEmpty ? 'Save without attendees' : 'Save'}
      </button>
    </>
  );

  const fields = (
      <div className="modal-body">
        {noInvitees && confirmEmpty && (
          <div className="form-warning" role="alert">
            No one is invited to this meeting. Add attendees above, or save it to your calendar only.
          </div>
        )}
        <div className="form-row">
          <label htmlFor="ev-title">Title</label>
          <input id="ev-title" className="input" autoFocus value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Add a title" />
        </div>
        <div className="form-row">
          <span className="form-label">When</span>
          <div className="when-row">
            <DateButton label={allDay ? 'First day' : 'Date'} value={from} onChange={moveStart} />
            {allDay ? (
              <>
                <span className="when-sep">to</span>
                <DateButton label="Last day" value={to} onChange={(d) => setTo(startOfDay(d))} />
              </>
            ) : (
              <>
                <TimeField label="Start time" value={startMin} options={dayTimes()} onChange={(m) => moveStart(atMinutes(from, m))} />
                <span className="when-sep">–</span>
                <TimeField
                  label="End time"
                  value={minutesInto(to, from)}
                  options={lengthMin > 0 && lengthMin <= 1440 && lengthMin % STEP_MIN === 0 ? endOptions : [{ minutes: minutesInto(to, from) }, ...endOptions]}
                  onChange={(m) => setTo(atMinutes(from, m))}
                />
                {multiDay && <DateButton label="End date" value={to} onChange={(d) => setTo(d)} />}
                {lengthMin > 0 && <span className="when-length">{durationLabel(lengthMin)}</span>}
              </>
            )}
          </div>
        </div>
        <div className="form-inline">
          <label className="check">
            <input type="checkbox" checked={allDay} onChange={(e) => toggleAllDay(e.target.checked)} /> All day
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={online}
              onChange={(e) => {
                setOnline(e.target.checked);
                setConfirmEmpty(false);
              }}
            /> Teams meeting
          </label>
          <label className="check">
            Reminder
            <select className="select" value={reminder} onChange={(e) => setReminder(Number(e.target.value))}>
              {[0, 5, 10, 15, 30, 60, 1440].map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? 'At start' : m === 1440 ? '1 day before' : `${m} min before`}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            Show as
            <select className="select" value={showAs} onChange={(e) => setShowAs(e.target.value as ShowAs)}>
              {Object.entries(SHOW_AS).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="form-row">
          <div className="form-label-row">
            <span className="form-label">{showOptional ? 'Required' : 'Attendees'}</span>
            {!showOptional && (
              <button type="button" className="link-button" onClick={() => setShowOptional(true)}>
                Add optional
              </button>
            )}
          </div>
          <div className="input" style={{ display: 'flex' }}>
            <AddressField label={showOptional ? 'Required attendees' : 'Attendees'} value={attendees} onChange={changeAttendees} />
          </div>
        </div>
        {showOptional && (
          <div className="form-row">
            <span className="form-label">Optional</span>
            <div className="input" style={{ display: 'flex' }}>
              <AddressField label="Optional attendees" value={optional} onChange={changeOptional} autoFocus={!initial && optional.length === 0} />
            </div>
          </div>
        )}
        <div className="form-row">
          <label htmlFor="ev-location">Location</label>
          <input id="ev-location" className="input" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Room or address" />
        </div>
        <div className="form-row">
          <span className="form-label">Description</span>
          <div className="input" style={{ minHeight: 80, padding: 0 }}>
            <RichEditor label="Description" className="draft-editor" html={body} onChange={setBody} placeholder="Add a description" />
          </div>
        </div>
        {error && <span className="error-text">{error}</span>}
      </div>
  );

  const calendarPicker = (
    <select
      className="header-select"
      aria-label="Calendar"
      title={event ? 'Calendar (cannot be changed after saving)' : 'Calendar'}
      value={accountId}
      onChange={(e) => setAccountId(e.target.value)}
      disabled={!!event || graphAccounts.length < 2}
    >
      {graphAccounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.displayName}
        </option>
      ))}
    </select>
  );

  if (layout === 'window') {
    return (
      <div className="popout event-popout">
        <div className="modal-header">
          <h2>{title}</h2>
          {calendarPicker}
        </div>
        {fields}
        <div className="modal-footer">{footer}</div>
      </div>
    );
  }
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={footer}
      actions={
        <>
          {calendarPicker}
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Open in new window" title="Open in new window" onClick={popOut}>
            <ExternalLink size={15} />
          </button>
        </>
      }
    >
      {fields}
    </Modal>
  );
}

/** An event form in its own window (#/event/<key>). Closes when saved or cancelled. */
export function EventWindow({ handoffKey, onDone }: { handoffKey: string; onDone: () => void }): ReactNode {
  const h = takeEventHandoff(handoffKey);
  if (!h) return <div className="empty-state"><span className="body">This event form was already closed.</span></div>;
  return <EventForm event={h.event} initial={h.state} layout="window" onClose={onDone} onSaved={onDone} />;
}
