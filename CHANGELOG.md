# Changelog

What changed in each version of Mira Task. A release is made by tagging the version of `package.json`, such as
`v0.2.3`; the part of this file under that version becomes its release notes. [docs/changelog](docs/changelog) has
the same in the other languages of the app, which **Administration → Update** shows; each version written here is
written there too, from 0.2.10 on.

## [Unreleased]

## [0.2.57] - 2026-12-31

- Asked for something Mira Task does not have, **Mira** now says it does not have it and tells you what to use instead, with the manual pages for that. These are features such as a mobile app, video meetings, electronic approval, copying a card, a text size setting or a paid plan. Before, it could show the nearest manual page and answer as if Mira Task had the feature. The features are listed in a table on a new page of the manual's frequently asked questions, and Mira answers from that table.
- Asked by a name the table does not use, such as “How do I duplicate a card?”, **Mira** picks the feature from the table, and the server checks by meaning that it is the nearest one before Mira says Mira Task does not have it. After two such questions, Mira learns the word as another name of that feature and from then on answers by that word alone. These words also appear under **Words Mira learned** in **Administration → AI settings**, with the name of the feature, and can be deleted like the others.

## [0.2.56] - 2026-12-31

- **Mira** now learns words that are not in the manual, such as another name your company uses for a feature. When two questions use such a word, Mira is sure which manual page they are about and the manual search finds the same page, Mira learns the word as a word of that page, and from then on the search finds the page by that word even without the AI. A super administrator sees these words under **Words Mira learned** in **Administration → AI settings** and can **Delete** a wrong one; a deleted word is not learned again.

## [0.2.55] - 2026-12-30

- Asked whether the person who has a card is online now, such as “Is the person on the search card I asked about yesterday online?”, **Mira** now names who has that card and says whether they are online. Before, it could name someone else who was online.
- Asked what is on your calendar on a day, such as “What do I have tomorrow?”, **Mira** now always answers from **My calendar**. Before, it sometimes answered from the manual's page about the calendar instead, made a button on the screen flash and linked manual pages under the answer. Asked how to do something with the calendar, it still answers from the manual.

## [0.2.54] - 2026-12-30

- **Mira** now answers about your calendar, such as “What's on my calendar today?”, “Do I have a meeting tomorrow?” or “Which days are off this month?”. It reads what **My calendar** shows you: your own events, the calendars you connected, the start and due days of your cards, and the days off. It reads only the calendar of the person asking, and tells nobody else's, not even to an administrator. A question about both your calendar and the board is answered with both.
- Asked what you said today, **Mira** now lists your talks of today by when they were, not only those with the word “today” in them. Asked to sum up what you are doing, it names your own cards instead of everyone's.

## [0.2.53] - 2026-12-30

- Asked where the **Trash** is, **Mira** now makes the trash at the bottom of the middle strip flash, as the answer says, instead of the **Board menu**. Asked how to bring back something deleted, it still makes the **Board menu** flash.

## [0.2.52] - 2026-12-30

- **Mira** now reads first the cards that moved lately when a question names no card, such as “What should I keep an eye on?” or “Sum up this board”: those changed or commented on in the last seven days, and those you asked Mira about before today. On a board of many cards it names the few that are alive instead of listing them all. Asked whether there are late cards, cards without anyone or urgent cards, and how to change them, it says both.
- With **Mira's memory** on, asking the same question again shows the answer from before at once when nothing Mira looked at has changed (cards, people, records). If anything has changed, Mira looks again and answers anew.

## [0.2.51] - 2026-12-30

- **Mira** now looks in every part of Mira Task before it answers: the board in view, the manual, the team, what was done lately and your earlier talks with Mira. So a question of two things at once is answered whole, such as “Who has the payment card, and how do I change who has it?” or “Is the person who has this card online now?”. A question of how to do something that the manual does not cover is still answered from the manual only.

## [0.2.50] - 2026-12-30

- **Mira's memory**: Mira now keeps what you asked it and what it answered, so that you can ask again of an earlier talk, such as “What did I ask yesterday?” or “Who has the card I asked about now?”. It answers with what it said then and what the card is now and what changed since, and leaves out talks about boards or cards you may no longer see. Your talks are yours only: not even an administrator sees them. Turn it off, or delete one talk or all of them, in **My account** → **Account settings** → **Mira**; a Super administrator can turn it off for the whole team in **AI settings**.

## [0.2.49] - 2026-12-30

- Mira Task now writes down every change of a card as it happens: who moved it to another column or to done, and who changed its title, due date, person in charge, priority or labels, from what to what; and who was let into a board or out of it. **Mira** answers from this record, so asked who moved a card to done it names the one who did, not the one the card is assigned to. The record begins with this update; of changes before it, Mira says that they are not known.

## [0.2.48] - 2026-12-30

