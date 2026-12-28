#!/usr/bin/env bash
# Mira Task를 이 폴더에서 바로 실행하도록 설치합니다(Docker 없이, Node.js로).
#   ./install.sh               설치. 다시 실행하면 업데이트(git pull 뒤에 실행하세요)
#   ./install.sh --no-service  서비스로 등록하지 않고 빌드만
#   ./install.sh --uninstall   서비스만 지웁니다. 데이터와 .env는 그대로 둡니다
#   ./install.sh -y            묻지 않고 기본값으로. 처음 설정의 기본값은 MIRA_PORT, MIRA_LAN(y/n), MIRA_LLM_URL로 줍니다
# 하는 일: Node 24 확인 → npm ci → 빌드 → .env 만들기(처음 한 번) → 기존 DB 백업 →
#          서비스 등록(macOS는 launchd, Linux는 systemd) → 응답 확인.
# 데이터는 .env의 DATA_DIR(기본: 이 폴더의 data)에, 설정은 이 폴더의 .env에 둡니다.
set -euo pipefail

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NAME="${MIRA_SERVICE:-mira-task}"
ENV_FILE="$APP/.env"
ASK=1 SERVICE=1 UNINSTALL=0
for arg in "$@"; do
  case "$arg" in
    -y|--yes) ASK=0 ;;
    --no-service) SERVICE=0 ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "모르는 옵션입니다: $arg (도움말: ./install.sh --help)"; exit 1 ;;
  esac
done
[ -t 0 ] || ASK=0

say() { printf '\n== %s\n' "$*"; }
die() { printf '\n설치하지 못했습니다: %s\n' "$*" >&2; exit 1; }
ask() { # 질문, 기본값 → 답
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
    fi ;;
  *) die "이 스크립트는 macOS와 Linux용입니다. Windows에서는 Docker(install-docker.sh)나 WSL을 쓰거나, npm install, npm run build, npm start로 실행하세요." ;;
esac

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
  [ "$KIND" = none ] && die "이 컴퓨터에는 지울 서비스가 없습니다."
  remove_service
  echo "서비스 $NAME 을(를) 지웠습니다. 데이터와 .env는 그대로 있습니다: $APP"
  exit 0
fi

say "Node.js 확인"
NODE="$(command -v node || true)"
[ -n "$NODE" ] || die "node가 없습니다. Node.js 24 이상을 설치하세요: https://nodejs.org (macOS: brew install node)"
major="$("$NODE" -p 'process.versions.node.split(".")[0]')"
[ "$major" -ge 24 ] || die "Node.js 24 이상이 필요합니다. 지금은 $("$NODE" -v)입니다."
command -v npm >/dev/null || die "npm이 없습니다. Node.js를 다시 설치하세요."
echo "node $("$NODE" -v) ($NODE)"

cd "$APP"
[ -f package.json ] && [ -f server/index.ts ] || die "Mira Task 폴더에서 실행하세요: $APP"

