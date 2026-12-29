#!/usr/bin/env bash
# HTTPS for Mira Task on this Linux server, by Caddy in front of it: Caddy from its own packages (apt, dnf or yum),
# the certificate of the company or one Caddy gets by itself, and Mira Task behind it on 127.0.0.1. See --help.
# It speaks Korean where the language of the computer is Korean, and English elsewhere; MIRA_LANG=ko or en chooses.
set -euo pipefail

case "${MIRA_LANG:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}" in ko*) KO=1 ;; *) KO=0 ;; esac
t() { if [ "$KO" = 1 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
usage() {
  if [ "$KO" = 1 ]; then cat <<'HELP'
이 Linux 서버에서 Caddy를 Mira Task 앞에 두어 HTTPS로 엽니다.
  ./install-https.sh                                       묻고 진행
  ./install-https.sh --domain task.example.co.kr --cert fullchain.pem --key privkey.pem
  ./install-https.sh --domain task.example.co.kr --pfx company.pfx    IIS용 .pfx/.p12 하나로 받은 인증서
  ./install-https.sh --domain task.example.com --auto      인터넷에서 보이는 도메인: Let's Encrypt로 자동 발급·갱신
  ./install-https.sh -y                                    묻지 않고 주어진 값으로 (.pfx 암호는 MIRA_PFX_PASSWORD)
인증서를 새로 받으면 같은 명령을 새 파일로 다시 실행합니다. Mira Task는 다시 시작하지 않습니다.
하는 일: Caddy 설치(apt·dnf·yum의 공식 저장소) → 인증서 확인과 복사(/etc/caddy/certs) →
         /etc/caddy/Caddyfile에 이 서버의 블록 → 방화벽의 80·443 열기 → .env의 HOST=127.0.0.1, PUBLIC_URL →
         Mira Task와 Caddy 다시 읽기 → HTTPS 응답 확인.
관리자 권한이 필요한 단계는 sudo로 합니다.
HELP
  else cat <<'HELP'
Opens Mira Task over HTTPS on this Linux server, with Caddy in front of it.
  ./install-https.sh                                       Ask, then go on
  ./install-https.sh --domain task.example.com --cert fullchain.pem --key privkey.pem
  ./install-https.sh --domain task.example.com --pfx company.pfx     A certificate in one .pfx/.p12 file, as for IIS
  ./install-https.sh --domain task.example.com --auto      A domain seen from the internet: Let's Encrypt, renewed by itself
  ./install-https.sh -y                                    Ask nothing and take what is given (a .pfx password in MIRA_PFX_PASSWORD)
With a new certificate, run the same again with the new files. Mira Task is not restarted.
What it does: installs Caddy (from the official repositories, by apt, dnf or yum) → checks and copies the
              certificate (/etc/caddy/certs) → a block for this server in /etc/caddy/Caddyfile → opens 80 and 443 in
              the firewall → HOST=127.0.0.1 and PUBLIC_URL in .env → Mira Task and Caddy read it again → checks HTTPS.
The steps that need an administrator are done with sudo.
HELP
  fi
}

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$APP/.env"
NAME="${MIRA_SERVICE:-mira-task}"
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"
CERTS="${CADDY_CERTS:-/etc/caddy/certs}"
BEGIN='# --- Mira Task: install-https.sh writes this block; it is written again when that runs again ---'
END='# --- end of Mira Task ---'
ASK=1 DOMAIN="" CERT="" KEY="" PFX="" MODE=""
while [ $# -gt 0 ]; do
  case "$1" in
    -y|--yes) ASK=0 ;;
    --domain) DOMAIN="${2:-}"; shift ;;
    --cert) CERT="${2:-}"; MODE=files; shift ;;
    --key) KEY="${2:-}"; MODE=files; shift ;;
    --pfx) PFX="${2:-}"; MODE=pfx; shift ;;
    --auto) MODE=auto ;;
    -h|--help) usage; exit 0 ;;
    *) echo "$(t "모르는 옵션입니다: $1 (도움말: ./install-https.sh --help)" "Unknown option: $1 (help: ./install-https.sh --help)")"; exit 1 ;;
  esac
  shift
done
[ -t 0 ] || ASK=0

