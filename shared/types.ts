import type { Step } from './process.ts';
import type { RichNode } from './richText.ts';
import type { Language } from './locales.ts';
import type { ReportItem } from './workReport.ts';
import type { Repeat } from './repeat.ts';

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const LABEL_COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'gray'] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

/** The first color no other column of the board has yet. Gray and green are for the first and the finished one. */
export const freeColor = (used: string[]): LabelColor =>
  (['blue', 'purple', 'orange', 'teal', 'yellow', 'red', 'green', 'gray'] as const).find((c) => !used.includes(c)) ?? 'blue';

/**
 * What someone may do on the whole: 슈퍼관리자 everything, on every team board too; 서브관리자 bring people in and
 * look after them, and make boards, but not change the settings of the system; 일반멤버 work on their own board and
 * what the team gives them. Who brought someone in looks after them: see User.invitedBy.
 */
export const ROLES = ['member', 'admin', 'super'] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_NAMES: Record<Role, string> = { super: '슈퍼관리자', admin: '서브관리자', member: '일반멤버' };
/** 서브관리자 or 슈퍼관리자. */
export const isAdmin = (u: { role: Role }) => u.role === 'admin' || u.role === 'super';
export const isSuper = (u: { role: Role }) => u.role === 'super';
/** Why an 일반멤버 makes no boards: they have their own, and work on those the team gives them. */
export const NO_BOARDS = '보드는 서브관리자와 슈퍼관리자만 만들 수 있습니다. 일반멤버는 내 작업 보드를 씁니다.';
export const NO_PROCESSES = '프로세스는 서브관리자와 슈퍼관리자만 만들 수 있습니다.';

export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  /** Names the person's picture, under /api/images. */
  image: string | null;
  /** An account that an AI works with, such as Mira. It shows Mira's face. */
  isAgent: boolean;
  /** Logging in also takes a code from an authenticator app. */
  hasOtp: boolean;
  /** Who brought them in, and so looks after them: the 서브관리자 or 슈퍼관리자 above them in the family tree. Null for the first. */
  invitedBy: number | null;
  /** Brought into one board only, from outside the team: they see none of the public boards. */
  isGuest: boolean;
}

export const BOARD_KINDS = ['tasks', 'docs'] as const;
/** `docs`: documents, as a wiki, whose cards are pages in a tree, and not work that is to be done. */
export type BoardKind = (typeof BOARD_KINDS)[number];

export interface Board {
  id: number;
  name: string;
  createdBy: number;
  /** Everyone on the team works on it, and not only its members. Guests from outside do not. */
  isPublic: boolean;
  kind?: BoardKind;
  /**
   * When its owners closed it, its work over: then nobody changes anything on it, and its cards are not in 내 작업, the
   * calendar or the summaries any more. It is still read, searched and asked about. Null while it is in use.
   */
  closedAt?: string | null;
  /** The manual of Mira Task, which the server writes again with each version that changes it: everyone reads it, nobody changes it. */
  isManual?: boolean;
}

/** Subadministrators manage sharing only on private boards they created. */
export const canManageBoardSharing = (board: Pick<Board, 'createdBy' | 'isPublic'>, me: Pick<User, 'id' | 'role'>) =>
  me.role !== 'admin' || board.isPublic || board.createdBy === me.id;

/** A page of the manual that an answer of Mira's is from. */
export interface HelpSource {
  title: string;
  /** Where it opens; none for who does not see the manual board, as a guest. */
  path: string | null;
}

/** A place on the screen that 도움말 makes blink: one of the screen's world (uiWorld.ts). */
export type HelpPlace = import('./uiWorld.ts').UiPlaceKey;

/** What 도움말 found for a question, before the answer: the pages, and whether the one who asks may do what it is about. */
/** A word the oracle learned from Mira (server/oracle.ts): what people ask by, the manual's page it is of, in how many questions it was heard, and how sure Mira was, the least of them. */
export interface OracleWord {
  id: number;
  word: string;
  slug: string;
  title: string | null;
  heard: number;
  sure: number;
  learnedAt: string;
}