- **Mira** now answers questions about the team, such as who is online now, who is a Super administrator or how many people there are, from what the server knows: only the people you may see, with their roles, and who has Mira Task open, as the green dot by a picture shows. It says it cannot know what someone online is doing, or when someone last came in.
- **Mira** now answers what was done lately, such as “What happened yesterday?” or “Which cards got comments?”, from the record of all the boards you see: who made, commented on, rewrote or deleted a card and when, which cards were done, and the cards with the most comments. The days are those the question names, or else the last 7 days, or the last 30 where those had nothing. Who moved a card to another column is not recorded, and Mira says so.
- Asked on a board who moved a card to done, **Mira** now says that this is not recorded instead of naming who has the card; asked who commented on your cards, it reads the comments of the cards you have.

## [0.2.47] - 2026-12-30

- A card that is done without any label now gets one from the AI too. One done within the last two weeks gets it by itself, as cards moved to done within a minute of being made never got any; older ones get one when a Super administrator presses **Reassign labels** under **AI labels**. Done cards that have labels keep them.

## [0.2.46] - 2026-12-30

- Asked how a **Docs board** is made, **Mira** now answers from the manual page on making boards and makes **New docs board** blink in the board list, not **New page**. That page now says it is for making a Kanban board, a Docs board or a process.

## [0.2.45] - 2026-12-30

- The place **Mira** makes blink is seen at a glance: a thicker ring with a wave going out of it, the place itself lit in green, the rest of the screen dimmed around it for a moment, and a larger arrow, which points from the side in the middle strip and in menus so as not to cover the next item.

## [0.2.44] - 2026-12-30

- When what you ask is done on another screen, **Mira Task** itself now says so above the answer, as “It is not on this screen. It is done on a Kanban board.”, and the AI writes only the steps. Where to start is taken from the manual page Mira found, by a table that joins each page to its place on the screen, and no longer guessed by the AI.
- On the manual page **화면 지도** (map of the screen), each place now links to the pages whose steps start there.
- The **Open … and show me** button goes away once the place blinks on the screen it opened.
- With the chat open, the **My account** menu opens over it and is no longer hidden behind it.

## [0.2.43] - 2026-12-30

- **Mira** knows the map of the screen: which screen each place is on and how to get there. When what you ask is done on another screen, such as making a card while a **Docs board** is open, she says so and offers a button that opens a board of the kind needed and makes the place blink there, the conversation staying. A board with cards is chosen for what is done on a card.
- The manual has a new page, **화면 지도** (map of the screen): every screen, how to get to it and what is on it, written from the same map Mira uses.

## [0.2.42] - 2026-12-30

- **Mira** shows where to click for restoring deleted pages too: the board menu blinks, then **Deleted pages** in it. Where the steps of a manual page begin in the board menu, the item named there blinks after the menu, such as **Export as CSV** or **Board guide**, not the menu alone.

## [0.2.41] - 2026-12-30

- **Mira** is now the conversation at the top of the **Chat** on the strip, always there, instead of a face and a window of her own. With no other chats the Chat button opens her at once; her talk needs no request, does not expire and is kept in the browser. Her answers look like those of a chat with a person, and the pages of the manual she found are links, like a page shared in the chat: they open behind it, the conversation staying. Someone new meets her by herself once, the first time they log in.
- **Mira** shows nearly anywhere on the screen to click: the places of the screen are given to the AI as a world of their own, and a place inside a menu, a dialog or a tab blinks the menu first, then the next place when it is clicked, with an arrow pointing at it. Asked about the work of the board in view, such as what is overdue, she answers from its cards, the ask beside the summary being merged into her.
- The **tutorial** is gone: Mira shows where to click instead. On the update the Get started boards of the tutorial, with what was made on them for practice, are deleted.

## [0.2.40] - 2026-12-30

- **Mira** takes the place of **Help**: her face looks out, half hidden, from behind the edge of the strip above the trash, on the side last pressed, the board's or the right one, so that she also shows where one is. Pressed, she comes out with the tutorial and the questions about Mira Task; the question box stays at the bottom and only the talk scrolls. The Help button in the top bar is gone: the manual is read on its board, and its page about the screen now lists the shortcuts.
- **Mira** shows where to click: told what one wants to do, such as making a board, she makes the place on the screen to begin blink, as the tutorial does, and says to click there. Where only administrators do it, nothing blinks and she says whom to ask.

## [0.2.39] - 2026-12-30

- **Help** says when Mira Task has no such feature, rather than answering with a nearby one: asked to copy a card, about Slack or video calls, it says there is none and then names what comes closest, such as webhooks. The AI judges whether the pages it found do the very thing asked; where a page's title names it, it is taken to be there.

## [0.2.38] - 2026-12-30