say() { printf '\n== %s\n' "$*"; }
note() { printf '(!) %s\n' "$*" >&2; }
die() { printf '\n%s: %s\n' "$(t 'HTTPS를 설정하지 못했습니다' 'Could not set up HTTPS')" "$*" >&2; exit 1; }
ask() { # question, default → answer
  local answer=""
  if [ "$ASK" = 1 ]; then read -r -p "$1 [$2]: " answer || true; fi
  printf '%s' "${answer:-$2}"
}
setting() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tail -1 || true; }
# Sets KEY=value in .env, in place of what is there, as the account that owns the file.
put_setting() {
  local tmp
  tmp="$(mktemp)"
  grep -v "^$1=" "$ENV_FILE" > "$tmp" || true
  printf '%s=%s\n' "$1" "$2" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

[ "$(uname -s)" = Linux ] || die "$(t "이 스크립트는 Linux용입니다. 다른 곳에서는 README의 'HTTPS' 절을 보고 직접 설정하세요." "This script is for Linux. Elsewhere, see the HTTPS section of the README and set it up by hand.")"
[ -f "$APP/package.json" ] && [ -f "$APP/server/index.ts" ] || die "$(t "Mira Task 폴더에서 실행하세요" "Run it in the Mira Task folder"): $APP"
[ -f "$ENV_FILE" ] || die "$(t "먼저 ./install.sh로 Mira Task를 설치하세요" "Install Mira Task with ./install.sh first")"
if [ "$(id -u)" = 0 ]; then SUDO=(); else
  command -v sudo >/dev/null || die "$(t "관리자 권한이 필요합니다. root로 실행하거나 sudo를 설치하세요." "This needs an administrator. Run it as root or install sudo.")"
  SUDO=(sudo)
  echo "$(t "Caddy 설치와 /etc/caddy, 방화벽에는 관리자 권한이 필요해 sudo를 씁니다." "Installing Caddy, /etc/caddy and the firewall need an administrator: sudo is used.")"
  sudo -v
fi
as_root() { ${SUDO[@]+"${SUDO[@]}"} "$@"; }
PORT="$(setting PORT)"; PORT="${PORT:-4000}"

# ---- What to set up
say "$(t "주소와 인증서" "Address and certificate")"
current="$(setting PUBLIC_URL)"; current="${current#https://}"; current="${current#http://}"; current="${current%%/*}"
DOMAIN="$(ask "$(t '팀이 접속할 주소(도메인). 예: task.example.co.kr' 'The address the team opens (a domain), such as task.example.com')" "${DOMAIN:-$current}")"
DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN%%/*}"
printf '%s' "$DOMAIN" | grep -Eq '^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$' \
  && ! printf '%s' "$DOMAIN" | grep -Eq '^[0-9.]+$' \
  || die "$(t "도메인이 올바르지 않습니다. IP 주소가 아니라 task.example.co.kr 같은 이름이어야 인증서를 쓸 수 있습니다" "That is not a domain. A certificate needs a name such as task.example.com, not an IP address"): '$DOMAIN'"
if [ -z "$MODE" ]; then
  echo "  1) $(t "회사 인증서 파일(PEM: 인증서와 개인키 두 파일)" "Certificate files of the company (PEM: the certificate and the private key)")"
  echo "  2) $(t "회사 인증서 파일(.pfx 또는 .p12 하나)" "A certificate of the company in one file (.pfx or .p12)")"
  echo "  3) $(t "자동 발급(Let's Encrypt). 이 도메인이 인터넷에서 이 서버로 와야 합니다" "Get one by itself (Let's Encrypt). This domain has to reach this server from the internet")"
  case "$(ask "$(t '어느 것으로 할까요' 'Which one')" 1)" in
    1) MODE=files ;; 2) MODE=pfx ;; 3) MODE=auto ;;
    *) die "$(t "1, 2, 3 중에서 고르세요" "Choose 1, 2 or 3")" ;;
  esac
fi
case "$MODE" in
  files)
    CERT="$(ask "$(t '인증서 파일(중간 인증서까지 든 fullchain이면 좋습니다)' 'Certificate file (best the full chain, with the intermediates)')" "$CERT")"
    KEY="$(ask "$(t '개인키 파일' 'Private key file')" "$KEY")"
    [ -f "$CERT" ] || die "$(t "인증서 파일이 없습니다" "No such certificate file"): '$CERT'"
    [ -f "$KEY" ] || die "$(t "개인키 파일이 없습니다" "No such key file"): '$KEY'" ;;
  pfx)
    PFX="$(ask "$(t '.pfx/.p12 파일' 'The .pfx/.p12 file')" "$PFX")"
    [ -f "$PFX" ] || die "$(t "파일이 없습니다" "No such file"): '$PFX'" ;;
esac
command -v openssl >/dev/null || [ "$MODE" = auto ] || die "$(t "openssl이 없습니다. 인증서를 확인하려면 openssl을 설치하세요." "openssl is missing. Install it to check the certificate.")"

# ---- The certificate, checked before anything changes
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"
if [ "$MODE" = pfx ]; then
  say "$(t ".pfx 풀기" "Unpacking the .pfx")"
  PFX_PASS="${MIRA_PFX_PASSWORD:-}"
  if [ -z "$PFX_PASS" ] && [ "$ASK" = 1 ]; then
    read -r -s -p "$(t '.pfx 파일의 암호(없으면 Enter)' 'The password of the .pfx file (Enter if none)'): " PFX_PASS || true; echo
  fi
  export PFX_PASS
  # Files of old Windows are locked by ciphers that OpenSSL 3 has only with -legacy.
  LEGACY=()
  if ! openssl pkcs12 -in "$PFX" -passin env:PFX_PASS -nokeys -out "$WORK/all.pem" 2>/dev/null; then
    LEGACY=(-legacy)
    openssl pkcs12 -legacy -in "$PFX" -passin env:PFX_PASS -nokeys -out "$WORK/all.pem" 2>/dev/null \
      || die "$(t "인증서를 꺼내지 못했습니다. 암호를 확인하세요." "Could not take the certificate out. Check the password.")"
  fi
  openssl pkcs12 ${LEGACY[@]+"${LEGACY[@]}"} -in "$PFX" -passin env:PFX_PASS -nocerts -nodes -out "$WORK/pfx-key.pem" 2>/dev/null \
    || die "$(t "개인키를 꺼내지 못했습니다." "Could not take the private key out.")"
  unset PFX_PASS
  CERT="$WORK/all.pem" KEY="$WORK/pfx-key.pem"
fi
if [ "$MODE" != auto ]; then
  say "$(t "인증서 확인" "Checking the certificate")"
  # The server's own first, then the ones that vouch for it, without the text that tools write between them.
  awk '/-----BEGIN CERTIFICATE-----/{on=1} on{print} /-----END CERTIFICATE-----/{on=0}' "$CERT" > "$WORK/fullchain.pem"
  count="$(grep -c 'BEGIN CERTIFICATE' "$WORK/fullchain.pem" || true)"
  [ "$count" -ge 1 ] || die "$(t "인증서 파일에 PEM 인증서가 없습니다. DER(.cer)이면: openssl x509 -inform der -in 파일 -out cert.pem" "There is no PEM certificate in the file. For DER (.cer): openssl x509 -inform der -in file -out cert.pem")"
  openssl pkey -in "$KEY" -out "$WORK/privkey.pem" 2>/dev/null || die "$(t "개인키를 읽지 못했습니다. 암호가 걸린 키면 먼저 풀어 주세요: openssl pkey -in 키 -out privkey.pem" "Could not read the private key. If it has a password, take it off first: openssl pkey -in key -out privkey.pem")"
  # When the server's own certificate is not first, the one that matches the key is put first.
  first="$(openssl x509 -in "$WORK/fullchain.pem" -noout -pubkey | openssl sha256)"
  key="$(openssl pkey -in "$WORK/privkey.pem" -pubout | openssl sha256)"
  if [ "$first" != "$key" ]; then
    awk -v dir="$WORK" '/-----BEGIN CERTIFICATE-----/{n++} {print > (dir "/part" n ".pem")}' "$WORK/fullchain.pem"
    own=""
    for part in "$WORK"/part*.pem; do
      [ "$(openssl x509 -in "$part" -noout -pubkey | openssl sha256)" = "$key" ] && own="$part"
    done
    [ -n "$own" ] || die "$(t "개인키와 짝이 맞는 인증서가 없습니다. 같은 때 받은 인증서와 키인지 확인하세요." "No certificate matches the private key. Check that they were issued together.")"
    { cat "$own"; for part in "$WORK"/part*.pem; do [ "$part" = "$own" ] || cat "$part"; done; } > "$WORK/fullchain.pem"
  fi
  openssl x509 -in "$WORK/fullchain.pem" -noout -checkend 0 >/dev/null || die "$(t "인증서가 이미 만료되었습니다" "The certificate has expired"): $(openssl x509 -in "$WORK/fullchain.pem" -noout -enddate | cut -d= -f2)"
  openssl x509 -in "$WORK/fullchain.pem" -noout -checkhost "$DOMAIN" 2>/dev/null | grep -q 'does match' \
    || die "$(t "이 인증서는 $DOMAIN 용이 아닙니다. 인증서의 이름" "This certificate is not for $DOMAIN. The names in it"): $(openssl x509 -in "$WORK/fullchain.pem" -noout -ext subjectAltName 2>/dev/null | tail -1 | sed 's/^ *//')"
  subject="$(openssl x509 -in "$WORK/fullchain.pem" -noout -subject -nameopt RFC2253 | cut -d= -f2-)"
  issuer="$(openssl x509 -in "$WORK/fullchain.pem" -noout -issuer -nameopt RFC2253 | cut -d= -f2-)"
  if [ "$count" = 1 ] && [ "$subject" != "$issuer" ]; then
    note "$(t "중간 인증서가 없습니다. PC 브라우저에서는 열려도 휴대폰과 일부 프로그램은 믿지 않습니다. 인증서를 받은 곳에서 중간 인증서(체인)를 받아 인증서 파일 뒤에 붙인 뒤 다시 실행하는 것을 권합니다." \
      "There are no intermediate certificates. Browsers on PCs may open it, but phones and some programs will not trust it. Get the intermediates (the chain) where the certificate came from, put them after it in the file and run this again.")"
  fi
  echo "$(t "인증서" "Certificate"): $DOMAIN · $(t "발급" "issued by") $issuer · $(t "만료" "expires") $(openssl x509 -in "$WORK/fullchain.pem" -noout -enddate | cut -d= -f2) · $(t "모두" "in all") $count$(t "개" "")"
  openssl x509 -in "$WORK/fullchain.pem" -noout -checkend $((30 * 86400)) >/dev/null || note "$(t "30일 안에 만료됩니다. 새 인증서를 받으면 이 스크립트를 다시 실행하세요." "It expires within 30 days. Run this again with the new one.")"
fi

# ---- Ports that another program holds
in_use() { # port → the program listening, other than Caddy
  { command -v ss >/dev/null && as_root ss -ltnpH "sport = :$1" 2>/dev/null; } | grep -v '"caddy"' | sed -n 's/.*users:(("\([^"]*\)".*/\1/p' | head -1 || true
}
for p in 80 443; do
  holder="$(in_use $p)"
  [ -z "$holder" ] || die "$(t "$p번 포트를 다른 프로그램($holder)이 쓰고 있습니다. 그 프로그램으로 HTTPS를 하거나, 멈춘 뒤 다시 실행하세요." "Another program ($holder) listens on port $p. Do HTTPS with it, or stop it and run this again.")"
done

# ---- Caddy, from its own packages
say "$(t "Caddy 설치" "Installing Caddy")"
if command -v caddy >/dev/null; then
  echo "$(t "이미 있습니다" "Already there"): $(caddy version | head -1)"
elif command -v apt-get >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  as_root apt-get update -qq
  as_root apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https curl gpg >/dev/null
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | as_root gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | as_root tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  as_root chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  as_root apt-get update -qq
  as_root apt-get install -y -qq caddy >/dev/null
elif command -v dnf >/dev/null; then
  # Fedora's dnf 5 has its plugins in dnf5-plugins; dnf 4 of RHEL, Rocky, Alma and CentOS Stream in dnf-plugins-core.
  if dnf --version 2>/dev/null | grep -q '^dnf5'; then as_root dnf install -y -q dnf5-plugins; else as_root dnf install -y -q dnf-plugins-core; fi
  as_root dnf copr enable -y @caddy/caddy
  as_root dnf install -y -q caddy
elif command -v yum >/dev/null; then
  as_root yum install -y -q yum-plugin-copr \
    && as_root yum copr enable -y @caddy/caddy \
    && as_root yum install -y -q caddy \
    || die "$(t "이 시스템의 yum으로는 Caddy를 받지 못했습니다. https://caddyserver.com/docs/install 에서 직접 설치한 뒤(실행 파일과 systemd 서비스) 다시 실행하세요." "yum could not get Caddy here. Install it by hand from https://caddyserver.com/docs/install (the program and its systemd service), then run this again.")"
else
  die "$(t "apt, dnf, yum이 없어 Caddy를 설치하지 못했습니다. https://caddyserver.com/docs/install 에서 직접 설치한 뒤 다시 실행하세요." "There is no apt, dnf or yum to install Caddy with. Install it from https://caddyserver.com/docs/install, then run this again.")"
fi
command -v caddy >/dev/null || die "$(t "Caddy가 설치되지 않았습니다." "Caddy was not installed.")"
echo "$(caddy version | head -1)"

# ---- The certificate in place, readable by Caddy only
if [ "$MODE" != auto ]; then
  group="$(id -gn caddy 2>/dev/null || echo root)"
  as_root install -d -m 750 -o root -g "$group" "$CERTS" "$CERTS/$DOMAIN"
  as_root install -m 644 -o root -g "$group" "$WORK/fullchain.pem" "$CERTS/$DOMAIN/fullchain.pem"
  as_root install -m 640 -o root -g "$group" "$WORK/privkey.pem" "$CERTS/$DOMAIN/privkey.pem"
  TLS="    tls $CERTS/$DOMAIN/fullchain.pem $CERTS/$DOMAIN/privkey.pem"
else
  TLS="    # $(t "인증서는 Caddy가 Let's Encrypt에서 받고 스스로 갱신합니다" "Caddy gets the certificate from Let's Encrypt and renews it by itself")"
fi

# ---- The block of this server in the Caddyfile
say "$(t "Caddy 설정" "Configuring Caddy")"
block="$BEGIN
$DOMAIN {
$TLS
    reverse_proxy 127.0.0.1:$PORT
}
$END"
before="$WORK/Caddyfile.before"
as_root cat "$CADDYFILE" > "$before" 2>/dev/null || : > "$before"
if grep -qF "$BEGIN" "$before"; then
  # The block written before, in place.
  printf '%s\n' "$block" > "$WORK/block"
  awk -v b="$BEGIN" -v e="$END" -v file="$WORK/block" 'BEGIN{while((getline l < file)>0) block=block l "\n"} $0==b{skip=1; printf "%s", block; next} $0==e{skip=0; next} !skip' \
    "$before" > "$WORK/Caddyfile"
elif ! grep -vE '^\s*(#|$)' "$before" | grep -q . || grep -q '/usr/share/caddy' "$before"; then
  # Empty, or the example that the package puts there, which serves its welcome page on port 80.
  printf '%s\n' "$block" > "$WORK/Caddyfile"
else
  # Someone's own: kept, with this after it.
  { cat "$before"; printf '\n%s\n' "$block"; } > "$WORK/Caddyfile"
  echo "$(t "있던 설정은 그대로 두고 뒤에 붙였습니다." "What was there is kept, and this put after it.")"
fi
# As root, since the key is for Caddy's group only.
as_root caddy validate --config "$WORK/Caddyfile" --adapter caddyfile >/dev/null 2>"$WORK/validate.log" \
  || die "$(t "Caddy가 설정을 받지 않아 $CADDYFILE은 바꾸지 않았습니다" "Caddy did not take the configuration, so $CADDYFILE was not changed"): $(tail -3 "$WORK/validate.log")"
# cksum, as diffutils with cmp is not on every minimal server.
if [ -s "$before" ] && [ "$(cksum < "$before")" != "$(cksum < "$WORK/Caddyfile")" ]; then as_root cp "$CADDYFILE" "$CADDYFILE.before-mira-$(date +%Y%m%d%H%M%S)"; fi
as_root install -D -m 644 "$WORK/Caddyfile" "$CADDYFILE"
echo "$CADDYFILE"

# ---- The firewall, where one is on
if command -v firewall-cmd >/dev/null && as_root firewall-cmd --state >/dev/null 2>&1; then
  as_root firewall-cmd -q --permanent --add-service=http --add-service=https && as_root firewall-cmd -q --reload
  echo "firewalld: http, https $(t "열었습니다" "opened")"
elif command -v ufw >/dev/null && as_root ufw status 2>/dev/null | grep -q '^Status: active'; then
  as_root ufw allow 80/tcp >/dev/null && as_root ufw allow 443/tcp >/dev/null
  echo "ufw: 80, 443 $(t "열었습니다" "opened")"
fi

# ---- Mira Task behind it: only this computer comes in, and links name the HTTPS address
say "$(t "Mira Task 설정" "Configuring Mira Task")"
changed=0
if [ "$(setting HOST)" != 127.0.0.1 ]; then
  if [ "$(ask "$(t "다른 컴퓨터에서 Mira Task($PORT번)로 바로 들어오는 길을 닫을까요? HTTPS를 건너뛰는 길이라 닫기를 권합니다 (y/n)" "Close the way in to Mira Task (port $PORT) straight from other computers? It skips HTTPS, so closing it is advised (y/n)")" y)" != n ]; then
    put_setting HOST 127.0.0.1; changed=1
  fi
fi
if [ "$(setting PUBLIC_URL)" != "https://$DOMAIN" ]; then put_setting PUBLIC_URL "https://$DOMAIN"; changed=1; fi
echo "HOST=$(setting HOST) · PUBLIC_URL=$(setting PUBLIC_URL)"

# ---- Both read what changed
say "$(t "다시 읽기" "Reloading")"
as_root systemctl enable -q caddy 2>/dev/null || true
if as_root systemctl is-active -q caddy; then as_root systemctl reload caddy; else as_root systemctl start caddy; fi
if [ "$changed" = 1 ]; then
  if [ -f "/etc/systemd/system/$NAME.service" ]; then as_root systemctl restart "$NAME"; echo "$NAME $(t "다시 시작" "restarted")"
  elif [ -f "$HOME/.config/systemd/user/$NAME.service" ]; then systemctl --user restart "$NAME"; echo "$NAME $(t "다시 시작" "restarted")"
  else note "$(t "Mira Task 서비스를 찾지 못했습니다. .env를 바꿨으니 Mira Task를 다시 시작하세요." "The Mira Task service was not found. .env changed: restart Mira Task.")"
  fi
fi

# ---- An answer over HTTPS, from this computer
say "$(t "HTTPS 응답 확인" "Checking HTTPS")"
ok=0
for _ in $(seq 1 30); do
  if curl -fsS -k --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
if [ "$ok" = 1 ]; then
  echo "$(t "응답합니다" "It answers"): https://$DOMAIN"
  [ "$MODE" = auto ] || curl -fsS --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health" >/dev/null 2>&1 \
    || note "$(t "이 컴퓨터는 이 인증서를 믿지 않습니다. 사내 인증기관 인증서라면 팀원의 PC에 그 루트 인증서가 있어야 합니다." "This computer does not trust the certificate. If it is of an internal authority, the team's computers need its root certificate.")"
else
  note "$(t "HTTPS로 응답하지 않습니다. 로그를 보세요" "No answer over HTTPS. See the logs"): journalctl -u caddy -n 50 --no-pager"
  [ "$MODE" = auto ] && note "$(t "자동 발급은 $DOMAIN이 인터넷에서 이 서버의 80·443번으로 와야 합니다." "Getting a certificate needs $DOMAIN to reach ports 80 and 443 of this server from the internet.")"
  exit 1
fi
echo
echo "$(t "팀원이 이 이름으로 이 서버에 오도록 사내 DNS에 $DOMAIN을(를) 등록하세요." "Have the DNS of the network send $DOMAIN to this server.")"
if [ "$MODE" = auto ]; then
  echo "$(t "인증서는 Caddy가 스스로 갱신합니다." "Caddy renews the certificate by itself.")"
else
  if [ "$MODE" = pfx ]; then again="--pfx <$(t "새 .pfx" "new .pfx")>"; else again="--cert <$(t "새 인증서" "new certificate")> --key <$(t "새 키" "new key")>"; fi
  echo "$(t "인증서를 새로 받으면" "With a new certificate"): ./install-https.sh --domain $DOMAIN $again"
  echo "$(t "만료일 확인" "Its expiry"): openssl s_client -connect $DOMAIN:443 -servername $DOMAIN </dev/null 2>/dev/null | openssl x509 -noout -enddate"
fi
