#!/usr/bin/env bash
# Installs Mira Task to run from this folder with Node.js, without Docker. See ./install.sh --help.
# It speaks Korean where the language of the computer is Korean, and English elsewhere; MIRA_LANG=ko or en chooses.
set -euo pipefail

case "${MIRA_LANG:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}" in ko*) KO=1 ;; *) KO=0 ;; esac
# t KOREAN ENGLISH: the one of the language chosen.
t() { if [ "$KO" = 1 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
usage() {
  if [ "$KO" = 1 ]; then cat <<'HELP'
Mira Task를 이 폴더에서 바로 실행하도록 설치합니다(Docker 없이, Node.js로).
  ./install.sh               설치. 다시 실행하면 업데이트(git pull 뒤에 실행하세요)
  ./install.sh --no-service  서비스로 등록하지 않고 빌드만
  ./install.sh --uninstall   서비스만 지웁니다. 데이터와 .env는 그대로 둡니다
  ./install.sh -y            묻지 않고 기본값으로. 처음 설정의 기본값은 MIRA_PORT, MIRA_LAN(y/n), MIRA_LLM_URL로 줍니다
하는 일: Node 24 확인(없으면 nodejs.org에서 받아 이 폴더의 .node에) → npm ci → 빌드 →
         .env 만들기(처음 한 번) → 기존 DB 백업 → 서비스 등록(macOS는 launchd, Linux는 systemd) → 응답 확인.
데이터는 .env의 DATA_DIR(기본: 이 폴더의 data)에, 설정은 이 폴더의 .env에 둡니다.
안내는 컴퓨터의 언어를 따릅니다. MIRA_LANG=ko 또는 MIRA_LANG=en으로 고릅니다.
HELP
  else cat <<'HELP'
Installs Mira Task to run from this folder with Node.js, without Docker.
  ./install.sh               Install. Run it again to update (after git pull)
  ./install.sh --no-service  Build only, without registering a service
  ./install.sh --uninstall   Remove the service only. Data and .env stay
  ./install.sh -y            Ask nothing and take the defaults. MIRA_PORT, MIRA_LAN (y/n) and MIRA_LLM_URL give
                             the defaults of the first setup
What it does: checks for Node 24 (gets it from nodejs.org into .node here if missing) → npm ci → build →
              writes .env (the first time) → backs up the database → registers a service (launchd on macOS,
              systemd on Linux) → waits for an answer.
Data goes in DATA_DIR of .env (by default the data folder here), settings in the .env of this folder.
Messages follow the language of the computer. MIRA_LANG=ko or MIRA_LANG=en chooses.
HELP
  fi
}

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NAME="${MIRA_SERVICE:-mira-task}"
ENV_FILE="$APP/.env"
ASK=1 SERVICE=1 UNINSTALL=0
for arg in "$@"; do
  case "$arg" in
    -y|--yes) ASK=0 ;;
    --no-service) SERVICE=0 ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "$(t "모르는 옵션입니다: $arg (도움말: ./install.sh --help)" "Unknown option: $arg (help: ./install.sh --help)")"; exit 1 ;;
  esac
done
[ -t 0 ] || ASK=0

say() { printf '\n== %s\n' "$*"; }
die() { printf '\n%s: %s\n' "$(t '설치하지 못했습니다' 'Could not install')" "$*" >&2; exit 1; }
ask() { # question, default → answer
  local answer=""
  if [ "$ASK" = 1 ]; then read -r -p "$1 [$2]: " answer || true; fi
  printf '%s' "${answer:-$2}"
}
setting() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tail -1 || true; }