- **Help** knows what the one who asks may do: the server tells the AI which of the things asked about they may do, as the manual says by role. A member who cannot create a board is told that administrators do it, and the AI no longer makes up rules such as only a board's owner creating boards; whether someone owns a board it does not guess, as that differs by board.

## [0.2.37] - 2026-12-29

- **Help** reads each question as itself: asked something new after another question, as whether there is chat after asking about weekly reports, it no longer takes it for the one before, and says how it understood the new one. A question that points back, as who may do that, is still read with the one before. It also finds the page for a question more often, as it no longer stops at a chapter of the manual.

## [0.2.36] - 2026-12-29

- **Help** understands questions that name things otherwise than the manual does: asked about DMs, a messenger or Slack, it finds 1:1 chat or webhooks. The AI first reads what the asker wants to do and which pages of the manual's contents do that; the answer still comes from those pages only. Where it read the question so, the answer says how it understood it. Where nothing in the manual does what was asked, Help says so without asking the AI. The notice of whom to ask shows only for what the question is clearly about.

## [0.2.35] - 2026-12-29

- **The Mira Task manual** comes with the server: a read-only docs board, **Mira Task 사용법**, of every feature in 115 short pages with pictures of the screens, in Korean for now. The server writes it when it starts, and again after an update that changes it. Pages keep their numbers, so links to them hold. Nobody changes it, a super administrator neither, and the team's search leaves it out.
- **Help** answers questions about Mira Task from that manual, with the pages it found linked under the answer. Where only administrators do what was asked, it says whom to ask, and where the manual has no answer, it says so. It goes on and off with **Ask about the board** under **Administration → AI settings**. With the AI off, Help shows the contents of the manual and finds pages by their titles.

## [0.2.34] - 2026-12-29

- **Send to another server** in the board menu: an owner of a board who is an administrator puts that board in one file locked with a passphrase, with its pages or cards, comments, version history, attachments and pictures, and an administrator of another Mira Task takes it in under **Administration → Import**, seeing first what is in it and who its people are there (the same email, or whom they choose). Links to the board lead to the board it became. Sent again, it changes the contents of that board and keeps who may see and work on it, so a board such as a manual stays up to date on another server.
- **Clear AI settings** under **Administration → AI settings** lets go of the AI server, token, model and embedding model chosen there at once, back to `.env`, also when that server does not answer or the AI is off.

## [0.2.33] - 2026-12-29

- When **Mail (SMTP)** cannot use a mail server, it says what went wrong instead of asking to check everything: no answer, as when a firewall or a cloud blocks the port; the encryption not matching the port; a port that takes no connection; an address not found; the account or password refused; a certificate not trusted. The test mail says the same.

## [0.2.32] - 2026-12-29

- The **Update** button takes a release only where its tag is signed by a key in `release-signers`, as the version that runs has it, and the key is kept off GitHub: a release put up by someone who got into the GitHub repository is refused, with the reason, and the code that runs stays. Releases are signed from this version on.

## [0.2.31] - 2026-12-29

- In a company network that inspects HTTPS, `./install.sh` no longer stops at "self-signed certificate in certificate chain". In WSL it finds, among the root certificates that Windows trusts, the one that vouches for what the network presents, shows it and, asked, adds it to Linux with sudo; elsewhere it says which root to get and how to add it. Where Node.js does not trust it while the system does, Node.js is given the system's certificates, for the packages, the server and the **Update** button. The check is never turned off.

## [0.2.30] - 2026-12-29

- On macOS and Linux, `./install.sh` gets Node.js 24 from nodejs.org when the computer has no Node.js 24 or later, checks it against the published checksums and keeps it in `.node` of the Mira Task folder. No sudo is needed, so an account without administrator rights gets it too, and the service and the **Update** button use it.

## [0.2.29] - 2026-12-29

- On Linux, `./install-https.sh` opens Mira Task over HTTPS in a company network: it installs Caddy from its own packages (apt, dnf or yum), checks the company's certificate files or a .pfx file, or has one issued automatically, and puts Mira Task behind it. `./install.sh` offers it at the end, and running it again with a new certificate renews it. The README tells where Mira Task runs and how: a Cloudflare tunnel on the internet, and in a company network the company's proxy, Caddy, or plain HTTP.
- Behind Caddy or nginx, on this computer or on another one named in the new `TRUSTED_PROXIES` setting, login limits and the list of sessions go by each person's own address from `X-Forwarded-For`, and no longer count everyone as the proxy.

## [0.2.28] - 2026-12-29

- On a server opened without HTTPS, as by its address in the office network, writing a document page together and sending a chat message work again, and copying a link copies it; the setting for browser notices, which the browser allows only over HTTPS, is not shown there.

## [0.2.27] - 2026-12-29

- A browser no longer opens the page of the version before an update from its cache, which then asked to be reloaded as if a new version had come out: the page is asked of the server each time it is opened.

