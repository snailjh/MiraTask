#!/usr/bin/env bash
# Installs and starts Mira Task with Docker; run again, it updates. See ./install-docker.sh --help.
# It speaks Korean where the language of the computer is Korean, and English elsewhere; MIRA_LANG=ko or en chooses.
set -euo pipefail

case "${MIRA_LANG:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}" in ko*) KO=1 ;; *) KO=0 ;; esac
# t KOREAN ENGLISH: the one of the language chosen.
t() { if [ "$KO" = 1 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
usage() {
  if [ "$KO" = 1 ]; then cat <<'HELP'
Mira Task를 Docker로 설치하고 켭니다. 다시 실행하면 업데이트합니다.
  ./install-docker.sh            설치·업데이트
  ./install-docker.sh --ollama   AI(Ollama, Gemma 4 E4B와 bge-m3, 약 10GB)도 컨테이너로
  ./install-docker.sh --image    이 폴더에서 빌드하지 않고 배포된 이미지를 받습니다
  ./install-docker.sh -y         묻지 않고 기본값으로. 처음 설정의 기본값은 MIRA_PORT, PUBLIC_URL로 줍니다
이 폴더(저장소)에서 실행하면 이 폴더의 코드로 이미지를 빌드합니다. compose.yaml만 있는 폴더에서는
배포된 이미지(ghcr.io/snailjh/miratask)를 받습니다. 설정은 이 폴더의 .env, 데이터는 mira-data 볼륨에 둡니다.
안내는 컴퓨터의 언어를 따릅니다. MIRA_LANG=ko 또는 MIRA_LANG=en으로 고릅니다.
HELP
  else cat <<'HELP'
Installs and starts Mira Task with Docker. Run it again to update.
  ./install-docker.sh            Install or update
  ./install-docker.sh --ollama   The AI in a container too (Ollama, with Gemma 4 E4B and bge-m3, about 10 GB)
  ./install-docker.sh --image    Take the released image instead of building from this folder
  ./install-docker.sh -y         Ask nothing and take the defaults. MIRA_PORT and PUBLIC_URL give the defaults of
                                 the first setup
Run in this folder (the repository), it builds the image from the code here. In a folder with only compose.yaml it
takes the released image (ghcr.io/snailjh/miratask). Settings go in the .env of this folder, data in the mira-data
volume.
Messages follow the language of the computer. MIRA_LANG=ko or MIRA_LANG=en chooses.
HELP
  fi
}

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_URL="${MIRA_COMPOSE_URL:-https://raw.githubusercontent.com/snailjh/MiraTask/main/compose.yaml}"
ASK=1 OLLAMA=0 IMAGE=0
for arg in "$@"; do
  case "$arg" in
    -y|--yes) ASK=0 ;;
    --ollama) OLLAMA=1 ;;
    --image) IMAGE=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "$(t "모르는 옵션입니다: $arg (도움말: ./install-docker.sh --help)" "Unknown option: $arg (help: ./install-docker.sh --help)")"; exit 1 ;;
  esac
done
[ -t 0 ] || ASK=0

say() { printf '\n== %s\n' "$*"; }
die() { printf '\n%s: %s\n' "$(t '설치하지 못했습니다' 'Could not install')" "$*" >&2; exit 1; }
ask() {
  local answer=""
  if [ "$ASK" = 1 ]; then read -r -p "$1 [$2]: " answer || true; fi
  printf '%s' "${answer:-$2}"
}
setting() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -1 || true; }

cd "$DIR"

say "$(t "Docker 확인" "Checking Docker")"
command -v docker >/dev/null || die "$(t "docker가 없습니다. Docker Desktop(Windows·Mac)이나 Docker Engine(Linux)을 설치하세요" "docker is missing. Install Docker Desktop (Windows, Mac) or Docker Engine (Linux)"): https://docs.docker.com/get-docker/"
docker info >/dev/null 2>&1 || die "$(t "Docker가 켜져 있지 않습니다. Docker Desktop(또는 colima start, sudo systemctl start docker)으로 켜고 다시 실행하세요. Linux에서 권한 오류라면 sudo로 실행하거나 docker 그룹에 들어가세요." \
  "Docker is not running. Start it with Docker Desktop (or colima start, sudo systemctl start docker) and run this again. On Linux, if permission is denied, run with sudo or join the docker group.")"
