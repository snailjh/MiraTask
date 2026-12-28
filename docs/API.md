# Mira Task API

Other programs, such as scripts, CI jobs and chat bots, can read and change boards and cards through the same HTTP
API that the web page uses, and hear of changes through webhooks.

The API is part of the 0.x releases: it may still change between minor versions, and [CHANGELOG.md](../CHANGELOG.md)
says when it does. The TypeScript types of every answer are in [shared/types.ts](../shared/types.ts).

## Authentication

Make a token under **My account → Security → API tokens**, and send it with each request:

```sh
curl -H "Authorization: Bearer mira_…" https://tasks.example.com/api/boards
```

- A token acts as the person who made it, with their permissions: it sees the boards they see, and changes what they
  may change.
- A **read only** token may only send `GET`. A **read and write** token may also create, change, move and delete.
- A token may only be used for the work on boards and cards, and to read the team: `boards`, `cards`, `columns`,
  `labels`, `comments`, `versions`, `notices`, `processes`, `files`, `search`, `report-notes`, `report-items`,
  `card-notes`, and `GET` on `me`, `users`, `groups`, `holidays`, `images` and `calendar`. It cannot change the
  account, the team, the server, or webhooks, nor make more tokens: the answer is `403`.
- Tokens expire after 30 days, 90 days or a year, or never, as chosen. A deleted or expired token, or one of a
  deactivated person, gets `401`. Only a hash of the token is stored, so it is shown once, when it is made.

## Requests and answers

Bodies are JSON (`Content-Type: application/json`), up to 1 MB. Errors come with a status and a message meant for
people, in Korean:

```json
{ "error": "읽기 전용 API 토큰입니다. 읽기와 쓰기 토큰을 만들어 주세요." }
```

A message with a number or a name in it also has its wording, with `{0}` where the value goes, and the values, for
whoever shows it in another language:

```json
{ "error": "파일은 100MB까지 올릴 수 있습니다.", "template": "파일은 {0}MB까지 올릴 수 있습니다.", "values": { "0": 100 } }
```

Answers are compressed with gzip for a client that sends `Accept-Encoding: gzip`.

| Status | Meaning |
|---|---|
| `400` | The body is not valid |
| `401` | No token, or a wrong or expired one |
| `403` | Not allowed: by the person's permissions, or with a token |
| `404` | Not there, or not seen by this person |
| `409` | It conflicts with what there is, such as a card that waits for unfinished work |

## Common endpoints

| Method and path | What it does |
|---|---|
| `GET /api/me` | The person the token is for |
| `GET /api/users` | The people on the team that this person may see |
| `GET /api/boards` | The boards this person sees, with card counts (`BoardItem[]`) |
| `GET /api/boards/:id` | A board with its columns, labels and cards (`BoardDetail`) |
| `GET /api/boards/:id/export.csv` | The board's cards as CSV with a UTF-8 BOM; `?lang=en` for English column names |
| `POST /api/boards/:id/cards` | A new card: `{ "columnId": 1, "title": "…" }` plus any card field below |
| `GET /api/cards/:id` | A card with its body and comments (`CardDetail`) |
| `PATCH /api/cards/:id` | Changes card fields |
| `POST /api/cards/:id/move` | Moves a card to a column: `{ "columnId": 2, "afterId": null, "beforeId": null }` |
| `POST /api/cards/:id/board` | Moves a card to another board: `{ "boardId": 3 }` |
| `DELETE /api/cards/:id` | Deletes a card: it goes to the trash of its board for 30 days, with its subtasks, comments and files. A step of a process is deleted for good |
| `GET /api/boards/:id/trash` | The board's deleted cards (`TrashItem[]`), the latest first |
| `POST /api/trash/:id/restore` | Puts a deleted card back as it was: `{ "cardId": 9, "number": 4 }`. Who deleted it, the board's owners and a 슈퍼관리자 may |
| `DELETE /api/trash/:id` | Deletes a card in the trash for good, with its files |
| `POST /api/cards/:id/comments` | Adds a comment: `{ "body": "…" }`; `@name` mentions people |
| `DELETE /api/comments/:id` | Deletes one's own comment |
| `POST /api/boards/:id/labels` | A new label: `{ "name": "bug", "color": "red" }` |
| `GET /api/search?q=…` | Cards whose title, body or comments have the words, at most 30 |

