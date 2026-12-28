export type DirectMessage = { id: string; senderId: number; text: string; at: number; page?: string };
/** Only application pages can be opened automatically by a shared message. */
export function sharedPagePath(value: string): string | null {
  try {
    if (value.startsWith('//')) return null;
    const url = new URL(value, 'https://mira.invalid');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if (!/^\/(?:b\/\d+(?:\/(?:(?:\d+-)?\d+|guide|process|given|report)(?:\/(?:versions|assignees|ask))?)?|templates(?:\/\d+)?)?$/.test(url.pathname)) return null;
    return url.pathname + url.search + url.hash;
  } catch { return null; }
}
export type DirectChat = {
  id: string;
  from: number;
  to: number;
  state: 'pending' | 'active';
  messages: DirectMessage[];
  updatedAt: number;
};

/** Read progress belongs to the requesting participant, and expires with the conversation. */
export type DirectChatView = DirectChat & { readCount: number; requestSeen: boolean };