## [0.2.26] - 2026-12-29

- The server is faster under load: it compiles each database query once and reuses it, so with many people at once it answers about 10–25% more requests, the most where many pages are open and kept up to date.

## [0.2.25] - 2026-12-29

- `npm run perf` measures how fast Mira Task is on your own computer: it starts a server of its own with a team, boards, cards and comments, asks it one request at a time and by many people at once, and removes everything at the end. Run `npm run build` first.

## [0.2.24] - 2026-12-29

- A backup can be restored from the page: under Administration → Backup → Restore a backup the super administrator chooses one and confirms with their password. What there is now is backed up first, and the server restarts to put the backup in place.

## [0.2.23] - 2026-12-29

- A comment can no longer be taken back on a closed board, nor by its writer once they no longer see its card.

## [0.2.22] - 2026-12-29

- An import reaches only the cards still on its board: one moved since to another board is no longer changed by going on with the import, as by its attachments.
- The process of a closed board can no longer be changed, by its owners neither.
- A request to the AI always says which part of the AI it is for, so that a part turned off is never asked.
- A viewer of a board, and anyone on a closed board, can no longer change or delete its labels.
- Turning on two-step login ends the account's other logins, made with the password alone: where admins have to use it, they could otherwise do admin work.
- Someone else's own board opens only to who was given something on it; to anyone else it is not there, not even whose it is.
- A login waiting for the code from the app or for a new password, and a password mailed for one login, end when the password, two-step login or the account changes.
- A file still on its way when its login ends, as when the account is turned off, is not kept.

## [0.2.21] - 2026-12-29

- An account an SSO login takes over also loses the logins elsewhere linked to it before: only the login of whose address it is stays linked.
- A login whose password was being checked while the account was taken over, or its password changed, is refused, and so is a new password set in that while.
- The live updates of a login that has run out stop before the next update, which it is not told.

## [0.2.20] - 2026-12-29

- Logging out shows the login screen at once, not an empty page until the page has loaded anew.
- The screen no longer goes blank when a message comes up as a window closes, as right after making a process.

## [0.2.19] - 2026-12-29

- Someone in from outside, brought into one board, no longer sees the list of processes; anyone else sees the templates, but of what is run only what is on boards they can see.
- The live updates of a login stop as soon as the login ends: logged out from another browser, run out, its API token deleted, or the account turned off.
- An account that joined with an address no code ever showed was theirs, when mail was off, is taken over by the first login by SSO with that address: its password, two-step login, logins, API tokens, password reset links and logins waiting for a code all go, so whoever made it can get in no more, and **Administration → Security and audit log** records it. The account keeps its role, boards and what was written in it. Accounts there were before this version count as confirmed.
- An API token, which may not touch webhooks, can no longer reach them by writing the number of the board another way, such as `+1` or `0x1`: a number in an address is taken only written in digits.
- An update by itself is put off only by what someone logged in changed: requests that fail, of someone not logged in, or that change nothing, such as a login, a logout or reading notices, no longer put it off.
- Wrong passwords are counted before the password is checked, so that many sent at once no longer get past the limit; at most two passwords are worked out at once and a hundred wait, and past that the server asks to try again a little later. Setting up a server already set up is refused at once.
- Uploads under way hold the room they need on the disk, so that several at once can no longer fill it past what is kept free; one that does not say its size holds the most a file may be, and one that goes past the size it said is stopped. What a failed upload held is given back.
- `WEBHOOK_LOCAL=on` in `.env` lets webhooks go to the server's own computer again, such as to n8n run there, which 0.2.18 closed; the metadata address of a cloud machine stays closed.

## [0.2.18] - 2026-12-29

- In **Administration → Security and audit log**, the time of an older entry, written as a full date, no longer runs into the text beside it.
- The address in the links of mails, such as notification mails, is taken only from the logins of a super admin: someone else who can log in can no longer point them at a site of their own by the address their browser sends.
- A webhook can no longer go to the server's own computer, such as localhost, nor to the metadata address of a cloud machine, whether written so or looked up so; the company's own network stays open.

## [0.2.17] - 2026-12-29

- In a table in a body, the line under a row can be dragged to make the row taller or shorter, though never shorter than what it holds; the height is kept, and a double click on the line gives the row its own height back.
- Up to three notices can be up at once. They stack at the top of the screen, urgent, then warning, then info, and each is closed by itself; **Administration → Notice** lists them, each with its own edit.
- **Administration → Update** can put what a new version changed up as an info notice for everyone, for three days, once the new version holds. It is left out when three notices of people are up, and a new notice of a person takes it down.
- **Administration → Update** can update by itself in chosen hours, on a server updated by the button: only once nobody has changed anything for 15 minutes, and a version that went back is not tried again.
- A server that stops waits up to ten seconds for the requests under way to finish.