export interface HelpFound {
  /** What the question was read to be about, where it was asked beside a board: how Mira Task is used, or the work on the board. */
  about?: 'use' | 'work';
  sources: HelpSource[];
  /** No page is about the question. */
  notFound?: boolean;
  /** What the question asks of that Mira Task does not do, as the manual's page of what is not says: so answered, by the server. */
  absent?: string;
  /** Where on the screen to do what was asked, as the AI picked it of the screen's world or the page's first step says, where the one who asks may. */
  place?: HelpPlace;
  /** What the AI read the question to want, where the page found is not named in it: a reading, not the manual. */
  understood?: string;
  /** Only these roles do what it is about, and the one who asks has none of them. */
  onlyFor?: Role[];
}

/** A board in the list of boards. */
export interface BoardItem extends Board {
  cards: number;
  openCards: number;
  /** Whether it was made from a process template. Its cards are the steps. */
  isProcess: boolean;
  /** Whether it is the user's own board, which everyone has from the start. It also shows what they do on other boards, nobody else has it in their list, and it cannot be deleted. */
  isPersonal: boolean;
  /** Who is on it by name, its owners among them; on a public board the rest of the team works on it too. None on one's own board. */
  people: BoardMembers['people'];
  /** The groups in it, and whether their people work on it or only look at it. */
  groups: { groupId: number; role: GroupRole }[];
  /** When the user put it among their favorites, which their list shows first; null when it is not one. */
  starredAt: string | null;
}

export interface Column {
  id: number;
  name: string;
  isDone: boolean;
  /** Tells the status apart everywhere. No two columns of a board share one, up to eight. */
  color: LabelColor;
}

export interface Label {
  id: number;
  name: string;
  color: LabelColor;
}

export interface Card {
  id: number;
  number: number;
  /** The card this one is a subtask of. A subtask has no subtasks itself. */
  parentId: number | null;
  /** The status. Only cards that are not subtasks are shown in the column. */
  columnId: number;
  title: string;
  priority: Priority;
  /** The day the work is to be finished, YYYY-MM-DD. People see it as 종료일. */
  dueDate: string | null;
  /** The day on which the work began or will begin, also YYYY-MM-DD. Moving the card fills it in, and anyone can correct it. */
  startDate: string | null;
  /** The day on which it was moved to a column for what is done. */
  doneDate: string | null;
  /** When the card was first given a due date. Moving the date does not change it. */
  dueFrom: string | null;
  /** Who wrote the card. Never changes. */
  createdBy: number;
  /** Who does the work. */
  assigneeId: number | null;
  labelIds: number[];
  /** Those of them that the AI has given it. */
  aiLabelIds: number[];
  checkDone: number;
  checkTotal: number;
  commentCount: number;
  fileCount: number;
  /** When it was last written on, moved or commented. */
  updatedAt: string;
  /** Where the card belongs in a business process. null for a card of its own. */
  process: CardStep | null;
  /** The cards that have to be done before this one can start, */
  after: number[];
  /** but of these, not those that it begins together with: only what they wait for. */
  together?: number[];
  /** Only on someone's own board: where a card is from that belongs to another one. */
  from?: Origin;
  /** On a board of documents: the page it is under, null at the top, and its place among the pages there. */
  pageParentId?: number | null;
  pagePosition?: number;
}

/** A page or card whose text links to another. */
export interface Backlink {
  id: number;
  boardId: number;
  number: number;
  title: string;
  boardName: string;
  /** On a board of documents. */
  isPage: boolean;
}

export interface CardStep {
  runId: number;
  /** What this carrying out of the process is called. */
  name: string;
  /** Counted from 1. */
  step: number;
  total: number;
  isCritical: boolean;
  /** By how many working days it can be late without delaying the whole. */
  slack: number;
  /** When it was to begin and end as the process got under way. Later changes do not move this. */
  planned: { from: string | null; to: string | null };
}

/** The template of a business process. Each time it is carried out, a board is made from it, or a card in a board there is. */
export interface Process {
  id: number;
  name: string;
  /** Who made it, and so changes it. Anyone may carry it out. */
  createdBy: number;
  /** Whether it can be carried out more than once. */
  isRepeated: boolean;
  /** How often it is carried out by itself, for who made it. Only when it is repeated. */
  repeat: Repeat | null;
  /** When that is next. */
  nextRun: string | null;
  /** The board it goes into, as a card with a subtask for each step. Null: it makes a board of its own. */
  boardId: number | null;
  steps: Step[];
  /** Newest first. */
  runs: ProcessRun[];
}