OS="$(uname -s)"
case "$OS" in
  Darwin) KIND=launchd; PLIST="$HOME/Library/LaunchAgents/$NAME.plist"; DOMAIN="gui/$(id -u)" ;;
  Linux)
    if [ -d /run/systemd/system ] && command -v systemctl >/dev/null; then KIND=systemd; else KIND=none; fi
    if [ "$(id -u)" = 0 ]; then
      UNIT="/etc/systemd/system/$NAME.service"; SCTL=(systemctl)
      RUN_AS="$(stat -c %U "$APP")"
    else
      UNIT="$HOME/.config/systemd/user/$NAME.service"; SCTL=(systemctl --user)
      # Come in with sudo -u or su, the user's systemd is not named: it is in /run/user/<id>, where it runs.
      [ -n "${XDG_RUNTIME_DIR:-}" ] || export XDG_RUNTIME_DIR="/run/user/$(id -u)"
    fi ;;
  *) die "$(t "이 스크립트는 macOS와 Linux용입니다. Windows에서는 PowerShell에서 install.ps1(Node.js)이나 install-docker.ps1(Docker)을 쓰세요: powershell -ExecutionPolicy Bypass -File .\\install.ps1" \
    "This script is for macOS and Linux. On Windows use install.ps1 (Node.js) or install-docker.ps1 (Docker) in PowerShell: powershell -ExecutionPolicy Bypass -File .\\install.ps1")" ;;
esac

# Without a login of its own the user's systemd runs only where linger is on, and the service goes with the last login.
# The account by its name: USER is not set where it is entered otherwise than by a login, sudo or su.
ME="$(id -un)"
LINGER=yes
if [ "$KIND" = systemd ] && [ "$(id -u)" != 0 ] && { [ "$SERVICE" = 1 ] || [ "$UNINSTALL" = 1 ]; }; then
  systemctl --user show-environment >/dev/null 2>&1 || die "$(t \
    "이 계정의 systemd에 연결하지 못했습니다. sudo -u나 su로 들어왔는데 linger가 꺼져 있으면 이렇습니다. 관리자가 'sudo loginctl enable-linger $ME'를 한 번 실행한 뒤 다시 실행하세요." \
    "Could not reach the systemd of this account, as when it was entered with sudo -u or su and linger is off. Have an administrator run 'sudo loginctl enable-linger $ME' once, then run this again.")"
  LINGER="$(loginctl show-user "$ME" -p Linger --value 2>/dev/null || true)"
fi

linger_note() {
  [ "$LINGER" = yes ] && return 0
  echo >&2
  echo "(!) $(t "linger가 꺼져 있어, 이 계정의 마지막 로그인 세션이 끝나면 서버도 꺼집니다. 관리자가 한 번 실행하세요" \
    "Linger is off: the server stops when the last login of this account ends. Have an administrator run once"): sudo loginctl enable-linger $ME" >&2
}

remove_service() {
  case "$KIND" in
    launchd)
      launchctl bootout "$DOMAIN/$NAME" 2>/dev/null || true
      rm -f "$PLIST" ;;
    systemd)
      "${SCTL[@]}" disable --now "$NAME" 2>/dev/null || true
      rm -f "$UNIT"
      "${SCTL[@]}" daemon-reload ;;
  esac
}

if [ "$UNINSTALL" = 1 ]; then
  [ "$KIND" = none ] && die "$(t "이 컴퓨터에는 지울 서비스가 없습니다." "There is no service to remove on this computer.")"
  remove_service
  t "서비스 $NAME 을(를) 지웠습니다. 데이터와 .env는 그대로 있습니다: $APP" "Removed the service $NAME. Data and .env are still in $APP"; echo
  exit 0
fi