## [0.2.16] - 2026-12-29

- In a table in a body, the line between two columns can be dragged to make a column wider or narrower, on cards and on pages of a board of documents; the width is kept.

## [0.2.15] - 2026-12-29

- An AI called in a comment and asked how a card stands says first whether it is not started, in progress or done, and then how it goes; a card that is done is not called late for a due date it passed.
- The bar asking to reload no longer shows while a new version is watched because a part of the old page was gone from the server: that too waits until the new version holds. The progress bar shows the step under way with three dots instead of a moving light.

## [0.2.14] - 2026-12-29

- The tab icon is drawn again from the mark on the top bar as it is now, with the board closer over Mira's head.

## [0.2.13] - 2026-12-29

- **Administration → Notice** no longer grows wider with a long notice, which cut off the calendar button of the end time.

## [0.2.12] - 2026-12-29

- **Administration → Update** shows the notes of the version running from the page as it was built, at once: the
  server has a version before GitHub has its release, and a server that asks nothing of GitHub has them too.
- **Administration → Update** follows an update as one progress bar with its steps, from the press of the button
  through the restart and the watched first minute of the new version, with the time gone and the time left.
- The bar that asks to reload the page shows only once the new version holds, at the same moment as the update screen
  says it is done, which no longer has a reload button of its own; and it can be pressed over an open dialog, as can
  the notices.

## [0.2.11] - 2026-12-29

- **Account settings** have a **Sound** tab: a bell when someone asks to talk or mentions you, and for chat messages
  if chosen, with three sounds and a volume. It is chosen on each computer, and rings once for all the tabs open.

## [0.2.10] - 2026-12-28

- After the **Update** button, the first start of the new version is watched: it has to answer as that version within
  three minutes and keep running for one. Otherwise the version before is put back by itself, its code, page and
  packages, and its database where the new version had changed it, and **Administration → Update** says why.
- `./install.sh` names the account with `id -un`, as `USER` is not set where the account is entered otherwise than by
  a login, `sudo` or `su`.
- The READMEs say why Mira Task is simple to run: one process, one SQLite file, one build, the AI apart, and one data
  folder.
- **Administration → Update** shows the release notes in the language of the page. Each release takes them from
  `docs/changelog` in Korean, Japanese, German, French and Spanish; a release without them is shown in English.
- The READMEs give the steps for a Linux server: an account of its own, linger turned on for it, then `./install.sh`
  as that account.

## [0.2.9] - 2026-12-28

- On Linux, `./install.sh` run as an account entered with `sudo -u` or `su` reaches that account's systemd, where linger
  is on, and else says to turn linger on, at the start instead of failing with "Failed to connect to bus". When linger
  is off it warns at the end that the server stops with the last login, as it did seconds after `sudo -iu`.
- **Administration → Update** shows the release notes of the version in use when it is the newest, and the notes show
  **bold** words as bold.
- The on and off switches of **Administration** are as wide as their buttons, not the whole row.

## [0.2.8] - 2026-12-28

- On Linux, `sudo ./install.sh` installs the packages and builds the page as the owner of the folder, who runs the
  service. They were made as root, and the **Update** button then failed on `npm ci` with `EACCES`; running the script
  again puts an earlier install right.
- The READMEs recommend the Node.js install on macOS and Linux, which updates with the **Update** button, and list it
  before Docker.

## [0.2.7] - 2026-12-28

- `install.ps1` offers to install Node.js LTS with winget when Node.js is missing or older than 24, as on many Windows
  computers with Node.js 22, and goes on once it is there.

## [0.2.6] - 2026-12-28

- Windows has install scripts of its own for PowerShell 5.1 and later: `install-docker.ps1` with Docker Desktop and
  `install.ps1` with Node.js, which a Scheduled Task keeps running. The bash scripts did not run in PowerShell, and the
  README's `git clone … && cd` failed there. On Windows the Update screen shows the commands for PowerShell.
- Asking a board about a period, such as last week, this week, yesterday, the last 7 days or this month, works out
  the days and picks out the cards done, due, started or changed in them, of the person asked about. The model then
  only words the answer: a small one counted days badly, and said there was nothing. Card lines also say how long ago
  a card was started or done.

## [0.2.5] - 2026-12-28

- `install-docker.sh` asks for a folder outside Docker that gets a copy of every daily backup (`mira-backups` next to
  `compose.yaml` unless another is given), puts it at `/backup` in the container through `compose.override.yaml`, and
  checks that the container can write there. Before, the backups were only in the volume, which a reset of Docker
  takes away.
- Administration lists Backup, Moving and Import as three tabs under Data, in place of one Backup and moving tab. The
  Import tab points to Moving for bringing in all of another Mira Task server.

## [0.2.4] - 2026-12-28

