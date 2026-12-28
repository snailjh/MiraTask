import { CalendarClock, Circle, CirclePlay, Flag, Hammer, type LucideIcon, Send, UserRoundX } from 'lucide-react';
import type { Mark } from '../../shared/overview.ts';

export * from '../../shared/overview.ts';

/** How the groups of cards, and the places that are not boards, look on the page. */
export const MARKS: Record<Mark, LucideIcon> = { nobody: UserRoundX, start: CirclePlay, due: CalendarClock, high: Flag, doing: Hammer, other: Circle, given: Send };
