#!/usr/bin/env bash
# Mira Task를 Docker로 설치하고 켭니다. 다시 실행하면 업데이트합니다.
#   ./install-docker.sh            설치·업데이트
#   ./install-docker.sh --ollama   AI(Ollama, Gemma 4 E4B와 bge-m3, 약 10GB)도 컨테이너로
#   ./install-docker.sh --image    이 폴더에서 빌드하지 않고 배포된 이미지를 받습니다
#   ./install-docker.sh -y         묻지 않고 기본값으로. 처음 설정의 기본값은 MIRA_PORT, PUBLIC_URL로 줍니다
# 이 폴더(저장소)에서 실행하면 이 폴더의 코드로 이미지를 빌드합니다. compose.yaml만 있는 폴더에서는
# 배포된 이미지(ghcr.io/snailjh/mira-task)를 받습니다. 설정은 이 폴더의 .env, 데이터는 mira-data 볼륨에 둡니다.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_URL="${MIRA_COMPOSE_URL:-https://raw.githubusercontent.com/snailjh/MiraTask/main/compose.yaml}"
ASK=1 OLLAMA=0 IMAGE=0
for arg in "$@"; do
  case "$arg" in
    -y|--yes) ASK=0 ;;
    --ollama) OLLAMA=1 ;;
    --image) IMAGE=1 ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "모르는 옵션입니다: $arg (도움말: ./install-docker.sh --help)"; exit 1 ;;
  esac
done
[ -t 0 ] || ASK=0

say() { printf '\n== %s\n' "$*"; }
die() { printf '\n설치하지 못했습니다: %s\n' "$*" >&2; exit 1; }
ask() {
  local answer=""
  if [ "$ASK" = 1 ]; then read -r -p "$1 [$2]: " answer || true; fi
  printf '%s' "${answer:-$2}"
}
setting() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -1 || true; }

cd "$DIR"

say "Docker 확인"
command -v docker >/dev/null || die "docker가 없습니다. Docker Desktop(Windows·Mac)이나 Docker Engine(Linux)을 설치하세요: https://docs.docker.com/get-docker/"
docker info >/dev/null 2>&1 || die "Docker가 켜져 있지 않습니다. Docker Desktop(또는 colima start, sudo systemctl start docker)으로 켜고 다시 실행하세요. Linux에서 권한 오류라면 sudo로 실행하거나 docker 그룹에 들어가세요."
version="$(docker compose version --short 2>/dev/null || true)"
[ -n "$version" ] || die "docker compose(v2)가 없습니다. Docker Compose 플러그인을 설치하세요."
# env_file의 required: false는 2.24부터 압니다.
IFS=. read -r cmaj cmin _ <<<"${version#v}"
[ "$cmaj" -gt 2 ] || { [ "$cmaj" = 2 ] && [ "$cmin" -ge 24 ]; } || die "Docker Compose 2.24 이상이 필요합니다. 지금은 $version입니다."
echo "Docker $(docker version --format '{{.Server.Version}}'), Compose $version"

if [ ! -f compose.yaml ]; then
  say "compose.yaml 받기"
  curl -fsSL "$COMPOSE_URL" -o compose.yaml || die "compose.yaml을 받지 못했습니다: $COMPOSE_URL"
fi

