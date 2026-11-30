import { describe, expect, it } from 'vitest';
import type { MessageSummary } from '../api/types';
import { rowPeople } from './MessageList';

const m = (over: Partial<MessageSummary> = {}): MessageSummary => ({
  id: 'a:1',
  accountId: 'a',
  folderId: 'a:sent',
  conversationId: 'c',
  from: { name: 'Miles Rowland', email: 'miles@coda.example' },
  to: [
    { name: 'David Wagnon', email: 'david@example.com' },
    { name: '', email: 'angel@example.com' },
  ],
  subject: 'Hello',
  snippet: '',
  receivedAt: '2026-11-30T11:00:00Z',
  isRead: true,
  isFlagged: false,
  hasAttachments: false,
  isDraft: false,
  ...over,
});

describe('rowPeople', () => {
  it('names the sender for received mail', () => {
    expect(rowPeople(m(), false)).toBe('Miles Rowland');
  });
  it('names the recipients for sent mail', () => {
    expect(rowPeople(m(), true)).toBe('David Wagnon, angel@example.com');
  });
  it('falls back to the sender when sent mail has no To (bcc only)', () => {
    expect(rowPeople(m({ to: [] }), true)).toBe('Miles Rowland');
  });
  it('says so when a draft has no recipients', () => {
    expect(rowPeople(m({ isDraft: true, to: [] }), false)).toBe('No recipients');
  });
});
