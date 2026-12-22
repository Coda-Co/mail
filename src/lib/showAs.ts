// Outlook's "Show as": how an event's time looks to other people.

import type { CalendarEvent, ShowAs } from '../api/types';
import { isPending } from './webCalendar';

/** In Outlook's order. */
export const SHOW_AS: Record<ShowAs, string> = {
  free: 'Free',
  tentative: 'Tentative',
  busy: 'Busy',
  oof: 'Out of office',
  workingElsewhere: 'Working elsewhere',
};

/** The event's setting, or the usual one for its response while the server hasn't said. */
export function shownAs(e: CalendarEvent): ShowAs {
  return e.showAs ?? (isPending(e) ? 'tentative' : 'busy');
}

/**
 * The tag on a calendar entry. Busy is the norm, and tentative entries are drawn dashed.
 * `short` is for month cells, where a long tag would push the title out.
 */
export function showAsTag(e: CalendarEvent, short = false): string | null {
  const s = shownAs(e);
  if (short) return s === 'free' ? 'Free' : s === 'oof' ? 'Out' : null;
  return s === 'busy' || s === 'tentative' ? null : SHOW_AS[s];
}