if [ ! -f "$ENV_FILE" ]; then
  say "처음 설정"
  port="$(ask '포트' "${MIRA_PORT:-4000}")"
  case "$port" in ''|*[!0-9]*) die "포트는 숫자여야 합니다: $port" ;; esac
  others="$(ask '같은 네트워크의 다른 컴퓨터에서 바로 접속하게 할까요? 같은 컴퓨터의 프록시나 Cloudflare 터널로만 들어오면 n (y/n)' "${MIRA_LAN:-y}")"
  case "$others" in y|Y|yes|예|ㅛ) host=0.0.0.0 ;; *) host=127.0.0.1 ;; esac
  llm="$(ask 'AI 서버(LM Studio·Ollama의 OpenAI 호환 주소). 없으면 그대로 Enter' "${MIRA_LLM_URL:-http://localhost:1234/v1}")"
  umask 077
  cat > "$ENV_FILE" <<ENV
# Mira Task 설정. 다른 값은 .env.example과 README의 설정 표를 보세요. 바꾼 뒤에는 ./install.sh를 다시 실행합니다.
PORT=$port
HOST=$host
DATA_DIR=$APP/data
LLM_URL=$llm
# 알림 메일과 재설정 링크에 쓸 이 서버의 주소. 비우면 팀이 마지막으로 로그인한 주소를 씁니다.
# PUBLIC_URL=https://task.example.com
# 매일 한 번 더 백업할 다른 디스크의 폴더
# BACKUP_DIR=/mnt/backup/mira
ENV
  umask 022
  echo "만들었습니다: $ENV_FILE"
else
  echo "설정은 그대로 둡니다: $ENV_FILE"
fi

PORT="$(setting PORT)"; PORT="${PORT:-4000}"
HOST="$(setting HOST)"; HOST="${HOST:-127.0.0.1}"
DATA_DIR="$(setting DATA_DIR)"; DATA_DIR="${DATA_DIR:-$APP/data}"
case "$DATA_DIR" in /*) ;; *) DATA_DIR="$APP/$DATA_DIR" ;; esac

say "패키지 설치"
npm ci --no-audit --no-fund

say "화면 빌드"
npm run build

if [ -f "$DATA_DIR/mira.db" ]; then
  say "업데이트 전 백업"
  node --env-file="$ENV_FILE" server/backup.ts --auto
fi

if [ "$SERVICE" = 0 ] || [ "$KIND" = none ]; then
  [ "$KIND" = none ] && [ "$SERVICE" = 1 ] && echo "systemd가 없어 서비스로 등록하지 않았습니다."
  say "준비되었습니다"
  echo "실행: cd '$APP' && npm start"
  echo "주소: http://localhost:$PORT"
  exit 0
fi

mkdir -p "$APP/logs" "$DATA_DIR"
# root로 설치하면 서비스는 이 폴더의 주인으로 돕니다. 그 사람이 설정을 읽고 데이터를 쓸 수 있어야 합니다.
if [ "$KIND" = systemd ] && [ "$(id -u)" = 0 ] && [ "$RUN_AS" != root ]; then
  chown "$RUN_AS" "$ENV_FILE"
  chown -R "$RUN_AS" "$APP/logs" "$DATA_DIR"
fi
say "서비스 등록 ($KIND: $NAME)"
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
  <dict><key>NODE_ENV</key><string>production</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$APP/logs/server.log</string>
  <key>StandardErrorPath</key><string>$APP/logs/server.log</string>
</dict>
</plist>
PLIST
    plutil -lint "$PLIST" >/dev/null
    # 설정 파일이 바뀌었을 수 있으니 내렸다가 다시 올립니다.
    launchctl bootout "$DOMAIN/$NAME" 2>/dev/null || true
    for _ in 1 2 3 4 5; do launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null && break; sleep 1; done
    launchctl print "$DOMAIN/$NAME" >/dev/null 2>&1 || die "launchd에 올리지 못했습니다: $PLIST"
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
      # 로그인하지 않아도 부팅하면 켜지게 합니다. 권한이 없으면 방법만 알려 줍니다.
      if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != yes ]; then
        loginctl enable-linger "$USER" 2>/dev/null \
          || echo "로그인하지 않아도 부팅할 때 켜지게 하려면: sudo loginctl enable-linger $USER"
      fi
    fi ;;
esac

say "응답 확인"
# 앞 버전이 아니라 방금 빌드한 화면을 내보내는지까지 봅니다.
asset="$(grep -o 'assets/index-[^"]*\.js' dist/index.html | head -1)"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 \
    && curl -fsS "http://127.0.0.1:$PORT/" 2>/dev/null | grep -q "$asset"; then
    echo "Mira Task가 응답합니다."
    echo "주소: http://localhost:$PORT"
    if [ "$HOST" = 0.0.0.0 ]; then
      ip="$( (ipconfig getifaddr en0 || ipconfig getifaddr en1 || hostname -I | awk '{print $1}') 2>/dev/null | head -1 || true)"
      [ -n "$ip" ] && echo "다른 컴퓨터에서: http://$ip:$PORT"
    fi
    curl -fsS "http://127.0.0.1:$PORT/api/me" 2>/dev/null | grep -q '"needsSetup":true' \
      && echo "처음 만드는 계정이 슈퍼관리자가 됩니다. 바로 접속해서 만드세요."
    echo "로그: $LOGS"
    echo "지우기: ./install.sh --uninstall (데이터는 남습니다)"
    exit 0
  fi
  sleep 1
done
echo "30초 안에 응답하지 않습니다. 로그를 보세요: $LOGS" >&2
[ "$KIND" = launchd ] && tail -20 "$APP/logs/server.log" >&2 || true
exit 1