- A server already in use takes in a move file under Administration → Backup and moving → Bring in from another
  server, for the super administrator with the file's passphrase and their own password. The data that was there is
  backed up first. Before, only a new server took one in, on its first page.
- The move file is made in the background and the page asks after it, so a proxy in front of the server no longer cuts
  off a large one and shows an error, and the window can be closed meanwhile.

## [0.2.3] - 2026-12-28

- `install-docker.sh` finds the login helper of a Docker Desktop installed since the terminal was opened, instead of
  failing with `docker-credential-desktop` not found, and says what to do when the helper is missing. Korean messages
  with a value in them no longer stop the script.

## [0.2.2] - 2026-12-28

- The Update tab asks GitHub when it is opened on a server that has not asked yet, such as one just updated.

## [0.2.1] - 2026-12-28

- The release notes under Administration → Update read as a list, one line to an item, with commands as code, instead
  of the line breaks of CHANGELOG.md.

## [0.2.0] - 2026-12-28

- From 0.1.1, update by hand once: `git pull && ./install.sh`, or `./install-docker.sh` with Docker. After that the
  Update tab tells of the next release, and on a `git clone` installed with `install.sh` its button puts it in place.
- Administration → Update: the server looks for a new release on GitHub twice a day, and the super administrator sees
  it on the gear of the top bar, once as a message, with its release notes. A server installed with `git clone` and
  `install.sh` takes it with a button: a backup, the code of the release, the packages and the page, then the
  service starts the new version, and a step that fails puts the code that runs back. Docker and other installs are
  told the command. `UPDATE_CHECK=off` asks nothing of GitHub; `UPDATE_REPO` and `UPDATE_URL` point elsewhere.
- A new Kanban board, docs board or process is private until made public: who made it works on it, and for a process
  those who do its steps too. Before, it was public. Boards already made stay as they are.
- `install.sh` and `install-docker.sh` speak English, or Korean on a computer set to Korean; `MIRA_LANG` chooses.
- Administration → Calendar sync turns Naver, Google and iCloud on or off one by one; Naver moved there from
  Features. Google and iCloud are on unless turned off. A service turned off takes no new connections, and calendars
  already connected go on.

## [0.1.1] - 2026-12-28

- The source is at https://github.com/snailjh/MiraTask, and the image is `ghcr.io/snailjh/miratask` instead of
  `ghcr.io/snailjh/mira-task`.
- The SMTP password given under Administration › Security and audit log is kept encrypted, with a key in `secrets.key` of the data folder, so that
  it cannot be read from the database or a backup; one kept before is encrypted as the server starts. The key goes
  with neither backups nor moves: on another server, the password is given again.
- Two install scripts. `install.sh` builds Mira Task with Node.js and makes it a service that starts with the
  computer, launchd on macOS and systemd on Linux; `install-docker.sh` builds the image from the folder, or takes the
  released one, and starts it, with `--ollama` for the AI in a container too. Both write `.env` the first time, back
  up before an update and wait until the server answers. `.env.example` lists every setting.
- With Docker, every setting in the `.env` next to `compose.yaml` reaches the server, such as `PUBLIC_URL` and
  `LLM_TOKEN`, which did not; the container keeps its own port, address and data folder whatever `.env` says.
- The link of `reset-password` is on the address of `PUBLIC_URL`, or where the team last logged in from, instead of
  `localhost`, which in Docker had the port of the container.
- The SMTP account that the server sends from can be given under Administration › Security and audit log › Mail (SMTP), without editing `.env`
  or restarting. The server is asked to take it before it is kept, so that a wrong address or password is told and
  changes nothing; a test mail goes to the super administrator. It is used instead of the one in `.env` until it is cleared.
- A login in use goes on: it ends 30 days after it was last used, instead of 30 days after logging in, so that who
  works every day is not logged out once a month.
- Notices do not pile up. When a card is done, the notices about it are done for everyone; one left undone for 60
  days is done, one done 180 days ago is deleted, and the list shows the newest 200 still to be done.
- Notice mail, chosen under Account settings › Appearance where the server sends mail: each weekday at 9 the notices not read since
  the last one, with links to their cards. `PUBLIC_URL` gives the address of the links when it is not where the team
  last logged in from.
- The page comes sooner again: the body editor, and what shows text as it does, load right after the page is up,
  while the board comes; a card opens at once all the same, and only its body waits for it the first time. The first
  file is 0.75 MB instead of 1.5 MB.
- Skip to content, the first stop of Tab, goes past the top bar to the first card of a board.
- A deleted card or page goes to the trash of its board for 30 days, with its subtasks, comments, files and history,
  and comes back as it was from Board menu › Deleted cards (Deleted pages on a board of documents). Who deleted it and the
  board's owners put it back or delete it for good; after 30 days it goes for good with its files. The steps of a
  process are deleted at once, as before.