say "$(t "Node.js 확인" "Checking Node.js")"
# With sbin, where the tools of an administrator are and an account's PATH may not go.
as_root() { if [ "$(id -u)" = 0 ]; then env PATH="/usr/local/sbin:/usr/sbin:/sbin:$PATH" "$@"; else sudo env PATH="/usr/local/sbin:/usr/sbin:/sbin:$PATH" "$@"; fi; }
has_tool() { PATH="/usr/local/sbin:/usr/sbin:/sbin:$PATH" command -v "$1" >/dev/null; }
# Behind the HTTPS inspection of a company network, a box of the company answers for every site, with a certificate
# of the company's own root. Windows trusts that root, as the company put it there; Linux in WSL does not know it, and
# curl says "self-signed certificate in certificate chain". In WSL the root is taken from Windows: only one that Windows
# trusts and that vouches for what the network presented for HOST, put in the trust store of Linux with sudo, once asked.
trust_company_root() { # host
  local host="$1" dir root fp found="" answer
  command -v openssl >/dev/null || die "$(t "회사망의 HTTPS 검사 인증서를 확인하려면 openssl이 필요합니다: sudo apt install openssl" "openssl is needed to look at the certificate of the HTTPS inspection: sudo apt install openssl")"
  dir="$(mktemp -d)"
  # Through the proxy that curl is told of, where there is one.
  local proxy="${https_proxy:-${HTTPS_PROXY:-}}" via=()
  if [ -n "$proxy" ]; then proxy="${proxy#*://}"; proxy="${proxy##*@}"; via=(-proxy "${proxy%%/*}"); fi
  openssl s_client ${via[@]+"${via[@]}"} -connect "$host:443" -servername "$host" -showcerts </dev/null 2>/dev/null \
    | awk -v d="$dir" '/-----BEGIN CERTIFICATE-----/{n++; f=sprintf("%s/presented%02d.pem", d, n)} f{print > f} /-----END CERTIFICATE-----/{f=""}'
  [ -f "$dir/presented01.pem" ] || { rm -rf "$dir"; die "$(t "$host의 인증서를 받지 못했습니다" "Could not get the certificate of $host")"; }
  cat "$dir"/presented*.pem > "$dir/chain.pem"
  local top; top="$(ls "$dir"/presented*.pem | tail -1)"
  local issuer; issuer="$(openssl x509 -in "$top" -noout -issuer -nameopt RFC2253 | cut -d= -f2-)"
  echo "$(t "회사망의 HTTPS 검사로 보입니다. $host에 대해 이 네트워크가 내보낸 인증서의 발급자" "This looks like the HTTPS inspection of a company network. The issuer of what this network presented for $host"): $issuer"
  if command -v powershell.exe >/dev/null && { [ -n "${WSL_DISTRO_NAME:-}" ] || grep -qi microsoft /proc/version 2>/dev/null; }; then
    powershell.exe -NoProfile -NonInteractive -Command 'Get-ChildItem Cert:\CurrentUser\Root, Cert:\LocalMachine\Root | ForEach-Object { "-----BEGIN CERTIFICATE-----"; [Convert]::ToBase64String($_.RawData, "InsertLineBreaks"); "-----END CERTIFICATE-----" }' 2>/dev/null \
      | tr -d '\r' | awk -v d="$dir" '/-----BEGIN CERTIFICATE-----/{n++; f=sprintf("%s/windows%04d.pem", d, n)} f{print > f} /-----END CERTIFICATE-----/{f=""}'
    for root in "$dir"/windows*.pem; do
      [ -f "$root" ] || continue
      # Only this root, not the store of Linux, and for this host's name.
      if openssl verify -no-CApath -no-CAfile -CAfile "$root" -untrusted "$dir/chain.pem" -verify_hostname "$host" "$dir/presented01.pem" >/dev/null 2>&1; then
        found="$root"; break
      fi
    done
  fi
  if [ -z "$found" ]; then
    rm -rf "$dir"
    die "$(t "이 Linux는 회사의 루트 인증서를 모릅니다. 회사 IT에서 루트 인증서(\"$issuer\" 또는 그 위)를 받아 넣은 뒤 다시 실행하세요. Ubuntu: sudo cp 루트.crt /usr/local/share/ca-certificates/ && sudo update-ca-certificates · RHEL 계열: sudo cp 루트.crt /etc/pki/ca-trust/source/anchors/ && sudo update-ca-trust" \
      "This Linux does not know the root certificate of the company. Get it from the company's IT (\"$issuer\" or above it), put it in, and run this again. Ubuntu: sudo cp root.crt /usr/local/share/ca-certificates/ && sudo update-ca-certificates · RHEL and the like: sudo cp root.crt /etc/pki/ca-trust/source/anchors/ && sudo update-ca-trust")"
  fi
  fp="$(openssl x509 -in "$found" -noout -fingerprint -sha256 | cut -d= -f2)"
  echo "$(t "Windows가 믿는 회사 루트 인증서" "The root certificate of the company that Windows trusts"): $(openssl x509 -in "$found" -noout -subject -nameopt RFC2253 | cut -d= -f2-)"
  echo "  SHA-256 $fp"
  answer="$(ask "$(t "이 인증서를 이 Linux에서도 믿게 할까요? sudo로 시스템 인증서 목록에 넣습니다 (y/n)" "Trust it in this Linux too? It goes into the certificates of the system, with sudo (y/n)")" y)"
  case "$answer" in y|Y|yes|예|ㅛ) ;; *) rm -rf "$dir"; die "$(t "회사 루트 인증서를 넣은 뒤 다시 실행하세요." "Put the root certificate of the company in, then run this again.")" ;; esac
  local name; name="mira-company-root-$(printf '%s' "$fp" | tr -d ':' | cut -c1-12 | tr 'A-F' 'a-f').crt"
  if [ -d /usr/local/share/ca-certificates ] && has_tool update-ca-certificates; then
    as_root install -m 644 "$found" "/usr/local/share/ca-certificates/$name"
    as_root update-ca-certificates >/dev/null
  elif [ -d /etc/pki/ca-trust/source/anchors ] && has_tool update-ca-trust; then
    as_root install -m 644 "$found" "/etc/pki/ca-trust/source/anchors/$name"
    as_root update-ca-trust
  else
    rm -rf "$dir"; die "$(t "이 Linux에서 인증서를 넣는 방법을 모릅니다. 배포판의 방법으로 넣은 뒤 다시 실행하세요" "How to add a certificate on this Linux is not known. Add it the way of the distribution, then run this again"): $found"
  fi
  rm -rf "$dir"
  echo "$(t "넣었습니다" "Added"): $name"
}
LOCAL_NODE="$APP/.node"
major_of() { "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
# Node.js 24 from nodejs.org into .node of this folder, checked against the checksums published with it: no sudo, so
# an account without administrator rights gets it too, and the service and the Update button use it from there.
fetch_node() {
  local os arch base list file sum tmp
  case "$OS" in Darwin) os=darwin ;; *) os=linux ;; esac
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; arm64|aarch64) arch=arm64 ;; *) arch="" ;; esac
  [ -n "$arch" ] || die "$(t "이 CPU($(uname -m))용 Node.js는 받을 수 없습니다. Node.js 24 이상을 직접 설치하세요" "There is no Node.js to get for this CPU ($(uname -m)). Install Node.js 24 or later yourself"): https://nodejs.org"
  if [ "$os" = linux ] && ldd --version 2>&1 | grep -qi musl; then
    die "$(t "musl을 쓰는 Linux(Alpine 등)에는 nodejs.org의 Node.js가 돌지 않습니다. 배포판 패키지로 Node.js 24 이상을 설치하세요." "The Node.js of nodejs.org does not run on Linux with musl, such as Alpine. Install Node.js 24 or later from the distribution's packages.")"
  fi
  command -v curl >/dev/null || die "$(t "Node.js를 받으려면 curl이 필요합니다." "curl is needed to get Node.js.")"
  base="https://nodejs.org/dist/latest-v24.x"
  local code=0
  curl -fsS -o /dev/null "$base/SHASUMS256.txt" 2>/dev/null || code=$?
  # 60: the certificate is not trusted; on Linux, the inspection of a company network.
  if [ "$code" = 60 ] && [ "$os" = linux ]; then trust_company_root nodejs.org; fi
  list="$(curl -fsSL "$base/SHASUMS256.txt")" || die "$(t "nodejs.org에 연결하지 못했습니다" "Could not reach nodejs.org"): $base"
  file="$(printf '%s\n' "$list" | awk -v want="-$os-$arch.tar.gz" 'index($2, want) && $2 ~ /^node-v24\./ {print $2; exit}')"
  sum="$(printf '%s\n' "$list" | awk -v f="$file" '$2 == f {print $1; exit}')"
  [ -n "$file" ] && [ -n "$sum" ] || die "$(t "nodejs.org에 이 컴퓨터용 Node.js 24가 없습니다" "nodejs.org has no Node.js 24 for this computer"): $os-$arch"
  local answer
  answer="$(ask "$(t "Node.js 24 이상이 없습니다. nodejs.org에서 ${file%.tar.gz}(약 50MB)를 받아 이 폴더의 .node에 둘까요? (y/n)" \
    "Node.js 24 or later is missing. Get ${file%.tar.gz} (about 50 MB) from nodejs.org and keep it in .node of this folder? (y/n)")" y)"
  case "$answer" in y|Y|yes|예|ㅛ) ;; *) die "$(t "Node.js 24 이상을 설치한 뒤 다시 실행하세요" "Install Node.js 24 or later, then run this again"): https://nodejs.org" ;; esac
  tmp="$(mktemp -d)"
  curl -fL --progress-bar -o "$tmp/$file" "$base/$file" || { rm -rf "$tmp"; die "$(t "Node.js를 받지 못했습니다" "Could not get Node.js"): $base/$file"; }
  local got
  if command -v sha256sum >/dev/null; then got="$(sha256sum "$tmp/$file" | cut -d' ' -f1)"; else got="$(shasum -a 256 "$tmp/$file" | cut -d' ' -f1)"; fi
  [ "$got" = "$sum" ] || { rm -rf "$tmp"; die "$(t "받은 Node.js의 체크섬이 맞지 않습니다. 다시 실행해 보세요." "The checksum of the Node.js got does not match. Try again.")"; }
  mkdir "$tmp/node"
  tar -xzf "$tmp/$file" -C "$tmp/node" --strip-components 1 || { rm -rf "$tmp"; die "$(t "받은 Node.js를 풀지 못했습니다" "Could not unpack the Node.js got"): $file"; }
  "$tmp/node/bin/node" -v >/dev/null 2>&1 || { rm -rf "$tmp"; die "$(t "받은 Node.js가 이 컴퓨터에서 돌지 않습니다. 오래된 Linux(glibc 2.28 미만)일 수 있습니다. 배포판 패키지로 Node.js 24 이상을 설치하세요." "The Node.js got does not run here, as on an old Linux (glibc before 2.28). Install Node.js 24 or later from the distribution's packages.")"; }
  rm -rf "$LOCAL_NODE"
  mv "$tmp/node" "$LOCAL_NODE"
  rm -rf "$tmp"
  # Installed as root, the folder's owner runs it.
  [ "$OS" = Linux ] && [ "$(id -u)" = 0 ] && [ "${RUN_AS:-root}" != root ] && chown -R "$RUN_AS" "$LOCAL_NODE"
  echo "$(t "받았습니다" "Got it"): $LOCAL_NODE"
}
NODE="$(command -v node || true)"
if [ -z "$NODE" ] || [ "$(major_of "$NODE")" -lt 24 ]; then
  [ -n "$NODE" ] && echo "$(t "이 컴퓨터의 Node.js는 $("$NODE" -v)이라 쓰지 않습니다" "The Node.js of this computer is $("$NODE" -v), too old"): $NODE"
  # In the body of an if, not after || or && or in a condition, where set -e would not hold inside it.
  have=0
  [ -x "$LOCAL_NODE/bin/node" ] && [ "$(major_of "$LOCAL_NODE/bin/node")" -ge 24 ] && have=1
  if [ "$have" != 1 ]; then fetch_node; fi
  NODE="$LOCAL_NODE/bin/node"