# Docker Desktop has logins kept by a helper of its own, in ~/.docker/bin, which a terminal opened before it was
# installed does not have on PATH yet: pulling or building then fails with "docker-credential-desktop not found".
CONF="${DOCKER_CONFIG:-$HOME/.docker}/config.json"
helper="$(sed -n 's/.*"credsStore"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$CONF" 2>/dev/null | head -1 || true)"
if [ -n "$helper" ] && ! command -v "docker-credential-$helper" >/dev/null; then
  if [ -x "$HOME/.docker/bin/docker-credential-$helper" ]; then
    export PATH="$PATH:$HOME/.docker/bin"
  else
    die "$(t "Docker 설정($CONF)이 로그인 정보를 docker-credential-${helper}로 다루라고 하는데, 그 프로그램이 없습니다. Docker Desktop을 막 설치했다면 터미널을 새로 열고 다시 실행하세요. Docker Desktop을 지웠다면 그 파일에서 \"credsStore\" 줄을 지우세요." \
      "The Docker settings ($CONF) have logins kept by docker-credential-$helper, which is not installed. If Docker Desktop was just installed, open a new terminal and run this again. If Docker Desktop was removed, delete the \"credsStore\" line of that file.")"
  fi
fi
version="$(docker compose version --short 2>/dev/null || true)"
[ -n "$version" ] || die "$(t "docker compose(v2)가 없습니다. Docker Compose 플러그인을 설치하세요." "docker compose (v2) is missing. Install the Docker Compose plugin.")"
# required: false of env_file needs 2.24.
IFS=. read -r cmaj cmin _ <<<"${version#v}"
[ "$cmaj" -gt 2 ] || { [ "$cmaj" = 2 ] && [ "$cmin" -ge 24 ]; } || die "$(t "Docker Compose 2.24 이상이 필요합니다. 지금은 ${version}입니다." "Docker Compose 2.24 or later is needed. This is $version.")"
echo "Docker $(docker version --format '{{.Server.Version}}'), Compose $version"

if [ ! -f compose.yaml ]; then
  say "$(t "compose.yaml 받기" "Downloading compose.yaml")"
  curl -fsSL "$COMPOSE_URL" -o compose.yaml || die "$(t "compose.yaml을 받지 못했습니다" "Could not download compose.yaml"): $COMPOSE_URL"
fi

if [ ! -f .env ]; then
  say "$(t "처음 설정" "First setup")"
  port="$(ask "$(t '이 컴퓨터에서 쓸 포트' 'Port on this computer')" "${MIRA_PORT:-4000}")"
  case "$port" in ''|*[!0-9]*) die "$(t "포트는 숫자여야 합니다" "The port has to be a number"): $port" ;; esac
  url="$(ask "$(t '팀이 접속할 주소(알림 메일과 재설정 링크에 씁니다). 모르면 그대로 Enter' 'The address the team opens (for notice mail and reset links). Press Enter if not known')" "${PUBLIC_URL:-}")"
  umask 077
  {
    t "# Mira Task(Docker) 설정. 다른 값은 .env.example과 README의 설정 표를 보세요." \
      "# Settings of Mira Task (Docker). For the others see .env.example and the settings table of the README."; echo
    t "# 바꾼 뒤에는 ./install-docker.sh를 다시 실행합니다." "# Run ./install-docker.sh again after a change."; echo
    echo "MIRA_PORT=$port"
    if [ -n "$url" ]; then echo "PUBLIC_URL=$url"; else echo "# PUBLIC_URL=https://task.example.com"; fi
    if [ "$OLLAMA" = 1 ]; then
      echo "COMPOSE_PROFILES=ollama"
      echo "LLM_URL=http://ollama:11434/v1"
      echo "EMBED_MODEL=bge-m3"
    else
      t "# AI 서버. 기본은 이 컴퓨터의 LM Studio(http://host.docker.internal:1234/v1)입니다." \
        "# The AI server. By default LM Studio on this computer (http://host.docker.internal:1234/v1)."; echo
      echo "# LLM_URL=http://192.168.0.10:1234/v1"
    fi
  } > .env
  umask 022
  echo "$(t "만들었습니다" "Written"): $DIR/.env"