- The page comes sooner: the words of the other languages are a file each, loaded only for the language chosen;
  KaTeX comes with the first formula drawn; and Administration, Account settings, Help, Team, board members and webhooks come when opened.
  The first file of the page is 1.5 MB instead of 2.5 MB, 475 KB instead of 805 KB compressed.
- The server compresses what it sends to a browser that takes it, the page's own files and its answers, as a server
  without Cloudflare or another proxy in front did not. Not the stream of events nor the AI's answers.
- Notices of the browser, chosen under Account settings › Appearance on each computer: a mention, a card given, a chat asked for or
  a message, while Mira Task is open but not in front, opens what it is about when pressed.
- Errors with a number or a name in them, such as how large a file may be or how many tries are left, are said in the
  language of the page too. The server sends their wording and values beside the message, which stays as it was for
  other programs; and each thing that cannot be found has a sentence of its own.

- A done column shows the cards done in the last two weeks. Those done before wait behind a button at the bottom of
  the column, which says how many there are, so that a board used for a year opens and follows changes as quickly as
  a new one. The column still counts them all; search, reports and the AI still see them, and one opened stays in
  sight.
- A tab left open while a new version was put on the server says so at the top, with a button to reload, when it
  connects to the server again. A part of an old version asked for by such a tab is answered with 404, not with the
  page, which the browser kept for a year under that name.
- A mistake in one part of the page no longer blanks all of it: the card panel and what else is on the right, the
  board, and each window say in their place that they could not be shown, with Try again and Reload, and a window
  can be closed. The rest goes on working.

- Favorites: a star by each board in the list of boards puts it among one's favorites, which come first, under
  Favorites, after one's own board. They are one's own, kept on the server, so on every computer, and go with a board
  that is deleted.
- Paragraphs and headings stand left, in the middle or right, by three buttons among the tools of a body: in the
  cells of a table too, all the cells chosen at once. Text pasted from Hangul keeps how it stands.
- On a page written by many at once, a change made just before the page was closed or reloaded was lost to the
  shared page, though the body saved had it, and came back without it: it is sent as the page goes.
- The list of boards puts each kind under its name: Kanban board, Docs board, Process. What makes a new one is alike for
  all three, New Kanban board, New docs board and New process, each with the icon of its kind and a plus, and a line on what it
  is for.
- Cells copied as text alone, a tab between them, come into a body as a table, as from a remote desktop; into a
  table, they fill its cells from where the cursor is. Tables from Excel and Hangul came in whole already, merged
  cells and all, and a test now keeps them so. A pasted table is as wide as the page, not as its columns were in Excel.
- Cells of a table in a body can be merged and split again, with Merge and Split among the table's tools. When they
  cannot be used yet, they say what to do: drag across the cells to merge, or click in a merged cell to split it.
- The cursor of someone else on a page written by many at once has their picture above it, ringed in their color,
  instead of a flag with their name, so that people are told apart at a glance.
- The lines of a table in a body no longer go away, until the page is scrolled, while someone else writes in it on a
  page written by many at once.
- My tasks no longer lists the pages one wrote on a board of documents among the cards nobody is given: a page is not
  work for someone to do.
- On a page of a board of documents written by many at once, a mention tells the one mentioned who wrote it, not
  whoever's editor saved the page, and a version names all who wrote it together. An answer of the AI keeps its place
  while others write, even in the same line, and one undo takes back the answer alone. If someone changes the line
  of a request, or the body while it is being tidied, the AI stops and says so.
- A group may own a board: put in a board as its owner, everyone in it runs the board as an owner by name does,
  putting people in, changing its columns and guide, and deleting any page of a board of documents. A board keeps one
  who runs it, by name or as such a group with someone in it.
- The server side of writing a page of a board of documents by many at once: the page is kept as Yjs has it, the
  changes each one makes go at once to the others who see the page, over the events Mira already has, and nothing
  anyone wrote at the same time is lost.
- Writing a page of a board of documents together: each one sees the others' words as they type, with their cursor
  and name in their color, and who else has the page open above it. Undo takes back only one's own words. A page
  catches up by itself after a lost line or a hidden tab, and opens again on its own when someone changed it in
  another way, as by an import or the API.
- The window to share a board names the board at its top, with the icon and kind the board list gives it.
- The top bar in groups: search, then Notifications and My calendar, then Team and Administration, then help and one's picture, split by thin
  lines. Logging out is in the menu of one's picture, with the account settings. Every panel it opens has the icon
  of its button before its name. Administration lists its parts down the left in headed groups, each with an icon, as the
  filters of Search are: General, Events, AI, Data and Security, and it opens on Backup and moving when something there needs a look.
