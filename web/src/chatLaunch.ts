import { createContext, useContext } from 'react';
import type { User } from '../../shared/types.ts';

export const ChatContext = createContext<{
  meId: number;
  choose: (user: User) => void;
  start: (user: User) => void;
  toggle: () => void;
  open: boolean;
  hasChats: boolean;
  unread: number;
  notification: number;
} | null>(null);
export const useChat = () => useContext(ChatContext);