else
  echo "$(t "설정은 그대로 둡니다" "Settings kept as they are"): $DIR/.env"
  if [ "$OLLAMA" = 1 ] && ! grep -q '^COMPOSE_PROFILES=.*ollama' .env; then
    printf '\n# --ollama\nCOMPOSE_PROFILES=ollama\nLLM_URL=http://ollama:11434/v1\nEMBED_MODEL=bge-m3\n' >> .env
    t "AI를 Ollama로 바꿨습니다(.env 끝에 추가)." "The AI is now Ollama (added at the end of .env)."; echo
  fi
fi

PORT="$(setting MIRA_PORT)"; PORT="${PORT:-4000}"
case "$(setting LLM_URL)" in
  *localhost*|*127.0.0.1*)
    t "주의: .env의 LLM_URL이 localhost입니다. 컨테이너 안의 localhost는 컨테이너 자신이라 AI 서버에 닿지 않습니다." \
      "Note: LLM_URL in .env is localhost. Inside the container localhost is the container itself, not the AI server."; echo
    t "      이 컴퓨터의 AI 서버라면 http://host.docker.internal:1234/v1 로 바꾸세요." \
      "      For an AI server on this computer, change it to http://host.docker.internal:1234/v1."; echo ;;
esac

# Running now: back up before the new version takes over.
if [ -n "$(docker compose ps -q --status running app 2>/dev/null)" ]; then
  say "$(t "업데이트 전 백업" "Backing up before the update")"
  docker compose exec -T app node server/backup.ts --auto \
    || { t "백업하지 못했습니다. 계속합니다(서버도 DB가 바뀌기 전에 백업합니다)." "Could not back up. Going on (the server also backs up before the database changes)."; echo; }
fi

if [ "$IMAGE" = 0 ] && [ -f Dockerfile ] && [ -f server/index.ts ]; then
  say "$(t "이 폴더의 코드로 이미지 빌드" "Building the image from the code here")"
  docker compose build app
else
  say "$(t "배포된 이미지 받기" "Pulling the released image")"
  docker compose pull app || die "$(t "이미지를 받지 못했습니다. 저장소를 받아(git clone) 그 폴더에서 ./install-docker.sh를 실행하면 직접 빌드합니다." \
    "Could not pull the image. Clone the repository (git clone) and run ./install-docker.sh in it to build the image there.")"
fi

say "$(t "켜기" "Starting")"
docker compose up -d

if grep -q '^COMPOSE_PROFILES=.*ollama' .env; then
  echo "$(t "Ollama 모델을 처음 받는 데는 시간이 걸립니다(약 10GB). 보기" "The first download of the Ollama models takes a while (about 10 GB). Watch it"): docker compose logs -f ollama-models"
fi

say "$(t "응답 확인" "Waiting for an answer")"
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    t "Mira Task가 응답합니다." "Mira Task answers."; echo
    echo "$(t "주소" "Address"): http://localhost:$PORT"
    ip="$( (ipconfig getifaddr en0 || ipconfig getifaddr en1 || hostname -I | awk '{print $1}') 2>/dev/null | head -1 || true)"
    [ -n "$ip" ] && echo "$(t "다른 컴퓨터에서" "From other computers"): http://$ip:$PORT"
    curl -fsS "http://127.0.0.1:$PORT/api/me" 2>/dev/null | grep -q '"needsSetup":true' \
      && t "처음 만드는 계정이 슈퍼관리자가 됩니다. 바로 접속해서 만드세요." "The first account made is the super administrator. Open it now and make it." && echo
    echo "$(t "로그" "Logs"): docker compose logs -f app"
    echo "$(t "끄기: docker compose down (데이터는 mira-data 볼륨에 남습니다)" "Stop: docker compose down (the data stays in the mira-data volume)")"
    exit 0
  fi
  sleep 1
done
echo "$(t "60초 안에 응답하지 않습니다. 로그:" "No answer within 60 seconds. Logs:")" >&2
docker compose logs --tail 30 app >&2 || true
exit 1