/** One time that a process was carried out, on a board of its own. */
export interface ProcessRun {
  id: number;
  boardId: number;
  /** When it went into a board there is: the number of its card there. */
  cardNumber: number | null;
  name: string;
  startDate: string;
  startedBy: number;
  /** How many of its cards there are, and how many of them are done. */
  cards: number;
  done: number;
}

/** Cards are sorted by their position within each column, and subtasks within their card. */
export interface BoardDetail {
  board: Board;
  columns: Column[];
  labels: Label[];
  cards: Card[];
  /** Only on someone's own board: what they have written and others do. It is not shown in the columns. */
  given?: Given[];
  /** Whether the user runs the board: renames it, changes its columns and guide, puts people in, deletes it. Their own board they do. */
  isOwner: boolean;
  /** Whether the user works on the board: false for who only looks at it, as 보기 전용, and so makes and changes nothing on it. */
  canWork: boolean;
  members: BoardMembers;
  /** On a board of documents: the pages the user put among their favorites, in the order they were put there. */
  starred?: number[];
}

/**
 * A group of people on the team, which the owners of a board put in it at once: all who are in it work on the board,
 * and who joins the group later does too. It says nothing else about anyone. 서브관리자 and 슈퍼관리자 make them.
 */
export interface Group {
  id: number;
  name: string;
  createdBy: number | null;
  memberIds: number[];
  /** The boards it is in, of those the user sees. */
  boardIds: number[];
  /** Whether the user may rename it, change who is in it and delete it: who made it, and the 슈퍼관리자. */
  mayEdit: boolean;
}

/**
 * How someone is in a board: its owner, who runs it; a member, who works on it; or 보기 전용, who sees it and comments,
 * and is given nothing there.
 */
export type BoardRole = 'owner' | 'member' | 'viewer';
/** How a group is in a board: running it, working on it, or only looking at it. */
export type GroupRole = BoardRole;

/** Who works on a board, or looks at it: people put in by name, and groups, all of whose people are. */
export interface BoardMembers {
  people: { userId: number; role: BoardRole }[];
  /** The groups put in it. Their people are members or 보기 전용, as the group is; an owner is one by name. */
  groups: { groupId: number; name: string; role: GroupRole; memberIds: number[] }[];
  /** Everyone who works on it, by name or, on a public board, by being on the team; and so may be given its cards. Null on one's own board, whose cards may be given to anyone. */
  userIds: number[] | null;
}

/** A card that its author has left to someone else, or that still needs someone. */
export interface Given extends Card {
  from: Origin;
  /** Of its own board, as `columnId` is one of them. */
  columns: Column[];
}

export interface Comment {
  id: number;
  userId: number;
  body: string;
  createdAt: string;
}

export const MAX_FILE_MB = 100;

/** Pictures a browser can show. Other files are only listed. */
export const isPicture = (type: string) => /^image\/(png|jpeg|gif|webp|avif|svg\+xml)$/.test(type);

/** A file attached to a card. Its address is /api/files/<id>. */
export interface FileInfo {
  id: string;
  name: string;
  type: string;
  size: number;
  userId: number;
  createdAt: string;
}

export interface CardDetail {
  id: number;
  /** null when empty. */
  description: RichNode | null;
  createdAt: string;
  comments: Comment[];
  files: FileInfo[];
  /** Original files retained after retiring document boards. */
  archivedDocuments?: Version[];
}

/** A body that a card had, or has now. */
export interface Version {
  id: number;
  /** null for what was there before versions were kept. */
  userId: number | null;
  /** The others who wrote it at the same time, on a page of a board of documents. */
  writers: number[];
  savedAt: string;
}

/** A card being given to someone, or taken away again. */
export interface Assignment {
  id: number;
  userId: number | null;
  /** Who did it and when. Both null for what was there before this was kept. */
  actorId: number | null;
  at: string | null;
}

/** A card shown outside its board. */
export interface CardHit {
  id: number;
  number: number;
  title: string;
  boardId: number;
  boardName: string;
  columnName: string;
  columnColor: LabelColor;
  /** Set for a subtask. */
  parentTitle: string | null;
  isDone: boolean;
  priority: Priority;
  dueDate: string | null;
  createdBy: number;
  assigneeId: number | null;
  process: CardStep | null;
  /** The earlier steps of its process that are not done yet. */
  waitsFor: { number: number; title: string }[];
}

/** What a column means for the work in it. */
export type Stage = 'todo' | 'doing' | 'done';

