import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { installOmega } from './omega.ts';
import { freeColor } from '../shared/types.ts';
import { daysOf, inOrder, plan } from '../shared/process.ts';
import { countChecks, plainText, toRichText } from '../shared/richText.ts';

export type Db = DatabaseSync;

/** Append new entries to change the schema; never edit one that has shipped. */
const migrations: (string | ((db: Db) => void))[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  -- user_id NULL: a link that lets new people join. Otherwise: a password reset for that user.
  CREATE TABLE invites (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE boards (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    next_number INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE TABLE columns (
    id INTEGER PRIMARY KEY,
    board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    is_done INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL
  );
  CREATE INDEX columns_board ON columns(board_id, position);
  CREATE TABLE labels (
    id INTEGER PRIMARY KEY,
    board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL
  );
  CREATE INDEX labels_board ON labels(board_id);
  CREATE TABLE cards (
    id INTEGER PRIMARY KEY,
    board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    column_id INTEGER NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'none',
    due_date TEXT,
    assignee_id INTEGER REFERENCES users(id),
    position INTEGER NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    UNIQUE (board_id, number)
  );
  CREATE INDEX cards_column ON cards(column_id, position);
  CREATE TABLE card_labels (
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    label_id INTEGER NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
    PRIMARY KEY (card_id, label_id)
  ) WITHOUT ROWID;
  CREATE INDEX card_labels_label ON card_labels(label_id);
  CREATE TABLE checklist_items (
    id INTEGER PRIMARY KEY,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX checklist_card ON checklist_items(card_id);
  CREATE TABLE comments (
    id INTEGER PRIMARY KEY,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX comments_card ON comments(card_id);
  `,
  // Checklists move into the card body, which becomes rich text stored as JSON ('' when empty).
  (db) => {
    db.exec(`
      ALTER TABLE cards ADD COLUMN check_done INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE cards ADD COLUMN check_total INTEGER NOT NULL DEFAULT 0;
    `);
    const items = db.prepare('SELECT text, done FROM checklist_items WHERE card_id = ? ORDER BY id');
    const update = db.prepare('UPDATE cards SET description = ?, check_done = ?, check_total = ? WHERE id = ?');
    for (const card of db.prepare('SELECT id, description FROM cards').all() as { id: number; description: string }[]) {
      const checks = (items.all(card.id) as { text: string; done: number }[]).map((i) => ({ text: i.text, done: !!i.done }));
      const doc = toRichText(card.description, checks);
      const count = countChecks(doc);
      update.run(doc ? JSON.stringify(doc) : '', count.done, count.total, card.id);
    }
    db.exec('DROP TABLE checklist_items');
  },
  // The words of each body, for searching.
  (db) => {
    db.exec(`
      ALTER TABLE cards ADD COLUMN body_text TEXT NOT NULL DEFAULT '';
      CREATE INDEX cards_assignee ON cards(assignee_id);
    `);
    const update = db.prepare('UPDATE cards SET body_text = ? WHERE id = ?');
    for (const card of db.prepare("SELECT id, description FROM cards WHERE description != ''").all() as { id: number; description: string }[]) {
      update.run(plainText(JSON.parse(card.description)), card.id);
    }
  },
  // Subtasks are cards inside another card, one level deep. Their position is among their siblings.
  `
  ALTER TABLE cards ADD COLUMN parent_id INTEGER REFERENCES cards(id) ON DELETE CASCADE;
  CREATE INDEX cards_parent ON cards(parent_id, position);
  `,
  // Every column gets a color of its own.
  (db) => {
    db.exec("ALTER TABLE columns ADD COLUMN color TEXT NOT NULL DEFAULT 'gray'");
    const update = db.prepare('UPDATE columns SET color = ? WHERE id = ?');
    const used = new Map<number, string[]>();
    const columns = db.prepare('SELECT id, board_id, is_done FROM columns ORDER BY board_id, position').all();
    for (const c of columns as { id: number; board_id: number; is_done: number }[]) {
      const colors = used.get(c.board_id) ?? [];
      const usual = c.is_done ? 'green' : colors.length ? 'blue' : 'gray';
      const color = colors.includes(usual) ? freeColor(colors) : usual;
      update.run(color, c.id);
      used.set(c.board_id, [...colors, color]);
    }
  },
  // Attached files. Their content lies on disk, under the same id.
  `
  CREATE TABLE files (
    id TEXT PRIMARY KEY,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX files_card ON files(card_id);
  `,
  // What people are told about: being mentioned, or being given a card.
  `
  ALTER TABLE cards ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
  UPDATE cards SET updated_at = MAX(created_at, COALESCE((SELECT MAX(m.created_at) FROM comments m WHERE m.card_id = cards.id), ''));
  CREATE TABLE notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor_id INTEGER NOT NULL REFERENCES users(id),
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX notices_user ON notices(user_id, id);
  CREATE INDEX notices_card ON notices(card_id);
  CREATE INDEX notices_comment ON notices(comment_id);
  `,
  // What each stretch of a card means, for the search. It can be worked out again at any time.
  `
  CREATE TABLE card_vectors (
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    part INTEGER NOT NULL,
    hash TEXT NOT NULL,
    source TEXT NOT NULL,
    text TEXT NOT NULL,
    vector BLOB NOT NULL,
    PRIMARY KEY (card_id, part)
  );
  `,
  // What people should know when they write cards on a board: one part is theirs, the other one the AI's.
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE guides (
    board_id INTEGER PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
    text TEXT NOT NULL DEFAULT '',
    plain TEXT NOT NULL DEFAULT '',
    updated_by INTEGER REFERENCES users(id),
    updated_at TEXT,
    ai_text TEXT NOT NULL DEFAULT '',
    ai_hash TEXT,
    ai_cards INTEGER,
    ai_at TEXT
  );
  CREATE TABLE batch_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    board_id INTEGER REFERENCES boards(id) ON DELETE SET NULL,
    board_name TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id),
    status TEXT NOT NULL,
    cards INTEGER,
    model TEXT,
    result TEXT,
    error TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX batch_runs_board ON batch_runs(board_id, id);
  `,
  // A picture of each person, kept with the attached files; the bodies that cards have had; since when a card has a due date.
  `
  ALTER TABLE users ADD COLUMN image TEXT;
  CREATE TABLE card_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id),
    description TEXT NOT NULL,
    started_at TEXT NOT NULL,
    saved_at TEXT NOT NULL
  );
  CREATE INDEX card_versions_card ON card_versions(card_id, id);
  ALTER TABLE cards ADD COLUMN due_from TEXT;
  UPDATE cards SET due_from = created_at WHERE due_date IS NOT NULL;
  `,
  // Business processes, and the cards made from them each time one is carried out.
  `
  CREATE TABLE processes (
    id INTEGER PRIMARY KEY,
    board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    is_repeated INTEGER NOT NULL DEFAULT 0,
    steps TEXT NOT NULL DEFAULT '[]',
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE INDEX processes_board ON processes(board_id);
  CREATE TABLE process_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    process_id INTEGER REFERENCES processes(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    steps INTEGER NOT NULL,
    start_date TEXT NOT NULL,
    started_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE INDEX process_runs_board ON process_runs(board_id);
  ALTER TABLE cards ADD COLUMN run_id INTEGER REFERENCES process_runs(id) ON DELETE SET NULL;
  ALTER TABLE cards ADD COLUMN step INTEGER;
  ALTER TABLE cards ADD COLUMN is_critical INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX cards_run ON cards(run_id);
  CREATE TABLE card_links (
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    after_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    PRIMARY KEY (card_id, after_id)
  );
  CREATE INDEX card_links_after ON card_links(after_id);
  `,
  // 12: the cards of a process get a board of their own
  `
  ALTER TABLE processes ADD COLUMN cards_board_id INTEGER REFERENCES boards(id) ON DELETE SET NULL;
  `,
  // 13: processes are templates that belong to no board, and each time one is carried out gets a board.
  // Dropping the old table empties process_runs.process_id, so that is put back.
  `
  CREATE TEMP TABLE made_from AS SELECT id, process_id FROM process_runs;
  CREATE TABLE templates (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    is_repeated INTEGER NOT NULL DEFAULT 0,
    steps TEXT NOT NULL DEFAULT '[]',
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  INSERT INTO templates SELECT id, name, is_repeated, steps, created_by, created_at FROM processes;
  DROP TABLE processes;
  ALTER TABLE templates RENAME TO processes;
  UPDATE process_runs SET process_id = (SELECT m.process_id FROM made_from m WHERE m.id = process_runs.id);
  DROP TABLE made_from;
  `,
  // 14: a board for the cards of one person that belong to no other board
  `
  ALTER TABLE boards ADD COLUMN personal_of INTEGER REFERENCES users(id);
  CREATE UNIQUE INDEX boards_personal ON boards(personal_of);
  `,
  // 15: where cards of other boards lie on someone's own board. It is a board like any other and can be renamed.
  `
  CREATE TABLE guest_places (
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    column_id INTEGER NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (card_id, column_id)
  );
  CREATE INDEX guest_places_column ON guest_places(column_id);
  UPDATE boards SET name = '내 작업' WHERE personal_of IS NOT NULL;
  `,
  // 16: every card has a priority, medium unless someone says otherwise
  `
  ALTER TABLE cards ADD COLUMN new_priority TEXT NOT NULL DEFAULT 'medium';
  UPDATE cards SET new_priority = priority WHERE priority != 'none';
  ALTER TABLE cards DROP COLUMN priority;
  ALTER TABLE cards RENAME COLUMN new_priority TO priority;
  `,
  // 17: when the work on a card began. For older cards that is not known. `end_date` is not used any more:
  // the end of a card is the day it is due.
  `
  ALTER TABLE cards ADD COLUMN start_date TEXT;
  ALTER TABLE cards ADD COLUMN end_date TEXT;
  `,
  // 18: who a card was given to, one after the other. Of older cards only the last one is known, and when and by whom
  // only if that person was told of it.
  `
  CREATE TABLE card_assignees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id),
    actor_id INTEGER REFERENCES users(id),
    created_at TEXT
  );
  CREATE INDEX card_assignees_card ON card_assignees(card_id, id);
  INSERT INTO card_assignees (card_id, user_id, actor_id, created_at)
    SELECT c.id, c.assignee_id, n.actor_id, n.created_at
    FROM cards c LEFT JOIN notices n ON n.id = (
      SELECT MAX(id) FROM notices WHERE card_id = c.id AND user_id = c.assignee_id AND kind = 'assigned'
    )
    WHERE c.assignee_id IS NOT NULL;
  `,
  // 19: labels that the AI has given to a card, what each label means, and whether people have chosen the labels of a
  // card themselves, which includes taking some away
  `
  ALTER TABLE card_labels ADD COLUMN by_ai INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE cards ADD COLUMN labels_chosen INTEGER NOT NULL DEFAULT 0;
  UPDATE cards SET labels_chosen = 1 WHERE id IN (SELECT card_id FROM card_labels);
  CREATE TABLE label_vectors (
    label_id INTEGER PRIMARY KEY REFERENCES labels(id) ON DELETE CASCADE,
    hash TEXT NOT NULL,
    vector BLOB NOT NULL
  );
  `,
  // 20: how many days each step of a process has to spare
  (db) => {
    db.exec('ALTER TABLE cards ADD COLUMN slack INTEGER NOT NULL DEFAULT 0');
    const links = db.prepare('SELECT after_id FROM card_links WHERE card_id = ?');
    const update = db.prepare('UPDATE cards SET slack = ? WHERE id = ?');
    for (const { id: run } of db.prepare('SELECT id FROM process_runs').all() as { id: number }[]) {
      const cards = db.prepare('SELECT id, due_from AS dueFrom, due_date AS dueDate FROM cards WHERE run_id = ? ORDER BY step').all(run) as { id: number; dueFrom: string | null; dueDate: string | null }[];
      const ids = new Set(cards.map((c) => c.id));
      const steps = inOrder(cards.map((c) => ({ id: c.id, days: daysOf(c), after: (links.all(c.id) as { after_id: number }[]).map((l) => l.after_id).filter((a) => ids.has(a)) })));
      for (const [id, { slack }] of plan(steps ?? []).slots) update.run(slack, id);
    }
  },
  // 21: the day a card was done, and the dates that a step of a process had before the work began. For older cards the
  // first is not known, and what was planned is taken to be what they say now.
  `
  ALTER TABLE cards ADD COLUMN done_date TEXT;
  ALTER TABLE cards ADD COLUMN plan_from TEXT;
  ALTER TABLE cards ADD COLUMN plan_to TEXT;
  UPDATE cards SET plan_from = substr(due_from, 1, 10), plan_to = due_date WHERE run_id IS NOT NULL;
  `,
  // 22: whether someone has chosen the start of a card. If not, it is the day the card was made, until the work on it
  // begins. In the first column an older card only has a start if someone chose it.
  `
  ALTER TABLE cards ADD COLUMN start_chosen INTEGER NOT NULL DEFAULT 0;
  UPDATE cards SET start_chosen = 1
    WHERE start_date IS NOT NULL AND column_id = (SELECT id FROM columns k WHERE k.board_id = cards.board_id ORDER BY position LIMIT 1);
  `,
  // 23: whether the user is done with a notice: has confirmed it or answered on its card. Opening the card only reads it.
  // Of older notices, those read are taken as done.
  `
  ALTER TABLE notices ADD COLUMN is_done INTEGER NOT NULL DEFAULT 0;
  UPDATE notices SET is_done = is_read;
  `,
  // 24: days off of the company besides the public holidays, which admins write down.
  `
  CREATE TABLE company_holidays (
    date TEXT PRIMARY KEY,
    name TEXT NOT NULL
  );
  `,
  // 25: what the one who does a card says of it in the weekly report, for the week starting on the Monday in week.
  `
  CREATE TABLE report_notes (
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    week TEXT NOT NULL,
    body TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (card_id, week)
  );
  `,
  // 26: what the AI makes of a board for one person, written when they ask and again in a batch every few hours, for
  // as long as they keep looking at it. kind is 'board' for the summary, 'delays' for why a process is late.
  `
  CREATE TABLE summaries (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    facts_hash TEXT,
    text TEXT,
    error TEXT,
    written_at TEXT,
    checked_at TEXT,
    viewed_at TEXT NOT NULL,
    PRIMARY KEY (user_id, board_id, kind)
  );
  `,
  // 27: what someone has asked the AI about a board, and its answers, until they start a new conversation. turns is JSON.
  `
  CREATE TABLE board_chats (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    turns TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, board_id)
  );
  `,
  // 28: the words in attached files, read once after they arrive, for the AI. And what someone asked the AI about one card.
  `
  CREATE TABLE file_texts (
    file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
    text TEXT NOT NULL
  );
  CREATE TABLE card_chats (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    turns TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, card_id)
  );
  `,
  // 29: accounts that an AI works with, which show the face of Mira instead of a picture.
  `
  ALTER TABLE users ADD COLUMN is_agent INTEGER NOT NULL DEFAULT 0;
  `,
  // 30: processes that run by themselves on one day of every month, and the day they run next.
  `
  ALTER TABLE processes ADD COLUMN monthly_day INTEGER;
  ALTER TABLE processes ADD COLUMN next_run TEXT;
  `,
  // 31: what was asked of the AI about one card, which is asked in a comment now.
  `
  DROP TABLE card_chats;
  `,
  // 32: processes that run by themselves every week, month, quarter or year, and those that go into a board there is,
  // as a card with a subtask for each step.
  `
  ALTER TABLE processes ADD COLUMN repeat TEXT;
  ALTER TABLE processes ADD COLUMN repeat_on INTEGER;
  ALTER TABLE processes ADD COLUMN board_id INTEGER REFERENCES boards(id) ON DELETE SET NULL;
  UPDATE processes SET repeat = 'month', repeat_on = monthly_day WHERE monthly_day IS NOT NULL;
  ALTER TABLE processes DROP COLUMN monthly_day;
  ALTER TABLE process_runs ADD COLUMN card_id INTEGER REFERENCES cards(id) ON DELETE CASCADE;
  `,
  // 33: steps that begin together with one before them, instead of waiting for its end
  `
  ALTER TABLE card_links ADD COLUMN together INTEGER NOT NULL DEFAULT 0;
  `,
  // 34: the steps without days to spare are on the critical path again, also where all of them are in one line
  `
  UPDATE cards SET is_critical = (slack = 0) WHERE run_id IS NOT NULL;
  `,
  // 35: the order of the labels of a card, the first of which tells most what it is
  `
  ALTER TABLE card_labels ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
  `,
  // 36: who works on a board: people, and organizations of people, put in by its owners. Everyone is in one
  // organization to begin with, which is in every board there is, so that all stays as it was.
  `
  CREATE TABLE orgs (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE org_members (
    org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (org_id, user_id)
  );
  CREATE INDEX org_members_user ON org_members(user_id);
  CREATE TABLE board_members (
    id INTEGER PRIMARY KEY,
    board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    org_id INTEGER REFERENCES orgs(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member',
    CHECK ((user_id IS NULL) <> (org_id IS NULL)),
    CHECK (role = 'member' OR (role = 'owner' AND user_id IS NOT NULL))
  );
  CREATE UNIQUE INDEX board_members_user ON board_members(board_id, user_id) WHERE user_id IS NOT NULL;
  CREATE UNIQUE INDEX board_members_org ON board_members(board_id, org_id) WHERE org_id IS NOT NULL;
  CREATE INDEX board_members_by_user ON board_members(user_id);
  CREATE INDEX board_members_by_org ON board_members(org_id);
  INSERT INTO orgs (id, name, created_at) VALUES (1, '전체', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
  INSERT INTO settings VALUES ('defaultOrg', '1');
  INSERT INTO org_members (org_id, user_id) SELECT 1, id FROM users WHERE is_agent = 0;
  INSERT INTO board_members (board_id, user_id, role) SELECT id, created_by, 'owner' FROM boards WHERE personal_of IS NULL;
  INSERT INTO board_members (board_id, org_id) SELECT id, 1 FROM boards WHERE personal_of IS NULL;
  `,
  // 37: where a link to join puts who joins: in an organization, or only in one board. Links from before go to the
  // default organization, as they did.
  `
  ALTER TABLE invites ADD COLUMN org_id INTEGER REFERENCES orgs(id) ON DELETE CASCADE;
  ALTER TABLE invites ADD COLUMN board_id INTEGER REFERENCES boards(id) ON DELETE CASCADE;
  `,
  // 38: two-step login with an authenticator app. The secret in use, one being set up, and the step of the code used
  // last, which may not be used again.
  `
  ALTER TABLE users ADD COLUMN otp_secret TEXT;
  ALTER TABLE users ADD COLUMN otp_pending TEXT;
  ALTER TABLE users ADD COLUMN otp_step INTEGER NOT NULL DEFAULT -1;
  `,
  // 39: what someone has chosen for themselves, like the colors, so that it follows them to every browser
  `
  ALTER TABLE users ADD COLUMN settings TEXT NOT NULL DEFAULT '{}';
  `,
  // 40: who made a link to join, and when, so that it can be listed and taken back; and what admins did to accounts
  // and to who may join, so that it can be looked up later.
  `
  ALTER TABLE invites ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE invites ADD COLUMN created_at TEXT;
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    detail TEXT NOT NULL DEFAULT ''
  );
  `,
  // Where one is logged in, to be told apart: the browser, where from (and in which country), and when it was last used. Unknown for older ones.
  `
  ALTER TABLE sessions ADD COLUMN created_at INTEGER;
  ALTER TABLE sessions ADD COLUMN seen_at INTEGER;
  ALTER TABLE sessions ADD COLUMN browser TEXT;
  ALTER TABLE sessions ADD COLUMN ip TEXT;
  ALTER TABLE sessions ADD COLUMN country TEXT;
  `,
  // 42: what a team's 주간업무 is made of, as JSON: the boards it takes in, its periods, its order, and 완료일정 written by hand.
  `
  CREATE TABLE work_reports (
    board_id INTEGER PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
    settings TEXT NOT NULL,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL
  );
  `,
  // 43: the list under 보고 that the AI wrote for a card whose body has none, and from what, so that it is written again
  // only when that changes. Who looked at it last keeps it up to date.
  `
  CREATE TABLE report_drafts (
    card_id INTEGER PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    facts_hash TEXT,
    items TEXT,
    error TEXT,
    written_at TEXT,
    viewed_at TEXT NOT NULL
  );
  `,
  // 44: projects of Jira taken in, each into a board of its own, and what of each is in already: issues by their keys,
  // attachments by their numbers. An import that was cut off goes on from there; once its board is gone, it starts anew.
  `
  CREATE TABLE imports (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL,
    project TEXT NOT NULL,
    board_id INTEGER REFERENCES boards(id) ON DELETE SET NULL,
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX imports_source ON imports(source, project);
  CREATE TABLE import_items (
    import_id INTEGER NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    source_id TEXT NOT NULL,
    card_id INTEGER REFERENCES cards(id) ON DELETE CASCADE,
    PRIMARY KEY (import_id, kind, source_id)
  );
  `,
  // 45: which file an attachment of Jira became, so that the pictures in the bodies of issues can show it.
  `ALTER TABLE import_items ADD COLUMN file_id TEXT;`,
  // 46: three roles, 슈퍼관리자 above 관리자. The first admin, who set the server up, becomes the 슈퍼관리자; the other
  // admins stay 관리자.
  (db: Db) => {
    const first = db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1 AND is_agent = 0 ORDER BY id LIMIT 1").get() as { id: number } | undefined;
    if (first !== undefined) db.prepare("UPDATE users SET role = 'super' WHERE id = ?").run(first.id);
  },
  // 47: a family tree instead of organizations. Who brought someone in looks after them, as the record of joining
  // says; whoever that is not a 서브관리자 or 슈퍼관리자 still on the team for, the 슈퍼관리자 does. Who is in no
  // organization came into one board only, and stays a guest. A board the default organization was in is public, and
  // the people of any other organization in a board are put in it by name. The organizations stay in the file, unused.
  (db: Db) => {
    db.exec(`
      ALTER TABLE users ADD COLUMN invited_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
      ALTER TABLE users ADD COLUMN guest INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE boards ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE invites ADD COLUMN role TEXT NOT NULL DEFAULT 'member';
      UPDATE users SET guest = 1 WHERE is_agent = 0 AND role = 'member' AND id NOT IN (SELECT user_id FROM org_members);
      UPDATE users SET invited_by = (
        SELECT a.actor_id FROM audit_log a JOIN users i ON i.id = a.actor_id
        WHERE a.action = 'join' AND a.user_id = users.id AND i.active = 1 AND i.role IN ('admin', 'super') AND i.id != users.id
        ORDER BY a.id LIMIT 1
      ) WHERE role != 'super' AND is_agent = 0;
      UPDATE users SET invited_by = (SELECT id FROM users WHERE role = 'super' AND active = 1 ORDER BY id LIMIT 1)
        WHERE invited_by IS NULL AND role != 'super' AND is_agent = 0;
      UPDATE boards SET is_public = 1 WHERE personal_of IS NULL AND id IN (
        SELECT board_id FROM board_members WHERE org_id = (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'defaultOrg')
      );
      INSERT OR IGNORE INTO board_members (board_id, user_id, role)
        SELECT DISTINCT bm.board_id, o.user_id, 'member' FROM board_members bm JOIN org_members o ON o.org_id = bm.org_id
        JOIN boards b ON b.id = bm.board_id WHERE b.is_public = 0 AND b.personal_of IS NULL;
      DELETE FROM board_members WHERE org_id IS NOT NULL;
    `);
  },
  // 48: the tutorial of who is new. Their 시작하기 board, which only they see, holds a card for each mission; what
  // they have done is kept, and where they are with it: on, put off till later, or done. Who was here before has none.
  `ALTER TABLE users ADD COLUMN tutorial TEXT;
   ALTER TABLE boards ADD COLUMN tutorial_of INTEGER REFERENCES users(id) ON DELETE CASCADE;
   CREATE TABLE missions (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     key TEXT NOT NULL,
     card_id INTEGER REFERENCES cards(id) ON DELETE SET NULL,
     done_at TEXT,
     PRIMARY KEY (user_id, key)
   );`,
  // 49: who was here before the tutorial is asked once whether they want it.
  `UPDATE users SET tutorial = 'offer' WHERE tutorial IS NULL AND is_agent = 0;`,
  // 50: links to the other systems of the company, on the top bar. Those of a 슈퍼관리자 are for the whole team, those
  // of a 서브관리자 for them and who they brought in.
  `CREATE TABLE links (
     id INTEGER PRIMARY KEY,
     owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     url TEXT NOT NULL,
     position INTEGER NOT NULL
   );`,
  // 51: private calendar entries and imported snapshots.
  `CREATE TABLE calendar_events (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     title TEXT NOT NULL,
     starts_at TEXT NOT NULL,
     ends_at TEXT NOT NULL
   );
   CREATE INDEX calendar_events_user ON calendar_events(user_id, starts_at);
   CREATE TABLE calendar_imports (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     source TEXT NOT NULL CHECK (source IN ('google', 'naver')),
     snapshot TEXT NOT NULL,
     PRIMARY KEY (user_id, source)
   );`,
  `CREATE TABLE calendar_sync (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     source TEXT NOT NULL CHECK (source IN ('google', 'naver')),
     secret TEXT NOT NULL,
     snapshot TEXT NOT NULL,
     synced INTEGER NOT NULL,
     checked INTEGER NOT NULL,
     failed INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (user_id, source)
   );`,
  `ALTER TABLE calendar_sync RENAME TO calendar_sync_old;
   CREATE TABLE calendar_sync (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     source TEXT NOT NULL CHECK (source IN ('google', 'naver', 'icloud')),
     secret TEXT NOT NULL,
     snapshot TEXT NOT NULL,
     synced INTEGER NOT NULL,
     checked INTEGER NOT NULL,
     failed INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (user_id, source)
   );
   INSERT INTO calendar_sync SELECT * FROM calendar_sync_old;
   DROP TABLE calendar_sync_old;`,
  `ALTER TABLE boards ADD COLUMN body_editor TEXT NOT NULL DEFAULT 'rich-text' CHECK (body_editor IN ('rich-text', 'rhwp'));
   CREATE TABLE document_versions (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
     user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     saved_at TEXT NOT NULL,
     digest TEXT NOT NULL,
     bytes BLOB NOT NULL
   );
   CREATE INDEX document_versions_card ON document_versions(card_id, id);`,
  (db) => retireDocumentBoards(db),
  `ALTER TABLE summaries ADD COLUMN language TEXT NOT NULL DEFAULT 'ko';`,
  `CREATE TABLE content_translations (
    kind TEXT NOT NULL,
    resource_id INTEGER NOT NULL,
    language TEXT NOT NULL,
    part_hash TEXT NOT NULL,
    text TEXT NOT NULL,
    card_id INTEGER REFERENCES cards(id) ON DELETE CASCADE,
    board_id INTEGER REFERENCES boards(id) ON DELETE CASCADE,
    comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (kind, resource_id, language, part_hash)
  );
  CREATE INDEX content_translations_age ON content_translations(created_at);`,
  `ALTER TABLE content_translations ADD COLUMN label_id INTEGER REFERENCES labels(id) ON DELETE CASCADE;`,
  // 59: groups of people on the team, which the owners of a board put in it at once: who is in the group works on the
  // board. A group says nothing else: who looks after whom is the family tree, and what someone may do their role.
  `CREATE TABLE team_groups (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL
   );
   CREATE TABLE team_group_members (
     group_id INTEGER NOT NULL REFERENCES team_groups(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     PRIMARY KEY (group_id, user_id)
   );
   CREATE INDEX team_group_members_user ON team_group_members(user_id);
   CREATE TABLE board_groups (
     board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     group_id INTEGER NOT NULL REFERENCES team_groups(id) ON DELETE CASCADE,
     PRIMARY KEY (board_id, group_id)
   );
   CREATE INDEX board_groups_group ON board_groups(group_id);`,
  // 60: who only looks at a board: a 보기 전용 member, by name or by a group, sees it and comments, and works on
  // nothing there. SQLite changes a CHECK only by making the table anew.
  `CREATE TABLE board_members_new (
     id INTEGER PRIMARY KEY,
     board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
     org_id INTEGER REFERENCES orgs(id) ON DELETE CASCADE,
     role TEXT NOT NULL DEFAULT 'member',
     CHECK ((user_id IS NULL) <> (org_id IS NULL)),
     CHECK (role IN ('member', 'viewer') OR (role = 'owner' AND user_id IS NOT NULL))
   );
   INSERT INTO board_members_new (id, board_id, user_id, org_id, role) SELECT id, board_id, user_id, org_id, role FROM board_members;
   DROP TABLE board_members;
   ALTER TABLE board_members_new RENAME TO board_members;
   CREATE UNIQUE INDEX board_members_user ON board_members(board_id, user_id) WHERE user_id IS NOT NULL;
   CREATE UNIQUE INDEX board_members_org ON board_members(board_id, org_id) WHERE org_id IS NOT NULL;
   CREATE INDEX board_members_by_user ON board_members(user_id);
   CREATE INDEX board_members_by_org ON board_members(org_id);
   ALTER TABLE board_groups ADD COLUMN role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'viewer'));`,
  // Who logs in with an account of the team elsewhere, by OpenID Connect: by who that provider says they are, which
  // stays when their address changes there.
  `CREATE TABLE user_logins (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     issuer TEXT NOT NULL,
     subject TEXT NOT NULL,
     created_at TEXT NOT NULL,
     UNIQUE (issuer, subject)
   );
   CREATE INDEX user_logins_by_user ON user_logins(user_id);`,
  // Tokens with which other programs use the API as someone, and the addresses that hear of what changes on a board.
  `CREATE TABLE api_tokens (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     token_hash TEXT NOT NULL UNIQUE,
     can_write INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     expires_at INTEGER,
     used_at INTEGER
   );
   CREATE INDEX api_tokens_by_user ON api_tokens(user_id);
   CREATE TABLE webhooks (
     id INTEGER PRIMARY KEY,
     board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     url TEXT NOT NULL,
     secret TEXT NOT NULL,
     events TEXT NOT NULL,
     created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL,
     sent_at INTEGER,
     status INTEGER,
     error TEXT
   );
   CREATE INDEX webhooks_by_board ON webhooks(board_id);`,
  // The 주간업무 form, made for Korean public offices, is a choice of the 슈퍼관리자: off on a new server, and on where
  // there were people already, as they had it.
  `INSERT OR IGNORE INTO settings (key, value) SELECT 'workReport', '1' WHERE EXISTS (SELECT 1 FROM users);`,
  // Who closed the notice of the 슈퍼관리자, and which version of it: one changed since shows again.
  `CREATE TABLE announcement_seen (
     user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     version INTEGER NOT NULL
   );`,
  // Boards of documents, as a wiki: their cards are pages, in a tree of their own beside the subtasks of task boards.
  `ALTER TABLE boards ADD COLUMN kind TEXT NOT NULL DEFAULT 'tasks' CHECK (kind IN ('tasks', 'docs'));
   ALTER TABLE cards ADD COLUMN page_parent_id INTEGER REFERENCES cards(id) ON DELETE SET NULL;
   ALTER TABLE cards ADD COLUMN page_position INTEGER NOT NULL DEFAULT 0;
   CREATE INDEX cards_page_parent ON cards(board_id, page_parent_id, page_position);`,
  // A group may run a board too, as an owner by name does: all its people then put others in and take them out.
  `CREATE TABLE board_groups_new (
     board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     group_id INTEGER NOT NULL REFERENCES team_groups(id) ON DELETE CASCADE,
     role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member', 'viewer')),
     PRIMARY KEY (board_id, group_id)
   );
   INSERT INTO board_groups_new (board_id, group_id, role) SELECT board_id, group_id, role FROM board_groups;
   DROP TABLE board_groups;
   ALTER TABLE board_groups_new RENAME TO board_groups;
   CREATE INDEX board_groups_group ON board_groups(group_id);`,
  // Pages written by many at once: the shared state of the body of a card, as Yjs keeps it, and the changes come in
  // since it was last put together. The body as JSON stays in cards.description for search, the AI and versions.
  // `session` names the state since the body was put in, which a saved body has to come from to be taken.
  `CREATE TABLE card_ydocs (
     card_id INTEGER PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
     session TEXT NOT NULL,
     state BLOB NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE card_yupdates (
     id INTEGER PRIMARY KEY,
     card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
     data BLOB NOT NULL
   );
   CREATE INDEX card_yupdates_card ON card_yupdates(card_id, id);`,
  // Who wrote on a page written by many, by the Yjs clients they wrote from, and the others who wrote a version with
  // the one who began it.
  `CREATE TABLE card_ywriters (
     card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL,
     clients TEXT NOT NULL DEFAULT '[]',
     wrote_at TEXT NOT NULL,
     PRIMARY KEY (card_id, user_id)
   );
   ALTER TABLE card_versions ADD COLUMN writers TEXT NOT NULL DEFAULT '[]';`,
  // The boards someone put among their favorites, which their list shows first.
  `CREATE TABLE board_stars (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL,
     PRIMARY KEY (user_id, board_id)
   );`,
  // The pages of boards of documents that someone put among their favorites, which the tree shows first.
  `CREATE TABLE card_stars (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL,
     PRIMARY KEY (user_id, card_id)
   );`,
  // A board closed when its work is over: kept as it was, to read, and out of everything that asks for work.
  `ALTER TABLE boards ADD COLUMN closed_at TEXT;`,
  // Deleted cards, kept for a while to be put back: all their rows (see server/trash.ts), and the files among them,
  // which stay on the disk until then.
  `CREATE TABLE card_trash (
     id INTEGER PRIMARY KEY,
     board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     card_id INTEGER NOT NULL,
     number INTEGER NOT NULL,
     title TEXT NOT NULL,
     subtasks INTEGER NOT NULL DEFAULT 0,
     deleted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     deleted_at TEXT NOT NULL,
     file_ids TEXT NOT NULL DEFAULT '[]',
     snapshot TEXT NOT NULL
   );
   CREATE INDEX card_trash_board ON card_trash(board_id, id);`,
  // 알림 메일: when each was last sent one.
  `CREATE TABLE notice_mails (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, sent_at TEXT NOT NULL);`,
  // Up to three notices of the 슈퍼관리자 at once, and the notes of a new version as one of them (releaseNotice.ts): the one
  // there was moves in, and who closed it keeps it closed.
  `CREATE TABLE announcements (
     id INTEGER PRIMARY KEY,
     version INTEGER NOT NULL UNIQUE,
     text TEXT NOT NULL,
     level TEXT NOT NULL,
     until TEXT,
     on_login INTEGER NOT NULL DEFAULT 0,
     marquee INTEGER NOT NULL DEFAULT 0,
     at TEXT NOT NULL,
     source TEXT NOT NULL DEFAULT 'person' CHECK (source IN ('person', 'release'))
   );
   INSERT INTO announcements (version, text, level, until, on_login, marquee, at)
     SELECT json_extract(value, '$.version'), json_extract(value, '$.text'), json_extract(value, '$.level'), json_extract(value, '$.until'),
       COALESCE(json_extract(value, '$.onLogin'), 0), COALESCE(json_extract(value, '$.marquee'), 0), json_extract(value, '$.at')
     FROM settings WHERE key = 'announcement' AND json_valid(value) AND json_extract(value, '$.text') IS NOT NULL;
   CREATE TABLE announcement_closed (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     announcement_id INTEGER NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
     version INTEGER NOT NULL,
     PRIMARY KEY (user_id, announcement_id)
   );
   INSERT INTO announcement_closed SELECT s.user_id, a.id, s.version FROM announcement_seen s JOIN announcements a ON a.version = s.version;
   DROP TABLE announcement_seen;
   DELETE FROM settings WHERE key = 'announcement';`,
  // Whether an account's address is known to be its own: by a code mailed to it, or a login server that vouched for it.
  // An SSO login of that address takes over one that is not (accounts.ts). The accounts there were are trusted.
  `ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1;`,
  // Who a board is across servers, given the first time it is moved: moved again, it changes the one it became (boardMove.ts).
  `ALTER TABLE boards ADD COLUMN move_id TEXT;
   CREATE UNIQUE INDEX boards_move_id ON boards (move_id);`,
  // The manual of Mira Task, in a language, as a board of documents that the server writes from docs/manual/ whenever
  // that changes (manual.ts): read by everyone, changed by nobody. Its pages by their names there, so that a page keeps
  // its number, and links to it hold, through every version; and its words as the AI reads them in 도움말 (help.ts).
  `ALTER TABLE boards ADD COLUMN manual TEXT;
   CREATE UNIQUE INDEX boards_manual ON boards (manual);
   CREATE TABLE manual_pages (
     card_id INTEGER PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
     board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     slug TEXT NOT NULL,
     text TEXT NOT NULL DEFAULT '',
     UNIQUE (board_id, slug)
   );`,
  // The tutorial is no more: 도움말 shows where to press on the screen itself (uiWorld.ts). Its 시작하기 boards, made for
  // practice and seen by their owner only, go with it, with what was done of its missions.
  // Who is new is met by 도움말 instead, which opens by itself the first time they log in: not who has been in already.
  `DELETE FROM boards WHERE tutorial_of IS NOT NULL;
   DROP TABLE IF EXISTS missions;
   ALTER TABLE users DROP COLUMN tutorial;
   ALTER TABLE users ADD COLUMN help_seen INTEGER NOT NULL DEFAULT 1;`,
  // 오메가 (omega.ts): every change of the world, one a line, written by the database itself as it happens. Its id is the
  // number of the world after it. Who did it, as the request said, or the AI, or the server. Nothing of before this.
  `CREATE TABLE world_events (
     id INTEGER PRIMARY KEY,
     at TEXT NOT NULL,
     actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     by TEXT NOT NULL CHECK (by IN ('person', 'ai', 'system')),
     kind TEXT NOT NULL,
     action TEXT NOT NULL,
     board_id INTEGER,
     card_id INTEGER,
     card_number INTEGER,
     card_title TEXT,
     user_id INTEGER,
     field TEXT,
     before TEXT,
     after TEXT
   );
   CREATE INDEX world_events_at ON world_events(at);
   CREATE INDEX world_events_card ON world_events(card_id, id);
   INSERT INTO settings (key, value) VALUES ('worldSince', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ON CONFLICT DO NOTHING;`,
  // 미라의 기억 (miraMemory.ts): what each one asked Mira and what she answered, seen by them only, until they forget it.
  // The world they asked in, the board in view, the number of the world then (오메가), and the cards the answer named.
  `CREATE TABLE mira_talks (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     at TEXT NOT NULL,
     world TEXT NOT NULL,
     board_id INTEGER REFERENCES boards(id) ON DELETE SET NULL,
     world_no INTEGER NOT NULL,
     question TEXT NOT NULL,
     answer TEXT NOT NULL,
     cards TEXT NOT NULL DEFAULT '[]'
   );
   CREATE INDEX mira_talks_user ON mira_talks(user_id, id);`,
  // A snapshot of the world a talk was answered from (miraMemory.ts): the hash of the facts Mira was given, with the
  // rights of the one who asked applied, so that the same question of the same world is answered as it was.
  'ALTER TABLE mira_talks ADD COLUMN facts_hash TEXT;',
  // 오라클 (oracle.ts): the words people ask by that the manual does not use, learned from Mira for the page they are
  // of, by the page's name; the questions each was heard in, by their hashes; when it was learned, and when a
  // 슈퍼관리자 took it back, after which it is not learned again.
  `CREATE TABLE oracle_words (
     id INTEGER PRIMARY KEY,
     lang TEXT NOT NULL,
     word TEXT NOT NULL,
     slug TEXT NOT NULL,
     heard TEXT NOT NULL DEFAULT '[]',
     sure REAL NOT NULL,
     first_at TEXT NOT NULL,
     learned_at TEXT,
     refused_at TEXT,
     UNIQUE (lang, word, slug)
   );`,
];

/** Retires RHWP without deleting its original HWPX snapshots. Existing boards become normal task boards. */
export function retireDocumentBoards(db: Db) {
  const cards = db.prepare("SELECT c.id, c.description, c.body_text FROM cards c JOIN boards b ON b.id = c.board_id WHERE b.body_editor = 'rhwp'").all();
  const update = db.prepare('UPDATE cards SET description = ? WHERE id = ?');
  for (const card of cards) {
    if (card.description || !String(card.body_text).trim()) continue;
    const content = String(card.body_text).split(/\r?\n/).map((text) => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) }));
    update.run(JSON.stringify({ type: 'doc', content }), card.id);
  }
  db.exec("UPDATE boards SET body_editor = 'rich-text' WHERE body_editor = 'rhwp'");
}

export function openDb(path: string): Db {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
    // All the data, and the secrets of two-step login: for the account the server runs as only, where the disk keeps rights.
    try {
      chmodSync(dirname(path), 0o700);
    } catch {}
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  installOmega(db);
  return db;
}

/** The version of the schema that this code brings every database up to. */
export const SCHEMA = migrations.length;

/** Whether there is a database at `path` that opening it would change, as it is not up to date with the migrations. */
export function isBehind(path: string): boolean {
  if (!existsSync(path)) return false;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < migrations.length;
  } finally {
    db.close();
  }
}

/** Brings the schema up to date, or up to version `to` in tests. */
export function migrate(db: Db, to = migrations.length) {
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = user_version; v < to; v++) {
    tx(db, () => {
      const step = migrations[v];
      if (typeof step === 'string') db.exec(step);
      else step(db);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

/** Runs a synchronous function in a transaction. */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