if [ ! -f .env ]; then
  say "처음 설정"
  port="$(ask '이 컴퓨터에서 쓸 포트' "${MIRA_PORT:-4000}")"
  case "$port" in ''|*[!0-9]*) die "포트는 숫자여야 합니다: $port" ;; esac
  url="$(ask '팀이 접속할 주소(알림 메일과 재설정 링크에 씁니다). 모르면 그대로 Enter' "${PUBLIC_URL:-}")"
  umask 077
  {
    echo "# Mira Task(Docker) 설정. 다른 값은 .env.example과 README의 설정 표를 보세요."
    echo "# 바꾼 뒤에는 ./install-docker.sh를 다시 실행합니다."
    echo "MIRA_PORT=$port"
    if [ -n "$url" ]; then echo "PUBLIC_URL=$url"; else echo "# PUBLIC_URL=https://task.example.com"; fi
    if [ "$OLLAMA" = 1 ]; then
      echo "COMPOSE_PROFILES=ollama"
      echo "LLM_URL=http://ollama:11434/v1"
      echo "EMBED_MODEL=bge-m3"
    else
      echo "# AI 서버. 기본은 이 컴퓨터의 LM Studio(http://host.docker.internal:1234/v1)입니다."
      echo "# LLM_URL=http://192.168.0.10:1234/v1"
    fi
  } > .env
  umask 022
  echo "만들었습니다: $DIR/.env"
else
  echo "설정은 그대로 둡니다: $DIR/.env"
  if [ "$OLLAMA" = 1 ] && ! grep -q '^COMPOSE_PROFILES=.*ollama' .env; then
    printf '\n# --ollama\nCOMPOSE_PROFILES=ollama\nLLM_URL=http://ollama:11434/v1\nEMBED_MODEL=bge-m3\n' >> .env
    echo "AI를 Ollama로 바꿨습니다(.env 끝에 추가)."
  fi
fi

PORT="$(setting MIRA_PORT)"; PORT="${PORT:-4000}"
case "$(setting LLM_URL)" in
  *localhost*|*127.0.0.1*)
    echo "주의: .env의 LLM_URL이 localhost입니다. 컨테이너 안의 localhost는 컨테이너 자신이라 AI 서버에 닿지 않습니다."
    echo "      이 컴퓨터의 AI 서버라면 http://host.docker.internal:1234/v1 로 바꾸세요." ;;
esac

# 지금 돌고 있으면, 새 버전으로 바꾸기 전에 백업합니다.
if [ -n "$(docker compose ps -q --status running app 2>/dev/null)" ]; then
  say "업데이트 전 백업"
  docker compose exec -T app node server/backup.ts --auto || echo "백업하지 못했습니다. 계속합니다(서버도 DB가 바뀌기 전에 백업합니다)."
fi

if [ "$IMAGE" = 0 ] && [ -f Dockerfile ] && [ -f server/index.ts ]; then
  say "이 폴더의 코드로 이미지 빌드"
  docker compose build app
else
  say "배포된 이미지 받기"
  docker compose pull app || die "이미지를 받지 못했습니다. 저장소가 비공개이면 이미지도 받을 수 없습니다. 저장소를 받아(git clone) 그 폴더에서 ./install-docker.sh를 실행하면 직접 빌드합니다."
fi

say "켜기"
docker compose up -d

if grep -q '^COMPOSE_PROFILES=.*ollama' .env; then
  echo "Ollama 모델을 처음 받는 데는 시간이 걸립니다(약 10GB). 보기: docker compose logs -f ollama-models"
fi

say "응답 확인"
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    echo "Mira Task가 응답합니다."
    echo "주소: http://localhost:$PORT"
    ip="$( (ipconfig getifaddr en0 || ipconfig getifaddr en1 || hostname -I | awk '{print $1}') 2>/dev/null | head -1 || true)"
    [ -n "$ip" ] && echo "다른 컴퓨터에서: http://$ip:$PORT"
    curl -fsS "http://127.0.0.1:$PORT/api/me" 2>/dev/null | grep -q '"needsSetup":true' \
      && echo "처음 만드는 계정이 슈퍼관리자가 됩니다. 바로 접속해서 만드세요."
    echo "로그: docker compose logs -f app"
    echo "끄기: docker compose down (데이터는 mira-data 볼륨에 남습니다)"
    exit 0
  fi
  sleep 1
done
echo "60초 안에 응답하지 않습니다. 로그:" >&2
docker compose logs --tail 30 app >&2 || true
exit 1