/** Where a card is from that is shown on the own board of who does it. */
export interface Origin {
  boardId: number;
  boardName: string;
  isProcess: boolean;
  /** Set for a subtask whose card is not shown. */
  parentTitle: string | null;
  /** The ones it has, as every board has labels of its own. */
  labels: Label[];
  /** The earlier steps of its process that are not done yet. */
  waitsFor: { number: number; title: string }[];
}

export interface SearchHit extends CardHit {
  /** Where the words were found, unless the title has them all. */
  excerpt: { from: 'body' | 'comment' | 'file'; text: string } | null;
}

/** Cards found by meaning, or why there are none to be had: the AI server does not answer, or has no embedding model. */
export type SimilarHits = SearchHit[] | { unavailable: 'offline' | 'model' };

/** What people should know when they write cards on a board. */
export interface Guide {
  /** Written by the team. */
  text: RichNode | null;
  /** The same without formatting. */
  plain: string;
  updatedBy: number | null;
  updatedAt: string | null;
  /** Written by the AI from all cards, as Markdown. */
  ai: { text: string; cards: number; at: string } | null;
  isRunning: boolean;
}

export type BatchSchedule = 'off' | 'daily' | 'weekly';

/** One time that the AI went through a board to write its part of the guide. */
/** What the AI last wrote of a board for someone. */
export interface StoredSummary {
  text: string | null;
  /** Of the facts that it was written from, to tell whether they have changed since. */
  factsHash: string | null;
  writtenAt: string | null;
  /** Why the batch could not write it anew the last time. */
  error: string | null;
  /** Every how many hours the batch writes it anew; 0 when it does not, and -1 when the page writes it anew as it is opened. */
  every: number;
}

/** The last time that the summaries were written anew for everyone. */
export interface SummaryRun {
  startedAt: string;
  finishedAt: string;
  written: number;
  /** Where nothing had changed. */
  same: number;
  failed: number;
  error: string | null;
  isRunning: boolean;
}

/** How far a batch has got: of how many, how many are done. */
export interface Progress {
  done: number;
  total: number;
}

/** Giving the labels anew, which the admin has asked for. */
export interface LabelRedo extends Progress {
  /** Why it waits, while the AI cannot be reached. */
  error: string | null;
}

export interface BatchRun {
  id: number;
  boardId: number | null;
  boardName: string;
  /** Who started it; null when it was time for it. */
  userId: number | null;
  status: 'waiting' | 'running' | 'done' | 'failed';
  cards: number | null;
  model: string | null;
  result: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  /** Set when it was about the own board of someone else, who alone may read the result. */
  isPrivate?: boolean;
}

/** The gist of what is written in a card, for the AI. */
export interface CardNote {
  id: number;
  body: string;
  /** The last few, oldest first. */
  comments: { userId: number; text: string }[];
}

/** What the one who does a card says of it in the weekly report of a week. */
export interface ReportNote {
  cardId: number;
  /** The Monday the week starts on, YYYY-MM-DD. */
  week: string;
  body: string;
  userId: number | null;
  updatedAt: string;
}

/** What a team's 주간업무 is made of, the same for all who work on the board. */
export interface WorkReportSettings {
  /** Other boards whose cards go in, after those of the board. `onlyOurs`: only what the people of the board do there. */
  sources: { boardId: number; onlyOurs: boolean }[];
  /** How many weeks each of the two periods spans. */
  weeks: [number, number];
  /** The 과제 in the order that was chosen, by their keys. Others come after. */
  order: string[];
  /** 완료일정 written by hand, by the key of a line and the Monday its period starts on. */
  dates: Record<string, string>;
}

/** What cards say in the 주간업무, by card: from their bodies, or else as the AI wrote it. */
export interface ReportItems {
  items: Record<number, ReportItem[]>;
  drafts: Record<number, ReportItem[]>;
  /** The drafts asked for that the AI is writing, or is yet to, in the order it writes them. */
  writing: number[];
  /** Of them, the one it is writing now. */
  now: number | null;
}

