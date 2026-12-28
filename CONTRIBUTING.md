# Contributing to Mira Task

Thank you for helping. This page says how the code is laid out and what a change needs before it can be merged.

## Getting started

Node.js 24 or later. Google Chrome only for the browser tests.

```sh
npm install
npm run dev     # the server and the page at http://localhost:5173, reloading on save
```

No AI server is needed: every feature except the AI ones works without it. To try those, run
[LM Studio](https://lmstudio.ai) with a chat model and set `LLM_URL` if it is not on `localhost:1234`.

## Before you open a pull request

```sh
npm run typecheck
npm test                 # API and unit tests, with no AI
npm run locales:check    # every Korean string on the page has its five translations
npm run e2e -- <names>   # the browser tests of what you changed (e2e/tests/<name>.mjs)
```

Add a test for what you change: an API test in `test/` for the server, a browser test in `e2e/tests/` for the page.
Keep a pull request to one change, and say in it what it is for.

## How the code is laid out

- `server/`: the API and the database (SQLite through `node:sqlite`).
  - `app.ts` sets up the middleware and the order of the routes; the routes are in `server/routes/`, by area.
  - **Who may see and change what is all in `server/access.ts`.** A new route reads its rows through the functions
    there (`boardRow`, `cardRow`, `openBoardRow` and the like), never with its own checks.
  - The schema changes only by adding an entry at the end of `migrations` in `server/db.ts`. Never edit one that has
    shipped: servers that already ran it will not run it again. Keep the row types in `server/rows.ts` in step;
    `test/rows.test.ts` checks them against the tables.
- `web/`: the React page. `web/src/livenote/` holds the `@@` commands, prompts and charts.
- `shared/`: types and logic used by both. Everything the AI is told is worded in `shared/aiText.ts`.
- `e2e/`: browser tests, each with a fresh server and empty data; a fake model (`e2e/fake-llm.mjs`) answers the AI.

## Text and languages

The page is written in Korean, which is also the key of every translation. Write the text of the page in `tr("…")`
in Korean and add a row to `web/src/locales/messages.tsv` with the English, Japanese, German, French and Spanish
(tab-separated, placeholders such as `{0}` kept), then run `npm run locales` to rebuild the catalog.

Write whole sentences with placeholders, such as `tr("{0}님이 {1} 수정", …)`, rather than joining pieces: word order
differs between languages, and pieces cannot be translated well.

Prompts for the model stay in Korean, in `shared/aiText.ts` and next to each feature.

## Style

- TypeScript throughout, run directly by Node.js; no build step for the server.
- Comments say what something is or why it is so, in plain English, not what the next line does.
- Match the code around you: names, the size of functions, how errors are told (`fail(status, message)`).

## Your contribution

Mira Task is offered under the AGPL-3.0 and, to others, under commercial licenses. So that both stay possible, by
opening a pull request you agree that:

- you wrote the contribution, or have the right to give it, and it does not include code under terms that forbid this;
- you give Mira Soft a perpetual, worldwide, non-exclusive, royalty-free and irrevocable license to use, change and
  distribute your contribution, and to license it to others under any terms, including the AGPL-3.0 and commercial
  licenses;
- your contribution is also available to everyone under the AGPL-3.0.

You keep the copyright of what you wrote. Say so in the pull request if you cannot agree, before any work is merged.

## Reporting problems

Open an issue with what you did, what you expected and what happened instead. For a security problem, do not open a
public issue; write to the maintainer privately.
