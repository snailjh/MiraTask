# Mira Task

English · [한국어](README.ko.md)

A self-hosted task board for small teams, **with a local AI built in**. The AI runs on your own machine, through
LM Studio or Ollama, so cards, comments and files never go to an outside service, and nothing is charged per seat or
per token. It writes in cards, tidies them, summarizes boards, answers questions about them, labels cards and keeps a
guide for each board, in the language of your team.

Boards, processes with Gantt charts, a calendar, weekly reports, an API and imports from Jira, Trello and CSV work with
or without the AI.

Mira Task runs as one Node.js process on one computer. Everything except attachments and profile pictures lives in a
single SQLite file, so a backup is a copy of one folder.

![A board with its task overview](docs/screenshots/board.png)

## Features

- **Boards and cards**: columns, labels, priorities, start and due dates, subtasks, comments, attachments, mentions,
  version history of every card body, and PDF export.
- **My work**: everyone has a personal board that also shows what was given to them on other boards.
- **Processes**: reusable templates of steps that become a board or a card with subtasks, with a flow chart, a Gantt
  chart and delay tracking.
- **Calendar**: card dates next to your own events; Google, Naver and iCloud calendars can be synced in.
- **Weekly reports**: a table of the week's work per person, with AI drafts if a model is connected.
- **Search** by words, and by meaning when an embedding model is available.
- **Team and permissions**: super administrator, administrators and members, linked by who invited whom; public and
  private boards, new ones private until made public; groups that bring their people into private boards; view-only people and groups, who see and comment;
  external guests limited to one board.
- **API**: personal API tokens, read only or read and write, and signed webhooks for card changes; see
  [docs/API.md](docs/API.md).
- **Security**: single sign-on with OpenID Connect, two-step login with an authenticator app, optional email verification, login rate limits, sessions
  per device and an audit log.
- **Six languages**: Korean, English, Japanese, German, French and Spanish, per account.
- **Import** from Jira (by a bookmarklet, for Jira servers that only your browser can reach), Trello and CSV, and
  CSV export of any board.

### Local AI