/** Tells someone that they were mentioned in a comment or a body, or given a card. */
export interface Notice {
  id: number;
  /** `reply`: someone commented on a card where the user had asked them for something. `ready`: everything before the card in its process is done. */
  kind: 'comment' | 'body' | 'assigned' | 'reply' | 'ready';
  actorId: number;
  cardId: number;
  cardNumber: number;
  cardTitle: string;
  boardId: number;
  boardName: string;
  /** What was written, as it reads now. */
  text: string;
  /** Seen: the card was opened, or the notice was confirmed. */
  isRead: boolean;
  /** Confirmed, or answered with a comment on the card. Until then it is something to do. */
  isDone: boolean;
  createdAt: string;
}

/**
 * The parts of the AI that the 슈퍼관리자 turns on or off one by one, under the switch for the whole AI. All are on
 * until turned off.
 */
export const AI_FEATURES = ['summaries', 'chat', 'memory', 'writing', 'process', 'labels', 'guides', 'agents', 'reportDrafts', 'translation', 'search'] as const;
export type AiFeature = (typeof AI_FEATURES)[number];
export type AiFeatures = Record<AiFeature, boolean>;

export const ANNOUNCEMENT_LEVELS = ['info', 'warning', 'urgent'] as const;
export type AnnouncementLevel = (typeof ANNOUNCEMENT_LEVELS)[number];

/** What the 슈퍼관리자 tells everyone, in a band under the top bar. There is one at a time. */
/** At most this many notices are up at once: those of the 슈퍼관리자, and the notes of a new version where there is room. */
export const MAX_ANNOUNCEMENTS = 3;

export interface Announcement {
  id: number;
  /** Goes up with every change, so that a notice that was closed shows again once it says something else. */
  version: number;
  text: string;
  level: AnnouncementLevel;
  /** When it goes away by itself, or null for when the 슈퍼관리자 takes it down. */
  until: string | null;
  /** Shown on the login page too, as for a server about to stop for a while. */
  onLogin: boolean;
  /** Flows across the band from right to left on one line, as on a signboard. */
  marquee?: boolean;
  at: string;
  /** Logged in: whether this one closed it. */
  isClosed?: boolean;
  /** Put up by the server, with what the version it was updated to brings (releaseNotice.ts). */
  isRelease?: boolean;
}

export interface Me {
  /** Global feature switch controlled by a super administrator. */
  aiEnabled?: boolean;
  /** Each part of the AI, on or off. A part is only on while the whole AI is. */
  aiFeatures?: AiFeatures;
  user: User | null;
  needsSetup: boolean;
  /** An admin, where admins have to log in with a code from an app, who has not set that up yet: admin work waits for it. */
  needsOtp?: boolean;
  /** Of the user, who alone reads them. */
  settings?: Settings;
  /** New: 도움말 opens by itself, this once (POST /api/me/greeted). */
  greet?: boolean;
  /** Not logged in: who forgot their password can have one mailed to them. */
  canMailPassword?: boolean;
  /** Logged in: the server sends mail, and so the notices may be mailed too (`Settings.noticeMail`). */
  canMailNotices?: boolean;
  /**
   * The notices of the 슈퍼관리자, at most MAX_ANNOUNCEMENTS, the most pressing first: before the login only those that are
   * for there too.
   */
  announcements?: Announcement[];
  /** Logged in: the parts that the 슈퍼관리자 turns on for the team, as they are made for some places only. */
  features?: Features;
  /** Not logged in: the name of the provider of the team's accounts, by OpenID Connect, when one is set up. */
  sso?: string;
}

/** A token with which another program uses the API as the user. Its secret is shown once, when it is made. */
export interface ApiToken {
  id: number;
  name: string;
  /** False: it only reads. */
  canWrite: boolean;
  createdAt: string;
  expiresAt: string | null;
  usedAt: string | null;
}

/** What a webhook can be told of. */
/** A card deleted from a board, which can be put back for a while. */
export interface TrashItem {
  id: number;
  number: number;
  title: string;
  /** How many subtasks went with it. */
  subtasks: number;
  deletedBy: number | null;
  deletedAt: string;
  /** Who deleted it, the owner of the board and a 슈퍼관리자 may put it back, or delete it for good. */
  mayRestore: boolean;
}