- Taking in a space of Confluence as a board of documents: a bookmarklet under Admin → Import reads it from inside a
  page of Confluence, with the login there, so a Confluence only on the company network works too, and saves its
  pages, page tree, comments and attachments in one zip. Put in here, the pages keep their tree and order, their
  author when someone here has that email or name, and when they were last changed; pictures become the attached
  files, links between pages lead to the pages here, information panels become quotes and task lists checklists. A
  trial of three pages first, then the whole space goes into the same board, adding only what is missing.
- Boards of documents, as a wiki for technical and work documents: made from the board picker as a new docs board,
  their cards are pages in a tree that folds, moved by dragging before, into or after another page, or from a menu
  by the keyboard. A page is wide, with where it is above its title, who wrote it and last changed it, a table of
  contents from its headings, the pages under it and the pages that link to it. New pages start blank or from the
  technical or work document template. Anyone on the board writes any page; who made it, or runs the board, deletes
  it, and the pages under it take its place. Pages are no work: nobody is given them, and they are not on My tasks
  nor labelled by the AI. Asking the AI on such a board answers from its pages, naming the page each answer is from.
- A notice for everyone: the super administrator writes it under Administration → Notice, as info, warning or urgent, with an end
  time if they like and on the login page too if they choose. It shows at once as a band under the top bar; each
  person closes it on all their computers, a change shows it again, and an urgent one stays as one line. Who reads
  it in another language translates it with the AI by a button, or at once with automatic translation on. It can
  flow across the band like a ticker, stopping under the mouse and standing still with reduced motion.
- Moving a whole server: the super administrator makes one file of everything under Administration → Backup → Move to another server,
  locked with a passphrase (scrypt, AES-256-GCM), and a new server takes it in from its first page, restarts, and
  everyone logs in as before. `npm run move-out` and `npm run move-in` do the same on the command line.
- Each part of the AI can be turned on or off by itself under Admin → AI: summaries, asking about a board, @@ in
  card text, drawing processes, labels, board guides, agents, weekly work report drafts, translation and similar cards in
  search. What is off is hidden for everyone and stops running by itself; what it wrote stays. The team panel shows
  the groups of each person beside their name.
- A view-only role for boards: people, or whole groups, who see a board and comment, but create, change, move and
  are assigned nothing there. Whoever also works on the board, by name or by another group, keeps working on it.
- Single sign-on with OpenID Connect (Google Workspace, Microsoft Entra, Keycloak, Authentik and others), set up with
  `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`. Accounts are matched by verified email, new people join
  through an invite link, and two-step login set up in Mira Task is still asked for.
- API tokens under My account → Security, read only or read and write, for scripts and other programs; they reach
  the work on boards and cards, not the account or the team. Webhooks for boards, signed with HMAC-SHA256, for cards
  created, changed, moved and deleted and for comments. See docs/API.md.
- Import from Trello (the board's JSON export: lists, cards, descriptions, checklists, labels, due dates, comments) and
  from CSV files (Asana, Notion, Excel and the like, with Korean or English column names, UTF-8 or EUC-KR), with a
  preview that says which column each list or status goes to. Any board exports as CSV from its menu, and that file
  imports again as it is.
- The weekly work report form, made for Korean public offices, is now a feature that the super administrator turns on
  under Admin → Features. It is off on a new server and stays on on a server that already had it.
- The super administrator can delete an AI agent, with its comments, when it made nothing else; otherwise it is deactivated.
- Korean public holidays and Naver calendar sync are features too, on a server set up in Korean and off on one set
  up in another language. Without the holidays, only weekends and the company's own days off are free in calendars
  and plans.
- The AI writes labels, board guides and the answers of AI agents in the language of the team (Administration → AI),
  the language the server was set up in; each person's summaries, chat and writing help were already in their own.
- An `ollama` profile in `compose.yaml` runs the AI in Docker with Ollama, and downloads Gemma 4 E4B and bge-m3.
  Ollama's embedding model is no longer offered as a chat model.

## [0.1.0] - 2026-12-20

The first version for others to install.

- Boards with columns, labels, priorities, dates, subtasks, comments, attachments, mentions, body history and PDF
  export; a personal board for everyone.
- Processes made from templates, with a flow chart, a Gantt chart and delay tracking.
- A calendar with card dates and synced Google, Naver and iCloud calendars; weekly reports.
- Roles by who invited whom, public and private boards, groups that bring their people into private boards, and
  external guests limited to one board.
- Two-step login, optional email verification, login rate limits and an audit log.
- An optional local AI through any OpenAI-compatible server: `@@` writing, tidying a card body, board summaries and
  chat, AI agents in comments, automatic labels, search by meaning and translation. A new server starts with the AI off
  when no AI server answers.
- Six languages: Korean, English, Japanese, German, French and Spanish.
- Daily backups, and a backup before an upgrade changes the database.
- A Docker image for amd64 and arm64.