Made for a small model on an ordinary computer: Gemma 4 E4B (`google/gemma-4-e4b` in LM Studio, `gemma4:e4b` in
Ollama) answers in seconds on a laptop, and a larger model on another computer of the network is one setting away.
Point Mira Task at [LM Studio](https://lmstudio.ai), [Ollama](https://ollama.com) or any OpenAI-compatible server,
and it adds:

- `@@` in a card body: write, make checklists, Mermaid diagrams or charts in place.
- One click to tidy a card body into headings, tables and charts without changing its facts.
- A summary of each board and of your own work, and a chat that answers questions about the board.
- AI agents you can mention in comments, automatic labels, a guide for each board written from its cards, search by
  meaning, and translation of cards and comments.

Each person gets answers in the language they chose; what the whole team reads, such as labels and guides, is written
in the language of the team, which the super administrator chooses. Without a model every other feature works as
usual. A new server checks for an AI server when its first account is made and leaves the AI off if none answers;
turn it on later under **Administration → AI**.

### Made in Korea, optional elsewhere

Korean public holidays and the weekly work report form of Korean public offices are features under **Administration →
Features**, and Naver, Google and iCloud calendar sync are turned on or off one by one under **Administration →
Calendar sync**. A server set up in Korean starts with the holidays and Naver on; a server set up in another language
starts with both of those off. Google and iCloud are on unless turned off, and the weekly work report form is off until
turned on. A calendar service turned off takes no new connections; calendars already connected go on syncing.

| Card | Team and groups |
|---|---|
| ![A card with its body, subtasks and comments](docs/screenshots/card.png) | ![The team, by who invited whom, and groups](docs/screenshots/groups.png) |

## A simple architecture

- **One server process.** Node.js runs the API and serves the page.
- **One SQLite database.** There is no database server to install, run or upgrade.
- **The frontend and the backend ship together.** One version, one folder, one build.
- **Only the AI runs apart**, in LM Studio or Ollama, on this computer or another one with a GPU.
- **Everything is in the data folder**, so backups, restores and moves start from it.

This is why installing, updating, recovering and moving a server stay simple. Installing is one script. Updating is
one button: it backs up, puts the release in place, starts it and checks that it answers, and goes back by itself when
it does not, close to what a hosted service does for you. Recovering is putting a backup back. Moving is one locked
file taken in by the new server.

The aim is simple features for the people who use it, and a simple structure for the people who run it.

## Quick start

Two ways, with a script for each that asks the few things it needs, writes `.env` the first time and waits until the
server answers. Run either again to update: `git pull` first, and it makes a backup before the new version starts.

Node.js is the way we recommend on macOS and Linux: the server then updates itself with the **Update** button in the
app, and Docker needs the script run again for each version. Docker suits a computer that should not get Node.js, or
one that runs its other services in Docker.

```sh
git clone https://github.com/snailjh/MiraTask.git && cd MiraTask
./install.sh            # with Node.js 24 or later, as a service (recommended)
./install-docker.sh     # or with Docker
```

On Windows, in PowerShell, one command to a line (Windows PowerShell 5.1 has no `&&`). `-ExecutionPolicy Bypass`
lets the script run where running scripts is turned off, for this one run only:

```powershell
git clone https://github.com/snailjh/MiraTask.git
cd MiraTask
powershell -ExecutionPolicy Bypass -File .\install.ps1          # with Node.js 24 or later, kept running
powershell -ExecutionPolicy Bypass -File .\install-docker.ps1   # or with Docker Desktop
```

`install.ps1` and `install-docker.ps1` do what the two `.sh` scripts do and take `-Yes`, `-Help` and the like
instead of `-y` and `--help`.

The scripts speak Korean on a computer set to Korean and English elsewhere; `MIRA_LANG=en` or `MIRA_LANG=ko` chooses.

### Node.js

`./install.sh` checks for Node.js 24 or later, installs the packages, builds the page and registers a service that
starts the server with the computer and again if it stops. Without Node.js 24 or later, it gets Node.js 24 for this
computer from nodejs.org (about 50 MB, checked against the checksums published with it) and keeps it in `.node` in this
folder: no sudo is needed, and the service and the **Update** button use it from there. The service is launchd on
macOS, systemd on Linux (a user service, or a system one run as the folder's owner when run as root).

In a company network that inspects HTTPS, curl and Node.js may not trust what answers for nodejs.org and the npm
registry ("self-signed certificate in certificate chain"). In WSL, the script then looks among the root certificates
that Windows trusts for the one that vouches for what the network presented, shows it and, asked, adds it to the
certificates of Linux with sudo. Elsewhere it says which root to get from the company's IT and how to add it. Where
the system trusts the root but Node.js does not, it gives Node.js the system's certificates in
`NODE_EXTRA_CA_CERTS`, for the packages and in the service. It never turns the check off: `curl --insecure` would let
anyone on the way swap the Node.js downloaded, together with its checksums. It asks for the port and whether other computers may connect
directly; `-y` takes the defaults, `--no-service` only builds, and `--uninstall` removes the service and keeps the data.
Settings go in `.env` in this folder, the data in `./data`, the log in `./logs` (on Linux: `journalctl`).

On a Linux server, run it as an account of its own without sudo rights, such as `mira`:

1. An administrator makes the account. Node.js need not be there: `./install.sh` gets it into `.node` of the folder.
   One for every account, from the distribution's packages or NodeSource, is used instead where it is 24 or later;
   one put in with nvm is only its owner's.
2. An administrator turns on linger for it, once. A user service otherwise runs only while the account is logged in;
   with linger it starts at boot and stays on after logout. Entered with `sudo -u` or `su`, the account reaches its
   systemd only with linger on, and the script says so if it is not.
3. As that account, `git clone` and `./install.sh`. The **Update** button then updates it.

```sh
sudo useradd -m -s /bin/bash mira     # 1. no sudo rights
sudo loginctl enable-linger mira      # 2.
sudo -iu mira                         # 3. as mira
git clone https://github.com/snailjh/MiraTask.git && cd MiraTask
./install.sh
```

On Windows, `.\install.ps1` does the same with Task Scheduler. Without Node.js 24 or later, it offers to install
Node.js LTS with winget (`winget install -e --id OpenJS.NodeJS.LTS`, or `winget upgrade` for one that winget put in
before), and goes on with it; with nvm-windows, `nvm install 24` and `nvm use 24` instead. A task that starts at logon runs
`scripts\run-windows.ps1`, which starts the server again whenever it stops and writes `logs\server.log`. The server
stops while the packages are installed, as Windows keeps the files of a running program locked. `-NoService` only
builds, and `-Uninstall` removes the task, stops the server and keeps the data. The **Update** button is not used on
Windows: `git pull` and run `.\install.ps1` again. If other computers cannot connect, allow the port in Windows
Firewall.

By hand:

```sh
npm ci
npm run build
npm start
```

Open `http://localhost:4000`. The data goes to `./data`. The server takes connections only from this computer unless
`HOST=0.0.0.0`.

### Docker

`./install-docker.sh` checks Docker and Docker Compose 2.24 or later, builds the image from this folder and starts it.
`--image` takes the released image from the GitHub Container Registry instead, as does the script in a folder with
only [compose.yaml](compose.yaml). The same by hand:

```sh
docker compose up -d --build    # build this folder
docker compose up -d            # or the released image
```

To run the AI in Docker too, with Ollama, use `./install-docker.sh --ollama`, or put this in the `.env` next to
`compose.yaml`. The first start downloads Gemma 4 E4B and bge-m3, about 10 GB:

```sh
COMPOSE_PROFILES=ollama
LLM_URL=http://ollama:11434/v1
EMBED_MODEL=bge-m3
```

On Linux with an NVIDIA GPU, uncomment `deploy` under `ollama` in `compose.yaml`. On a Mac, Docker has no GPU: install
LM Studio or Ollama on the Mac itself and keep the default `LLM_URL`, which is the Mac as seen from the container
(`localhost` there would be the container itself).

Open `http://<server>:4000`. The data is kept in the `mira-data` volume. Every setting in the `.env` next to
`compose.yaml` reaches the server (see [Configuration](#configuration) and [.env.example](.env.example)), except
`PORT`, `HOST` and `DATA_DIR`, which the container keeps; `MIRA_PORT` changes the port and `MIRA_VERSION=0.2.40` pins
the released version.

The volume lives inside Docker, and resetting Docker Desktop, `colima delete` or `docker compose down -v` takes it
away with the backups in it. So `./install-docker.sh` asks for a folder of this computer that gets a copy of every
daily backup: `mira-backups` next to `compose.yaml` unless another is given, better on an external disk or a NAS, and
`-` for none. It writes `MIRA_BACKUP_HOST` and `BACKUP_DIR=/backup` to `.env` and a `compose.override.yaml` that puts
the folder at `/backup` in the container, then checks that the container can write there. Docker Desktop shares
`/Users` and `/Volumes`; Colima shares only the home folder unless started with `--mount`. To change the folder, edit
`MIRA_BACKUP_HOST` in `.env` and run the script again; empty, the copy outside Docker stops.

### First steps

1. Create the first account right after starting the server: **the first account becomes the super administrator**.
2. Invite people from **Team** (top right). Each invite link works once, for one person, for three days. Make links
   from an address your team can reach, not `localhost`.

## Setting up the AI

1. Start LM Studio or Ollama (or another OpenAI-compatible server) on a computer the server can reach, with a chat
   model such as Gemma 4 E4B. In LM Studio, load it and start its server; Ollama serves at
   `http://localhost:11434/v1` (`ollama pull gemma4:e4b`).
2. For search by meaning and similar labels, also get the embedding model **bge-m3** (GGUF in LM Studio,
   `ollama pull bge-m3`). If its name is not `text-embedding-bge-m3`, set `EMBED_MODEL` (`bge-m3` for Ollama), or
   choose it under **Administration → AI**.
3. The super administrator picks the server, the chat model, the embedding model and the language of the team under
   **Administration → AI**.
   Everyone uses the same model.
   **Clear AI settings** there lets go of the server, token and models chosen, back to `.env`, without asking any
   server first, also with the AI off.

The AI comes on only where it can answer: at first setup, and when it is turned on under **Administration → AI**, the
server checks that the AI server answers and has a chat model; an embedding model alone is not enough. Without the
embedding model, search by meaning starts off.

Prompts are sized for a 131,072-token context; raise the model's context length in LM Studio to match. The admin
screen shows the context actually loaded.

## Where it runs: HTTPS

Mira Task itself answers over plain HTTP. On its own computer, or for a try in the office, that is enough. Opened over
HTTP from another computer, though, the page gets nothing that browsers keep for HTTPS: desktop notices are not
offered, and passwords and cookies cross the network where anyone on it can read them. For a team, put HTTPS in
front of it, in one of these ways.

### On the internet: a Cloudflare tunnel

For a server that people reach from anywhere. `cloudflared` on the server connects out to Cloudflare, which serves
your domain with its own certificate and hands each request to Mira Task. No port is opened and there is no
certificate to keep. Keep `HOST=127.0.0.1`, make a tunnel in Cloudflare Zero Trust that sends the domain to
`http://localhost:4000`, and set `PUBLIC_URL=https://task.example.com`. Mira Task takes the visitor's address from
`CF-Connecting-IP`. Cloudflare waits 100 seconds for an answer and, on the free plan, takes uploads up to 100 MB, the
same limit Mira Task has for one file. A larger moving file goes in from the command line (see
[Moving to another server](#moving-to-another-server)).

### In the network of a company

1. **Behind the company's proxy.** Where the company already has a reverse proxy or load balancer that holds its
   certificate (nginx, Apache, F5, IIS and the like), have it pass requests on to Mira Task. Set `HOST=0.0.0.0`, set
   `TRUSTED_PROXIES` to the proxy's address, let only that address through the firewall to the port, and set
   `PUBLIC_URL`.
2. **Caddy on the same server.** On Linux, `./install-https.sh` sets it up, as below. `./install.sh` offers it at the
   end.
3. **Plain HTTP,** at `http://<server>:4000`, for a try or a small team on a network you trust. Everything works,
   from copying links to writing a page together, but desktop notices are not offered and what is sent can be read on
   the network.

Whatever proxy is in front, it has to:

- send `X-Forwarded-For` and `X-Forwarded-Proto: https`, and pass `Host` unchanged;
- not buffer answers, since the page gets its changes over one long answer from `/api/events` (Server-Sent Events,
  with a ping every 25 seconds);
- take uploads of 100 MB.

nginx, for example:

```nginx
server {
    listen 443 ssl;
    server_name task.example.com;
    ssl_certificate     /etc/nginx/certs/fullchain.pem;   # the server's certificate, then the intermediates
    ssl_certificate_key /etc/nginx/certs/privkey.pem;
    client_max_body_size 100m;

    location / {
        proxy_pass http://10.0.0.20:4000;                 # Mira Task, with TRUSTED_PROXIES naming this proxy
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
server {
    listen 80;
    server_name task.example.com;
    return 301 https://$host$request_uri;
}
```

### Caddy with install-https.sh

[Caddy](https://caddyserver.com) is a web server that does HTTPS with little configuration. It sends the forwarded
headers and streams `/api/events` by itself. `./install-https.sh`, in this folder on Linux:

1. installs Caddy from its official packages: apt on Debian and Ubuntu, dnf or yum on Fedora, RHEL, Rocky Linux and
   AlmaLinux;
2. checks the certificate: that the key belongs to it, that it is for the domain and has not expired, and that the
   intermediates are there. It puts the server's own certificate first and copies both files to `/etc/caddy/certs`,
   readable only by Caddy;
3. writes a block for this server in `/etc/caddy/Caddyfile`. A Caddyfile of your own keeps what it has, gets the block
   after it, and is copied first to `Caddyfile.before-mira-<time>`;
4. opens ports 80 and 443 in firewalld or ufw, where one is on;
5. sets `HOST=127.0.0.1` (asking first) and `PUBLIC_URL` in `.env`, then checks that the page answers over HTTPS.

It stops before changing anything if another program is listening on port 80 or 443. Steps that need an
administrator are done with sudo.

```sh
./install-https.sh --domain task.example.com --cert fullchain.pem --key privkey.pem
./install-https.sh --domain task.example.com --pfx company.pfx     # one .pfx or .p12 file, as for IIS
./install-https.sh --domain task.example.com --auto                # Let's Encrypt, renewed by Caddy
```

Without options it asks. When a new certificate comes, run the same command with the new files: Caddy reloads
without stopping, and Mira Task keeps running. `--auto` needs the domain to reach this server from the internet on
ports 80 and 443, which is rare inside a company.

By hand, on other systems, the Caddyfile is:

```
task.example.com {
    tls /etc/caddy/certs/fullchain.pem /etc/caddy/certs/privkey.pem
    reverse_proxy 127.0.0.1:4000
}
```

### Certificates

- **Which certificate.** One from a public certificate authority, often the company's wildcard certificate, is trusted
  everywhere. One from the company's own authority, such as Active Directory Certificate Services, is trusted on
  computers that have its root certificate, which company PCs usually do. A self-signed certificate warns everyone and
  is not worth it.
- **Shorter every year.** Public certificates may last at most 200 days from March 2026, 100 days from March 2027 and
  47 days from March 2029, so renewing by hand comes several times a year. Certificates of a company's own authority
  are not bound by this. Automatic renewal without opening the server to the internet goes through DNS (the DNS-01
  challenge): that needs a domain in a public DNS whose records the server may change through an API, and a Caddy
  built with that DNS provider's plugin, or certbot or acme.sh with one.
- **A .pfx file** holds the certificate and the key together. `./install-https.sh --pfx` unpacks it; by hand:

  ```sh
  openssl pkcs12 -in company.pfx -nokeys -out fullchain.pem          # add -legacy for files from old Windows
  openssl pkcs12 -in company.pfx -nocerts -nodes -out privkey.pem
  chmod 600 privkey.pem
  ```

- **The intermediates.** A certificate file with only the server's own certificate opens in desktop browsers, which
  fetch the rest, but not on phones and in some programs. Put the intermediates the authority gives after it in
  `fullchain.pem`.
- **After a new certificate,** reload the proxy: `sudo systemctl reload caddy`, or `sudo nginx -s reload`.
- **When it expires:**

  ```sh
  openssl s_client -connect task.example.com:443 -servername task.example.com </dev/null 2>/dev/null | openssl x509 -noout -enddate
  ```

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `4000` | Port of the server |
| `HOST` | `127.0.0.1` (Docker: `0.0.0.0`) | Address to listen on. Use `0.0.0.0` to accept connections from other computers |
| `DATA_DIR` | `./data` (Docker: `/data`) | Where the database, attachments and pictures are kept |
| `BACKUP_DIR` | none | A folder on another disk for a second daily backup |
| `LLM_URL` | `http://localhost:1234/v1` (Docker: `http://host.docker.internal:1234/v1`) | The OpenAI-compatible AI server: LM Studio, or Ollama at `http://localhost:11434/v1` |
| `LLM_TOKEN` | none | Sent as a bearer token to an AI server that asks for one, such as LM Studio with an API token |
| `LLM_MODEL` | automatic | The model to prefer when the admin setting is automatic |
| `EMBED_MODEL` | `text-embedding-bge-m3` | The embedding model, unless the super administrator chooses another under Administration → AI |
| `LABEL_DELAY` | `60000` | How long a card is left alone before the AI gives it labels, in milliseconds |
| `UPDATE_CHECK` | on | `off` stops asking GitHub for new releases, twice a day, and the Update tab tells no news |
| `UPDATE_REPO` | `snailjh/MiraTask` | The GitHub repository, owner/name, whose releases are looked for; for a fork |
| `UPDATE_URL` | GitHub's API | Where to ask for the newest release instead, in the JSON of GitHub's `releases/latest`; for a mirror |
| `LLM_TIMING_LOG` | off | `1` logs how long the model took to start answering and to finish; never the prompts or answers |
| `SMTP_USER`, `SMTP_PASS` | none | Mail account for verification codes, password recovery and notice mail; both turn email verification on. The super administrator can also give one under Administration → Security, which is used instead; its password is kept encrypted with `secrets.key` in the data folder, which backups and moves leave out, so it is given again on another server |
| `SMTP_HOST`, `SMTP_PORT` | `smtp.zoho.com`, `465` | Mail server. Port 465 uses TLS from the start; others only with `SMTP_SECURE=1` |
| `MAIL_FROM` | `SMTP_USER` | Sender address |
| `PUBLIC_URL` | where a super admin last logged in from | The page's address for the links in notice mails and from `reset-password`, such as `https://task.example.com` |
| `TRUSTED_PROXIES` | this computer only | Proxies on other computers whose `X-Forwarded-For` tells who connected, as addresses or ranges separated by commas, such as `10.0.0.5, 10.1.0.0/16`. Login limits and the list of sessions go by that address. A proxy on this computer is always trusted |
| `WEBHOOK_LOCAL` | off | `on` lets webhooks go to this computer too, such as to n8n run here; the metadata address of a cloud machine stays closed |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | none | Log in with an OpenID Connect provider (see below); all three turn it on |
| `OIDC_NAME` | `SSO` | What the login button calls the provider, as in "Log in with Google" |
| `OIDC_REDIRECT_URL` | from the request | The redirect URI registered with the provider, if the server cannot tell its own address |
| `OIDC_TRUST_EMAIL` | off | `on` for a provider that vouches for addresses without sending `email_verified`, such as Microsoft Entra |
| `AI_SETUP_CHECK` | on | `off` turns the AI on without checking for an AI server with a model to talk with, at first setup and later |

**Single sign-on.** With an OpenID Connect provider set up (Google Workspace, Microsoft Entra, Keycloak, Authentik and
others), the login page offers a button for it. Register Mira Task there as a confidential web app whose redirect URI is
`https://<your server>/api/oidc/callback`, and set `OIDC_ISSUER` to the provider's issuer URL. Someone who logs in that
way is matched to the account with the email the provider has verified, and stays linked to it by the provider's
user ID. Nobody joins without an invite link: someone new uses the invite link and picks the SSO button there. Two-step
login set up in Mira Task is still asked for. People can unlink the account under **Account → Security**.

Behind an HTTPS proxy that sends `X-Forwarded-Proto: https`, cookies become Secure and the browser is told to use
HTTPS only. See [Where it runs: HTTPS](#where-it-runs-https).

## Backups

While it runs, the server backs up the database, attachments and pictures once a day into `DATA_DIR/backups`, checks
each backup by opening it, and keeps one a day for 14 days and one a week for 12 weeks before that. With `BACKUP_DIR`
it writes them to another disk as well. The super administrator can also back up at once under **Administration → Backup**.
To bring one back, the super administrator chooses it under **Administration → Backup → Restore a backup** and
confirms with their password: the server backs up what there is now, restarts and puts the chosen one in place. With
the server stopped, `npm run restore` does the same.

## Moving to another server

The super administrator makes one file of the whole server under **Administration → Moving → Move to another
server**: the database with all its history, every attachment and picture, and the accounts with their passwords and
two-step login. The file is locked with a passphrase of at least 8 characters (scrypt and AES-256-GCM), and can be
downloaded for an hour. The file is made in the background, so a proxy in front (such as Cloudflare, which waits
100 seconds) does not cut it off, and the page can be closed while it is made. The server keeps running meanwhile.

On the new server, before anyone sets it up, choose **Bring in from an existing server** on the first page and upload
the file. The server checks all of it, restarts to put it in place, and everyone logs in with the account they had.
It restarts by itself under launchd, Docker (`restart: unless-stopped`) or any service manager that restarts it; started by hand, start it again.
A file made by a newer version is refused: update the new server first.

On a server already in use, the super administrator takes in such a file under **Administration → Moving → Bring in from
another server**, with the file's passphrase and their own password. It replaces all of this server's
data, which is backed up first; after the restart everyone logs in with the accounts of the file.

The same from the command line, for files too large to upload through a proxy:

```sh
npm run move-out -- mira-move.mira            # on the old server, while it runs
npm run move-in -- mira-move.mira             # on the new one, stopped; --replace over data, which is backed up first
docker compose run --rm -it app node server/move.ts in /data/mira-move.mira   # the same in Docker
```

The passphrase is asked for on the terminal, or taken from `MIRA_MOVE_PASSPHRASE`. What `.env` holds is not in the
file: copy the mail (`SMTP_*`), single sign-on (`OIDC_*`) and AI server (`LLM_*`) settings over yourself, and set the
backup folder on another disk again.

### Moving one board

An owner of a board who is an administrator sends just that board under the board menu → **Send to another server**:
its columns and labels, cards or pages with the page tree, subtasks, comments, version history, attachments and
pictures, the board guide and the weekly report, in one file locked with a passphrase in the same way. The board stays
where it is. On the other Mira Task an administrator uploads the file under **Administration → Import**; nothing
changes until they have seen what is in it.

- People are taken to the accounts there with the same email; anyone not there is set to whoever imports it, or to
  someone they choose.
- Links in the text to the board where it was lead to the board it became. Dependencies on cards of other boards stay
  behind, and the weekly report forgets the other boards it took cards from.
- A board sent again changes the board it became, if whoever imports it owns that board: its cards and pages become
  those of the file, and whether it is public, its members and groups stay. So a board written on one server, such as
  a manual, can be brought up to date on another. Or it comes in as a new board.

## Upgrading

Before a new version changes the database, the server backs it up into `DATA_DIR/backups` by itself; these backups
are kept until you delete them. See [CHANGELOG.md](CHANGELOG.md) for what each version changes.

The server looks for a new release on GitHub twice a day. When one is out, the super administrator sees it on the
gear of the top bar and under **Administration → Update**, with its release notes. Installed with `git clone` and
`./install.sh`, the **Update to** button there backs up, takes the code of the release, installs and builds it, and
lets the service start the new version; if a step fails, the code that runs is put back and the server goes on. With
Docker, or a folder that is not such a clone, the same screen gives the command to run instead.
`UPDATE_CHECK=off` asks nothing of GitHub.

The button takes a release only where its tag is signed by a key in [release-signers](release-signers), as the
version that runs has that file; the key is kept off GitHub. Someone who got into the GitHub repository could put up a
release, but not sign it, so servers refuse it and say so, and the code that runs stays. A new version can change the
file only for the releases after it. To check a tag yourself:
`git -c gpg.format=ssh -c gpg.ssh.allowedSignersFile=release-signers verify-tag v<version>`. A fork puts the keys
that sign its own releases in the file, or removes it to take releases unsigned.

The first start of the new version is watched. It has to answer as that version with the page just built within three
minutes, and then keep running for a minute. If it does not, the version before is put back by itself: its code, its
page, which was kept, and its packages where they differ. If the new version had changed the database, the database
goes back to the backup made just before the update too, and the database as it was is kept as a backup. The service
then starts the version before, and **Administration → Update** says why it went back, with what the new version said.
The file `DATA_DIR/update-pending.json` is there while a new version is watched.

Two choices below on the same screen, both off at first. **Notice of what an update brings** puts the release notes up
as an info notice for everyone, for three days, once a new version holds; not when three notices of people are up.
**Automatic update**, on a server updated by the button, updates by itself in the hours chosen, by the server's clock,
and only once nobody has changed anything for 15 minutes; if that does not happen, it waits for the next day. A version
that went back is not tried again.

Installed with a script, `git pull` and run it again: `./install-docker.sh` or `./install.sh`, and on Windows
`.\install-docker.ps1` or `.\install.ps1`. It makes a backup before the new version starts. On Windows the Update
screen shows the commands for PowerShell.

With Docker and the released image:

```sh
docker compose pull && docker compose up -d
```

With Node.js by hand:

```sh
git pull && npm ci && npm run build   # then restart the server
```

To go back, stop the server, start the older version, and restore the backup made before the upgrade:

```sh
npm run restore                                   # the list of backups
npm run restore -- data/backups/<name>.db         # with the server stopped
docker compose run --rm app node server/restore.ts /data/backups/<name>.db   # the same in Docker
```

`curl http://<server>:4000/api/health` says whether the server answers and which version it runs; Docker uses it to
mark the container healthy.

## Development

```sh
npm run dev         # http://localhost:5173, reloads on save
npm test            # API and unit tests
npm run typecheck
npm run e2e         # browser tests; needs Google Chrome
npm run screenshots # the pictures of this README; run npm run build first
npm run perf        # how fast it is here, on a server and data of its own; run npm run build first
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how the code is laid out and what a change needs.

## Scope

Mira Task is made for one team on one server: tens of people, not thousands. It has no phone layout.

## License

Copyright (C) 2026 Mira Soft.

Mira Task is free software under the [GNU Affero General Public License, version 3](LICENSE) (AGPL-3.0-only). You may
use, change and share it; if you let others use a changed version over a network, you must offer them its source code.

The name Mira and its logo are not covered by the license; see [TRADEMARKS.md](TRADEMARKS.md). For use under other
terms, such as in a product whose source you do not want to publish, contact the maintainer about a commercial license.