Card fields for `POST` and `PATCH`:

| Field | Type |
|---|---|
| `title` | string, up to 300 characters |
| `description` | a rich-text document, or `null` (see below) |
| `priority` | `low`, `medium`, `high` or `urgent` |
| `startDate`, `dueDate` | `YYYY-MM-DD`, or `null` |
| `assigneeId` | a user id, or `null`; someone who works on the board |
| `labelIds` | ids of the board's labels |
| `parentId` | the card it is a subtask of, or `null` |

A card's `description` is a ProseMirror document:

```json
{ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Hello" }] }] }
```

An example: make a card in the first column of board 1, then comment on it.

```sh
TOKEN=mira_…
BASE=https://tasks.example.com/api
COLUMN=$(curl -s -H "Authorization: Bearer $TOKEN" $BASE/boards/1 | jq '.columns[0].id')
CARD=$(curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"columnId\": $COLUMN, \"title\": \"Release 1.2\", \"dueDate\": \"2027-01-15\"}" $BASE/boards/1/cards | jq .id)
curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"body": "Build passed"}' $BASE/cards/$CARD/comments
```

## Webhooks

A board's owners who are administrators add webhooks under the board menu → **Webhooks**: an address, and what to
tell it of. Mira Task then sends a `POST` with JSON to that address when it happens on the board:

| Event | When |
|---|---|
| `card.created` | A card is made, moved in from another board (then with `from.board`), or put back from the trash (then with `restored: true`) |
| `card.updated` | A card's fields change; `changes` names them |
| `card.moved` | A card goes to another column (with `from.column`), or to another board (with `to.board`) |
| `card.deleted` | A card is deleted; the card is as it was |
| `comment.created` | A comment is added; `comment` has its `id` and `body` |
| `ping` | **Send test** in the webhooks window |

```json
{
  "id": "6f1c…",
  "event": "card.moved",
  "at": "2026-12-20T09:30:00.000Z",
  "board": { "id": 1, "name": "Website" },
  "card": {
    "id": 42, "number": 7, "title": "Release 1.2", "url": "https://tasks.example.com/b/1/7", "parentId": null,
    "column": { "id": 2, "name": "In progress", "stage": "doing" },
    "assignee": { "id": 3, "name": "Sam Park" },
    "priority": "high", "startDate": "2026-12-18", "dueDate": "2027-01-15", "doneDate": null,
    "labels": ["release"]
  },
  "from": { "column": { "id": 1, "name": "To do" } },
  "actor": { "id": 3, "name": "Sam Park" }
}
```

Each request has these headers:

| Header | Value |
|---|---|
| `X-Mira-Event` | The event, as in the body |
| `X-Mira-Delivery` | The `id` of this delivery, the same in its retries |
| `X-Mira-Signature` | `sha256=` and the HMAC-SHA256 of the raw body, keyed with the webhook's secret |

The secret is shown once, when the webhook is made. Check the signature before trusting a request:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function isFromMira(rawBody, header, secret) {
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`);
  const given = Buffer.from(header ?? '');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```

Deliveries to one webhook go one at a time, in order. An address that does not answer within 10 seconds, or answers
`429` or `5xx`, is tried again after 10 seconds and after a minute, and then let be. Redirects are not followed. The
webhooks window shows when each was last sent and what came back. What is done on the page, through the API, or by
an AI agent answering in comments is sent; cards that repeating schedules and processes make by themselves are not.
