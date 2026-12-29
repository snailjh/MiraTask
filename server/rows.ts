/**
 * What a row of each table holds, as node:sqlite gives it back: 0 or 1 for a yes or no.
 * test/rows.test.ts checks these against the tables after every migration.
 */

/** A row of users. */
export interface UserRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  role: string;
  active: number;
  created_at: string;
  image: string | null;
  is_agent: number;
  otp_secret: string | null;
  otp_pending: string | null;
  otp_step: number;
  /** JSON, of Settings. */
  settings: string;
  /** Who brought them in and looks after them. Null for the first, and if that person's account is gone. */
  invited_by: number | null;
  /** Brought into one board only. */
  guest: number;
  /** Where they are with the tutorial: on, later (put off) or done. Null for who never had one. */
  tutorial: string | null;
  /** 1 when the address is known to be theirs, by a code mailed to it or a login server. */
  email_verified: number;
}

/** A row of sessions. */
export interface SessionRow {
  token_hash: string;
  user_id: number;
  expires_at: number;
  created_at: number | null;
  seen_at: number | null;
  /** The browser's user agent, as it said when logging in. */
  browser: string | null;
  ip: string | null;
  /** Two letters, as Cloudflare tells it from the address. */
  country: string | null;
}

/** A row of invites. */
export interface InviteRow {
  token_hash: string;
  user_id: number | null;
  expires_at: number;
  /** For a link to join: the organization who joins goes into, or the one board they go into instead. */
  org_id: number | null;
  board_id: number | null;
  /** Who made it, and when. Not known of links from before that was written down. */
  created_by: number | null;
  created_at: string | null;
  /** For a link to join the team: the role of who joins. */
  role: string;
}

/** Something that admins did to an account or to who may join, as AuditAction names it. */
export interface AuditRow {
  id: number;
  at: string;
  actor_id: number | null;
  action: string;
  user_id: number | null;
  detail: string;
}

/** A group of people, put into boards as one. */
export interface OrgRow {
  id: number;
  name: string;
  created_at: string;
}

/** A row of team_groups: people whom the owners of a board put in it at once. */
export interface GroupRow {
  id: number;
  name: string;
  created_by: number | null;
  created_at: string;
}

/** A row of user_logins: an account elsewhere, by OpenID Connect, that someone logs in with. */
export interface UserLoginRow {
  id: number;
  user_id: number;
  issuer: string;
  subject: string;
  created_at: string;
}

/** A row of api_tokens: what another program uses the API with, as someone. Only the hash of the token is kept. */
export interface ApiTokenRow {
  id: number;
  user_id: number;
  name: string;
  token_hash: string;
  /** 0: it only reads. */
  can_write: number;
  created_at: string;
  /** In ms; null: it does not run out. */
  expires_at: number | null;
  used_at: number | null;
}

/** A row of webhooks: an address told of what changes on a board, signed with `secret`. */
export interface WebhookRow {
  id: number;
  board_id: number;
  url: string;
  secret: string;
  /** A JSON array of WebhookEvent. */
  events: string;
  created_by: number | null;
  created_at: string;
  /** When it was last sent, and what came back: an HTTP status, or else why it did not get there. */
  sent_at: number | null;
  status: number | null;
  error: string | null;
}

/** A row of boards. */
export interface BoardRow {
  id: number;
  name: string;
  next_number: number;
  created_by: number;
  created_at: string;
  personal_of: number | null;
  /** The whole team works on it. */
  is_public: number;
  /** Whose 시작하기 board it is, which nobody else sees. */
  tutorial_of: number | null;
  body_editor: string;
  /** `docs`: a board of documents, whose cards are pages. */
  kind: string;
  /** When it was closed, its work over; null while it is in use. */
  closed_at: string | null;
  /** Who it is across servers, once it has been moved: the same board moved again changes the one it became. */
  move_id: string | null;
  /** The language of the manual of Mira Task, where it is that, which the server writes and nobody changes (manual.ts). */
  manual: string | null;
}

/** A row of missions: one of the tutorial, and the card that tells of it. */
export interface MissionRow {
  user_id: number;
  key: string;
  card_id: number | null;
  done_at: string | null;
}

/** A row of columns. */
export interface ColumnRow {
  id: number;
  board_id: number;
  name: string;
  is_done: number;
  position: number;
  color: string;
}

/** A row of labels. */
export interface LabelRow {
  id: number;
  board_id: number;
  name: string;
  color: string;
}

/** A row of cards. */
export interface CardRow {
  id: number;
  board_id: number;
  column_id: number;
  number: number;
  title: string;
  description: string;
  due_date: string | null;
  assignee_id: number | null;
  position: number;
  created_by: number;
  created_at: string;
  check_done: number;
  check_total: number;
  body_text: string;
  parent_id: number | null;
  updated_at: string;
  due_from: string | null;
  run_id: number | null;
  step: number | null;
  is_critical: number;
  priority: string;
  start_date: string | null;
  end_date: string | null;
  labels_chosen: number;
  slack: number;
  done_date: string | null;
  plan_from: string | null;
  plan_to: string | null;
  start_chosen: number;
  /** On a board of documents: the page it is under, and its place among the pages there. */
  page_parent_id: number | null;
  page_position: number;
}