export const WEBHOOK_EVENTS = ['card.created', 'card.updated', 'card.moved', 'card.deleted', 'comment.created'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** An address told of what changes on a board. Its secret, which signs what is sent, is shown once, when it is made. */
export interface Webhook {
  id: number;
  boardId: number;
  url: string;
  events: WebhookEvent[];
  createdBy: number | null;
  createdAt: string;
  /** The last time it was sent: when, and the HTTP status that came back, or why nothing did. */
  sentAt: string | null;
  status: number | null;
  error: string | null;
}

/** What the 슈퍼관리자 turns on for everyone, being made for some places only. */
export interface Features {
  /** The 주간업무 form of Korean public offices, to paste into 한글 (HWP), beside the table of cards. */
  workReport: boolean;
  /** The public holidays of Korea, as days off in calendars and in the plans of processes. */
  koreanHolidays: boolean;
  /** 네이버 among the calendars to sync. Calendars already synced from there go on. */
  naverCalendar: boolean;
  /** Google among the calendars to sync, on unless turned off. Calendars already synced from there go on. */
  googleCalendar: boolean;
  /** iCloud among the calendars to sync, on unless turned off. Calendars already synced from there go on. */
  icloudCalendar: boolean;
}

/** An account elsewhere, by OpenID Connect, that the user logs in with. */
export interface SsoLogin {
  id: number;
  /** As the server calls the provider: OIDC_NAME. */
  name: string;
  createdAt: string;
}

/** A browser where the user is logged in. What is null was not noted when it logged in, before this was kept. */
export interface LoginPlace {
  id: number;
  isThis: boolean;
  /** Its user agent. */
  browser: string | null;
  ip: string | null;
  /** Two letters, such as KR. */
  country: string | null;
  createdAt: string | null;
  seenAt: string | null;
}

/** What admins did to accounts and to who may join. Admins read it. */
export type AuditAction =
  | 'invite' // made a link to join: detail is the board it goes into, or the role on the team
  | 'invite-cancel'
  | 'invite-parent' // moved an invitation subtree to another manager
  | 'join' // joined with a link: actor is who made it, detail where it went
  | 'reset-link' // made a link to set a new password
  | 'password-reset' // set a new password with such a link
  | 'password-mail' // set a new password after logging in with one mailed to them
  | 'sso-link' // logged in for the first time with an account elsewhere, by OpenID Connect: detail is its name
  | 'sso-unlink' // took such an account away from theirs
  | 'sso-takeover' // logged in by such an account to one whose address no one had shown was theirs: what let others in went
  | 'token-add' // made an API token: detail is its name
  | 'board-import' // took in a board of Trello or a CSV file: detail is where from, the board and how many cards
  | 'token-delete'
  | 'board-move-out' // made the file to move a board to another server: detail is the board and how many cards
  | 'board-move-in' // took in a board from another server: detail is the board, how many cards, and whether it changed one there was
  | 'board-close' // its work over: detail is the board, and where what was left went and how many
  | 'board-open' // a board closed, opened again: detail is its name
  | 'webhook-add' // detail is the board and the address
  | 'webhook-delete'
  | 'otp-removed'
  | 'role' // detail: super, admin or member
  | 'guest-in' // a guest from outside, brought into one board, made one of the team
  | 'deactivate'
  | 'activate'
  | 'agent' // marked an account as an AI's, as it was done once: detail on or off
  | 'agent-add' // detail: its name
  | 'agent-rename' // detail: the name before
  | 'agent-delete' // detail: its name
  | 'feature' // turned a part on or off for everyone: detail is its key, and on or off
  | 'admin-otp' // detail: on or off
  | 'backup-place'
  | 'backup-restore' // put a backup back in place of all there was: detail is when it was made, and when the backup of how it was before is from
  | 'announcement' // the notice for everyone: detail is post, edit or remove, a space and what it said
  | 'move-out' // made the file that moves the whole server elsewhere: detail is how many boards, cards and files
  | 'move-in' // took in all of another server in place of this one's: detail is how many boards, cards and files
  | 'ai-enabled'
  | 'ai-feature'
  | 'oracle-refuse' // took back a word the oracle learned from Mira: detail is the word, and the title of the page
  | 'ai-server'
  | 'mail-server' // chose the SMTP account to send from: detail is its server and account, or empty for .env again
  | 'link-add' // detail: its name
  | 'link-edit' // detail: its name as it is now
  | 'link-delete' // detail: its name
  | 'jira-import' // detail: the project, and how many issues
  | 'group-add' // detail: its name
  | 'group-rename' // detail: its name before, and now
  | 'group-delete' // detail: its name
  | 'update'; // put a new release in place: detail is the version before and after

/** What putting a new release in place is doing. */
export type UpdateStep = 'backup' | 'download' | 'build' | 'restart';

/**
 * The notes of each new version as a notice for everyone; and a new version put in place by itself, where the server is
 * updated by the button, between `from` and `to` o'clock by the clock of the server, while nobody is at work.
 */
export interface UpdateSettings {
  releaseNotice: boolean;
  autoUpdate: boolean;
  from: number;
  to: number;
}

/** The newest release of Mira Task on GitHub, for the 슈퍼관리자, and how this server takes it. */
export interface UpdateStatus {
  /** The version running. */
  current: string;
  /** Off where UPDATE_CHECK=off. */
  checks: boolean;
  /** `notes` in English, and in `notesIn` the languages the release has them in too. */
  latest: { version: string; url: string; notes: string; notesIn: Partial<Record<Language, string>>; publishedAt: string | null } | null;
  /** That `latest` is after `current`. */
  isNewer: boolean;
  checkedAt: string | null;
  /** That GitHub could not be asked the last time. */
  failed: boolean;
  /** By the button; by install-docker.sh again; or by hand, as `reason` says why. */
  how: 'button' | 'docker' | 'manual';
  /** Not a git clone, cloned from another repository, files changed in the folder, not run as a service, or Windows. */
  reason: 'git' | 'remote' | 'changed' | 'service' | 'windows' | null;
  /** Whose commands to show: PowerShell's on Windows. */
  shell: 'sh' | 'powershell';
  /** Under way, or stopped by `error`, which is what the program said. */
  applying: { version: string; step: UpdateStep; startedAt: string; error: string | null } | null;
  /**
   * A version just put in place by the button, watched since it started, and since it answered for `seconds` more; it
   * goes back by itself where it does not answer or stops.
   */
  verifying: { since: string; answeredAt: string | null; seconds: number } | null;
  /** What the 슈퍼관리자 chose: the notes of each new version as a notice, and updating by itself (server/update.ts). */
  settings: UpdateSettings;
  /** How the last update by the button ended: put back where `ok` is false, with why. */
  lastUpdate: { version: string; from: string; ok: boolean; restoredData: boolean; error: string | null; at: string } | null;
}

/** That this server was moved in from another, for the 슈퍼관리자 to look over what a new server sets by itself. */
export interface MoveNotice {
  /** When the file was made on the old server, and when it was put in place here. */
  at: string;
  movedAt: string;
  version: string;
  users: number;
  boards: number;
  cards: number;
  files: number;
  bytes: number;
}

export interface AuditEntry {
  id: number;
  at: string;
  actorId: number | null;
  action: AuditAction;
  userId: number | null;
  detail: string;
}

/** A link to join that nobody has used yet. Its secret is not kept, so only what it is for is shown, and `id` takes it back. */
export interface PendingInvite {
  id: string;
  createdBy: number | null;
  createdAt: string | null;
  expiresAt: string;
  /** The board it goes into, or else the team. */
  boardId: number | null;
  boardName: string | null;
  /** What who joins by it is. */
  role: Role;
}

/** For admins: how much the attached files take, and how much room the disk has left. */
export interface Storage {
  files: number;
  bytes: number;
  free: number;
  total: number;
  /** Below this, uploads are refused so that the database always has room. */
  floor: number;
}

/** What someone has chosen for themselves, kept with their account so that it follows them to every browser. Unset is not chosen yet. */
export interface Settings {
  language?: import('./locales.ts').LanguageChoice;
  autoTranslate?: boolean;
  theme?: 'auto' | 'light' | 'dark';
  palette?: 'basic' | 'brand';
  reportScope?: 'all' | 'mine';
  /** How the weekly report is shown: the cards as they are, or the 주간업무 form of the office. */
  reportForm?: 'cards' | 'work';
  processView?: 'flow' | 'time';
  /** Off: no AI summaries for this one, while the rest of the AI stays, and the summaries stay for the others. */
  aiSummaries?: boolean;
  /** 알림 메일: a mail each weekday morning of the notices not read since the last one. Off unless chosen. */
  noticeMail?: boolean;
  /** 미라의 기억: Mira keeps what one asks her and what she answers, for them only. On unless turned off. */
  miraMemory?: boolean;
}

/** `to`: the board who joins goes into, if they come into one board only (`isBoard`). */
export type Invite = { kind: 'join'; to?: string; isBoard?: boolean } | { kind: 'reset'; name: string };

export type ServerEvent = { type: 'account-settings'; userId: number } | { type: 'ai-settings' } | { type: 'board'; boardId: number } | { type: 'boards' } | { type: 'processes' } | { type: 'users' } | { type: 'groups' } | { type: 'notices' } | { type: 'guide' } | { type: 'holidays' } | { type: 'links' } | { type: 'backups' } | { type: 'summaries' }
  | { type: 'direct-chats' }
  | { type: 'announcement' }
  /**
   * What an AI called in a comment has written of its answer so far, for who called it. At the end, with the comment that
   * holds it; null when there is none.
   */
  | { type: 'agent-draft'; cardId: number; agentId: number; text: string | null; commentId?: number }
  /**
   * Writing a page by many at once: a change of Yjs that someone made, as base64, for those who see the page; and
   * from which open page (`client`), which leaves it as it has it already.
   */
  | { type: 'collab'; cardId: number; update: string; client: string }
  /** Who is on a page and where their cursor is, as Yjs awareness, for the others there. */
  | { type: 'collab-presence'; cardId: number; state: string; client: string }
  /** The body of the page was written another way, and open pages start again from it. */
  | { type: 'collab-reset'; cardId: number };

/** Where backups are kept, and how the last one went. */
/**
 * A link to another system of the company, on the top bar. One of a 슈퍼관리자 is for the whole team (`isTeamWide`), one
 * of a 서브관리자 for them and who they brought in. Who added it changes it, and any 슈퍼관리자.
 */
export interface SystemLink {
  id: number;
  name: string;
  url: string;
  ownerId: number;
  ownerName: string;
  isTeamWide: boolean;
  canEdit: boolean;
}

/** A day off of the company besides the public holidays. Admins write them down. */
export interface Holiday {
  date: string;
  name: string;
}

export interface BackupPlace {
  dir: string;
  /** Why there is none of today. */
  error: string | null;
  /** Whether it would be lost together with the data when the disk breaks. */
  isSameDisk: boolean;
  count: number;
  last: { name: string; at: string; size: number; isAuto: boolean } | null;
  /** All of them, newest first, to choose one to restore. */
  backups: { name: string; at: string; size: number; isAuto: boolean }[];
}

/** Where the AI is: the server with the OpenAI API, LM Studio here or on another computer. */
export interface AiServer {
  /** In use now. */
  url: string;
  /** What the admins chose, or null for the server's own setting. */
  chosen: string | null;
  /** The server's own setting, LLM_URL. */
  own: string;
  /** Whether a token is sent to it. The token itself is not told. */
  hasToken: boolean;
  /** In what language the AI writes what the whole team reads: labels, board guides and the answers of agents. */
  language: Language;
}

export interface AiModels {
  /** `context`: the tokens that a model in memory was loaded with, where the server says. */
  models: { id: string; loaded: boolean; context?: number }[];
  /** The one used when the admins have not chosen a model. */
  auto: string | null;
  /** The context, in tokens, that the AI features count on. */
  needs: number;
  /** Whether the embedding model, which search by meaning needs, is there too. */
  embeds?: boolean;
  /** The embedding models on the server, and the one in use. */
  embeddings?: string[];
  embedModel?: string | null;
}

/** What a column means for the work in it. */
export function stageOf(columns: Column[], columnId: number): Stage {
  if (columns.find((c) => c.id === columnId)?.isDone) return 'done';
  return columnId === columns[0]?.id ? 'todo' : 'doing';
}

/** What a board file holds, as the server that took it in says before anything changes. */
export interface BoardMovePlan {
  token: string;
  name: string;
  kind: BoardKind;
  /** When it was made, and by which version. */
  at: string;
  version: string;
  cards: number;
  comments: number;
  files: number;
  bytes: number;
  /** Links to cards of other boards there, which did not come. */
  linksLeft: number;
  /** Files that were not found there. */
  missing: number;
  /** Who it names, and who here they are taken for: the same address, or nobody yet. */
  people: { id: number; name: string; email: string; isAgent: boolean; match: number | null }[];
  /** The board it became when it was moved here before, and whether the one asking may change it. */
  existing: { id: number; name: string; canReplace: boolean } | null;
}

export interface BoardMoveResult {
  boardId: number;
  isReplaced: boolean;
  cards: number;
}