fi
# npm, and the node it runs, from the same place.
export PATH="$(dirname "$NODE"):$PATH"
command -v npm >/dev/null || die "$(t "npm이 없습니다. Node.js를 다시 설치하세요." "npm is missing. Install Node.js again.")"
echo "node $("$NODE" -v) ($NODE)"

# Node.js has certificates of its own, and the root of a company's HTTPS inspection is not among them, even where the
# system trusts it: then it is given the system's, here for npm, and in the service for the server and the Update button.
# (NODE_EXTRA_CA_CERTS in .env would not do: Node reads it before the file.)
node_tls() { # [NAME=value] → 3 where the certificate of the npm registry is not trusted
  env "$@" "$NODE" -e "fetch('https://registry.npmjs.org/-/ping', { signal: AbortSignal.timeout(15000) }).then(() => process.exit(0), (e) => process.exit(/CERT|SELF_SIGNED|UNABLE_TO/.test(String(e.cause?.code ?? '')) ? 3 : 0))"
}
CA_KEY="" CA_VALUE=""
SYSTEM_CA=""
if [ "$OS" = Linux ]; then
  for f in /etc/ssl/certs/ca-certificates.crt /etc/pki/tls/certs/ca-bundle.crt; do [ -f "$f" ] && { SYSTEM_CA="$f"; break; }; done