/** A row of comments. */
export interface CommentRow {
  id: number;
  card_id: number;
  user_id: number;
  body: string;
  created_at: string;
}

/** A row of files. */
export interface FileRow {
  id: string;
  card_id: number;
  user_id: number;
  name: string;
  type: string;
  size: number;
  created_at: string;
}

/** A row of notices. */
export interface NoticeRow {
  id: number;
  user_id: number;
  actor_id: number;
  card_id: number;
  kind: string;
  comment_id: number | null;
  is_read: number;
  created_at: string;
  is_done: number;
}

/** A row of card_versions. */
export interface VersionRow {
  id: number;
  card_id: number;
  user_id: number | null;
  description: string;
  started_at: string;
  saved_at: string;
  /** JSON: the others who wrote it with user_id, on a page written by many at once. */
  writers: string;
}

/** A row of card_assignees. */
export interface AssigneeRow {
  id: number;
  card_id: number;
  user_id: number | null;
  actor_id: number | null;
  created_at: string | null;
}

/** A row of processes. */
export interface ProcessRow {
  id: number;
  name: string;
  is_repeated: number;
  steps: string;
  created_by: number;
  created_at: string;
  next_run: string | null;
  /** How often it runs by itself, an Every of shared/repeat.ts, and on which day. */
  repeat: string | null;
  repeat_on: number | null;
  /** The board it goes into, as a card with subtasks. Null: it makes a board of its own. */
  board_id: number | null;
}

/** A row of process_runs. */
export interface RunRow {
  id: number;
  board_id: number;
  process_id: number | null;
  name: string;
  steps: number;
  start_date: string;
  started_by: number;
  created_at: string;
  /** When it went into a board there is: the card with a subtask for each step. */
  card_id: number | null;
}

/** A row of guides. */
export interface GuideRow {
  board_id: number;
  text: string;
  plain: string;
  updated_by: number | null;
  updated_at: string | null;
  ai_text: string;
  ai_hash: string | null;
  ai_cards: number | null;
  ai_at: string | null;
}

/** A row of batch_runs. */
export interface BatchRunRow {
  id: number;
  board_id: number | null;
  board_name: string;
  user_id: number | null;
  status: string;
  cards: number | null;
  model: string | null;
  result: string | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

/** A row of company_holidays. */
export interface CompanyHolidayRow {
  date: string;
  name: string;
}

export interface LinkRow {
  id: number;
  owner_id: number;
  name: string;
  url: string;
  position: number;
}

/** A row of report_notes. */
export interface ReportNoteRow {
  card_id: number;
  week: string;
  body: string;
  user_id: number | null;
  updated_at: string;
}

/** A row of work_reports. */
export interface WorkReportRow {
  board_id: number;
  settings: string;
  updated_by: number | null;
  updated_at: string;
}

/** A row of report_drafts. */
export interface ReportDraftRow {
  card_id: number;
  facts_hash: string | null;
  items: string | null;
  error: string | null;
  written_at: string | null;
  viewed_at: string;
}

/** A row of summaries. */
export interface SummaryRow {
  user_id: number;
  board_id: number;
  kind: string;
  facts_hash: string | null;
  text: string | null;
  error: string | null;
  written_at: string | null;
  checked_at: string | null;
  viewed_at: string;
  language: string;
}

/** A row of board_chats. */
export interface BoardChatRow {
  user_id: number;
  board_id: number;
  turns: string;
  updated_at: string;
}

/** A row of file_texts. */
export interface FileTextRow {
  file_id: string;
  text: string;
}

/** Cached text runs; all content is derived and is never written into the original resource. */
export interface ContentTranslationRow {
  kind: string;
  resource_id: number;
  language: string;
  part_hash: string;
  text: string;
  card_id: number | null;
  board_id: number | null;
  comment_id: number | null;
  created_at: string;
  label_id: number | null;
}

/** Which type is a row of which table. */
export interface Tables {
  content_translations: ContentTranslationRow;
  users: UserRow;
  sessions: SessionRow;
  invites: InviteRow;
  boards: BoardRow;
  columns: ColumnRow;
  labels: LabelRow;
  cards: CardRow;
  comments: CommentRow;
  files: FileRow;
  notices: NoticeRow;
  card_versions: VersionRow;
  card_assignees: AssigneeRow;
  processes: ProcessRow;
  process_runs: RunRow;
  guides: GuideRow;
  batch_runs: BatchRunRow;
  company_holidays: CompanyHolidayRow;
  links: LinkRow;
  report_notes: ReportNoteRow;
  work_reports: WorkReportRow;
  report_drafts: ReportDraftRow;
  summaries: SummaryRow;
  board_chats: BoardChatRow;
  file_texts: FileTextRow;
  orgs: OrgRow;
  team_groups: GroupRow;
  user_logins: UserLoginRow;
  api_tokens: ApiTokenRow;
  webhooks: WebhookRow;
  audit_log: AuditRow;
  missions: MissionRow;
}
