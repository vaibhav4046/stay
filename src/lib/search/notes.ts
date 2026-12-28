/** Everything of theirs that a search can look in, read from this device. */
import { loadParked } from '@/lib/coach/parkingLot';
import { loadToday } from '@/lib/coach/todayList';
import { loadUserMemory } from '@/lib/coach/userMemory';
import { loadLearnings } from '@/lib/coach/learnings';
import { detectCrisisSignal } from '@/lib/safety/crisis';
import type { CoachSessionRecord } from '@/types/domain';

export interface Note {
  from: 'Parked thought' | 'On your list' | 'Done' | 'Session' | 'Stay remembers';
  text: string;
  at?: string;
}

export function collectNotes(sessions: CoachSessionRecord[]): Note[] {
  const notes: Note[] = [
    ...loadParked().map((i): Note => ({ from: 'Parked thought', text: i.text, at: i.at })),
    ...loadToday().map((i): Note => ({ from: i.done ? 'Done' : 'On your list', text: i.firstStep ? `${i.text}. First step: ${i.firstStep}` : i.text, at: i.createdAt })),
    ...sessions.filter((s) => !s.crisisTriggered).map((s): Note => ({ from: 'Session', text: `${s.taskText}. First step: ${s.firstStep}`, at: s.createdAt })),
    ...loadUserMemory().facts.map((text): Note => ({ from: 'Stay remembers', text })),
    ...loadLearnings().items.map((i): Note => ({ from: 'Stay remembers', text: i.text, at: i.lastConfirmed })),
  ];
  // something written in a bad moment is not handed back by a search
  return notes.filter((n) => n.text.trim() && !detectCrisisSignal(n.text).triggered);
}