fi
if ! node_tls; then
  if [ "$OS" = Darwin ]; then
    node_tls NODE_OPTIONS=--use-system-ca && { CA_KEY=NODE_OPTIONS; CA_VALUE=--use-system-ca; }
  elif [ -n "$SYSTEM_CA" ]; then
    if ! node_tls NODE_EXTRA_CA_CERTS="$SYSTEM_CA"; then trust_company_root registry.npmjs.org; fi
    node_tls NODE_EXTRA_CA_CERTS="$SYSTEM_CA" && { CA_KEY=NODE_EXTRA_CA_CERTS; CA_VALUE="$SYSTEM_CA"; }
  fi
  [ -n "$CA_KEY" ] || die "$(t "Node.js가 npm 저장소(registry.npmjs.org)의 인증서를 믿지 않습니다. 회사망의 HTTPS 검사라면 회사 루트 인증서를 시스템에 넣은 뒤 다시 실행하세요." "Node.js does not trust the certificate of the npm registry (registry.npmjs.org). For the HTTPS inspection of a company network, put the company's root certificate in the system, then run this again.")"
  export "$CA_KEY=$CA_VALUE"
  echo "$(t "회사망의 인증서를 쓰도록 Node.js에" "For the certificates of the company network, Node.js gets"): $CA_KEY=$CA_VALUE"
fi

cd "$APP"
[ -f package.json ] && [ -f server/index.ts ] || die "$(t "Mira Task 폴더에서 실행하세요" "Run it in the Mira Task folder"): $APP"

if [ ! -f "$ENV_FILE" ]; then
  say "$(t "처음 설정" "First setup")"
  port="$(ask "$(t '포트' 'Port')" "${MIRA_PORT:-4000}")"
  case "$port" in ''|*[!0-9]*) die "$(t "포트는 숫자여야 합니다" "The port has to be a number"): $port" ;; esac
  others="$(ask "$(t '같은 네트워크의 다른 컴퓨터에서 바로 접속하게 할까요? 같은 컴퓨터의 프록시나 Cloudflare 터널로만 들어오면 n (y/n)' \
    'Let other computers on the network connect directly? n if people come only through a proxy or a Cloudflare tunnel on this computer (y/n)')" "${MIRA_LAN:-y}")"
  case "$others" in y|Y|yes|예|ㅛ) host=0.0.0.0 ;; *) host=127.0.0.1 ;; esac
  llm="$(ask "$(t 'AI 서버(LM Studio·Ollama의 OpenAI 호환 주소). 없으면 그대로 Enter' 'AI server (the OpenAI-compatible address of LM Studio or Ollama). Press Enter if there is none')" "${MIRA_LLM_URL:-http://localhost:1234/v1}")"
  umask 077
  {
    t "# Mira Task 설정. 다른 값은 .env.example과 README의 설정 표를 보세요. 바꾼 뒤에는 ./install.sh를 다시 실행합니다." \
      "# Settings of Mira Task. For the others see .env.example and the settings table of the README. Run ./install.sh again after a change."; echo
    echo "PORT=$port"
    echo "HOST=$host"
    echo "DATA_DIR=$APP/data"
    echo "LLM_URL=$llm"
    t "# 알림 메일과 재설정 링크에 쓸 이 서버의 주소. 비우면 팀이 마지막으로 로그인한 주소를 씁니다." \
      "# The address of this server in notice mail and reset links. Empty, it is where the team last logged in from."; echo
    echo "# PUBLIC_URL=https://task.example.com"
    t "# 매일 한 번 더 백업할 다른 디스크의 폴더" "# A folder on another disk for one more backup every day"; echo
    echo "# BACKUP_DIR=/mnt/backup/mira"
  } > "$ENV_FILE"
  umask 022
  echo "$(t "만들었습니다" "Written"): $ENV_FILE"
else
  echo "$(t "설정은 그대로 둡니다" "Settings kept as they are"): $ENV_FILE"
fi

PORT="$(setting PORT)"; PORT="${PORT:-4000}"
HOST="$(setting HOST)"; HOST="${HOST:-127.0.0.1}"
DATA_DIR="$(setting DATA_DIR)"; DATA_DIR="${DATA_DIR:-$APP/data}"
case "$DATA_DIR" in /*) ;; *) DATA_DIR="$APP/$DATA_DIR" ;; esac

# Installed as root, the service runs as the owner of this folder, and so does the Update button, which installs the
# packages and builds the page again: they are made as that owner, or it could not replace them.
OWNER=()
if [ "$KIND" = systemd ] && [ "$(id -u)" = 0 ] && [ "$RUN_AS" != root ]; then
  # What an earlier install made as root.
  chown -R "$RUN_AS" "$APP/node_modules" "$APP/dist" 2>/dev/null || true
  OWNER=(runuser -u "$RUN_AS" --)
fi

say "$(t "패키지 설치" "Installing packages")"
${OWNER[@]+"${OWNER[@]}"} npm ci --no-audit --no-fund

say "$(t "화면 빌드" "Building the page")"
${OWNER[@]+"${OWNER[@]}"} npm run build

if [ -f "$DATA_DIR/mira.db" ]; then
  say "$(t "업데이트 전 백업" "Backing up before the update")"
  node --env-file="$ENV_FILE" server/backup.ts --auto
fi

if [ "$SERVICE" = 0 ] || [ "$KIND" = none ]; then
  [ "$KIND" = none ] && [ "$SERVICE" = 1 ] && t "systemd가 없어 서비스로 등록하지 않았습니다." "No service was registered: there is no systemd." && echo
  say "$(t "준비되었습니다" "Ready")"
  if [ "$NODE" = "$LOCAL_NODE/bin/node" ]; then
    echo "$(t "실행" "Run"): cd '$APP' && PATH=\"\$PWD/.node/bin:\$PATH\" npm start"
  else
    echo "$(t "실행" "Run"): cd '$APP' && npm start"
  fi
  echo "$(t "주소" "Address"): http://localhost:$PORT"
  exit 0
fi

mkdir -p "$APP/logs" "$DATA_DIR"
# Installed as root, the service runs as the owner of this folder, who has to read the settings and write the data.
if [ "$KIND" = systemd ] && [ "$(id -u)" = 0 ] && [ "$RUN_AS" != root ]; then
  chown "$RUN_AS" "$ENV_FILE"
  chown -R "$RUN_AS" "$APP/logs" "$DATA_DIR"
fi
say "$(t "서비스 등록" "Registering the service") ($KIND: $NAME)"
case "$KIND" in
  launchd)
    mkdir -p "$(dirname "$PLIST")"
    cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$NAME</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>--env-file=$ENV_FILE</string>
    <string>server/index.ts</string>
  </array>
  <key>WorkingDirectory</key><string>$APP</string>
  <key>EnvironmentVariables</key>
  <dict><key>NODE_ENV</key><string>production</string>${CA_KEY:+<key>$CA_KEY</key><string>$CA_VALUE</string>}</dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$APP/logs/server.log</string>
  <key>StandardErrorPath</key><string>$APP/logs/server.log</string>
</dict>
</plist>
PLIST
    plutil -lint "$PLIST" >/dev/null
    # The file may have changed: take the service down and up again.
    launchctl bootout "$DOMAIN/$NAME" 2>/dev/null || true
    for _ in 1 2 3 4 5; do launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null && break; sleep 1; done
    launchctl print "$DOMAIN/$NAME" >/dev/null 2>&1 || die "$(t "launchd에 올리지 못했습니다" "launchd did not take it"): $PLIST"
    LOGS="tail -f '$APP/logs/server.log'" ;;
  systemd)
    mkdir -p "$(dirname "$UNIT")"
    {
      echo "[Unit]"
      echo "Description=Mira Task"
      echo "After=network-online.target"
      echo "Wants=network-online.target"
      echo
      echo "[Service]"
      [ "$(id -u)" = 0 ] && echo "User=$RUN_AS"
      echo "WorkingDirectory=$APP"
      echo "Environment=NODE_ENV=production"
      [ -z "$CA_KEY" ] || echo "Environment=$CA_KEY=$CA_VALUE"
      echo "ExecStart=$NODE --env-file=$ENV_FILE server/index.ts"
      echo "Restart=always"
      echo "RestartSec=5"
      echo
      echo "[Install]"
      if [ "$(id -u)" = 0 ]; then echo "WantedBy=multi-user.target"; else echo "WantedBy=default.target"; fi
    } > "$UNIT"
    "${SCTL[@]}" daemon-reload
    "${SCTL[@]}" enable "$NAME" >/dev/null 2>&1
    "${SCTL[@]}" restart "$NAME"
    if [ "$(id -u)" = 0 ]; then
      LOGS="journalctl -u $NAME -f"
    else
      LOGS="journalctl --user -u $NAME -f"
      # Start at boot and stay on without a login, where the account may turn it on itself; else linger_note says how.
      [ "$LINGER" = yes ] || { loginctl enable-linger "$ME" 2>/dev/null && LINGER=yes; } || true
    fi ;;
esac

say "$(t "응답 확인" "Waiting for an answer")"
# Down to whether it serves the page just built, not the one before.
asset="$(grep -o 'assets/index-[^"]*\.js' dist/index.html | head -1)"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 \
    && curl -fsS "http://127.0.0.1:$PORT/" 2>/dev/null | grep -q "$asset"; then
    t "Mira Task가 응답합니다." "Mira Task answers."; echo
    echo "$(t "주소" "Address"): http://localhost:$PORT"
    if [ "$HOST" = 0.0.0.0 ]; then
      ip="$( (ipconfig getifaddr en0 || ipconfig getifaddr en1 || hostname -I | awk '{print $1}') 2>/dev/null | head -1 || true)"
      [ -n "$ip" ] && echo "$(t "다른 컴퓨터에서" "From other computers"): http://$ip:$PORT"
    fi
    curl -fsS "http://127.0.0.1:$PORT/api/me" 2>/dev/null | grep -q '"needsSetup":true' \
      && t "처음 만드는 계정이 슈퍼관리자가 됩니다. 바로 접속해서 만드세요." "The first account made is the super administrator. Open it now and make it." && echo
    echo "$(t "로그" "Logs"): $LOGS"
    echo "$(t "지우기: ./install.sh --uninstall (데이터는 남습니다)" "Remove: ./install.sh --uninstall (the data stays)")"
    linger_note
    # HTTPS in the network of a company, by Caddy on this server; on the internet a Cloudflare tunnel does it instead.
    case "$(setting PUBLIC_URL)" in https://*) ;; *)
      if [ "$(uname -s)" = Linux ] && [ "$SERVICE" = 1 ]; then
        echo
        https="$(ask "$(t '사내망에서 HTTPS로 쓰도록 이 서버에 Caddy를 설치할까요? 회사 인증서 파일이나 자동 발급으로 엽니다. 나중에는 ./install-https.sh (y/n)' \
          'Install Caddy on this server, for HTTPS in the network of the company? It opens with certificate files of the company or one got by itself. Later: ./install-https.sh (y/n)')" n)"
        case "$https" in y|Y|yes|예|ㅛ) exec "$APP/install-https.sh" ;; esac
      fi ;;
    esac
    exit 0
  fi
  sleep 1
done
echo "$(t "30초 안에 응답하지 않습니다. 로그를 보세요" "No answer within 30 seconds. See the logs"): $LOGS" >&2
[ "$KIND" = launchd ] && tail -20 "$APP/logs/server.log" >&2 || true
linger_note
exit 1
