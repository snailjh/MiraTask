# Docker로 설치하기

## 이럴 때 씁니다

Node.js를 따로 설치하고 싶지 않거나, 다른 서비스도 Docker로 돌리는 컴퓨터에 설치할 때 씁니다.

## 하는 법

```sh
git clone https://github.com/snailjh/MiraTask.git && cd MiraTask
./install-docker.sh
```

- Docker와 Docker Compose 2.24 이상을 확인하고, 이미지를 빌드해서 켭니다. `--image`를 주면 빌드하지 않고 배포된 이미지를 받습니다.
- 매일 백업을 한 벌 더 남길 이 컴퓨터의 폴더를 묻습니다. 외장 디스크나 NAS의 폴더면 더 좋습니다.
- `http://<서버 주소>:4000`으로 접속합니다. 데이터는 `mira-data` 볼륨에 있습니다.

## AI까지 Docker로

`./install-docker.sh --ollama`로 설치하면 Ollama도 함께 돌리고, 처음 시작할 때 Gemma 4 E4B와 bge-m3 모델을 받습니다(약 10GB). Mac의 Docker는 GPU를 쓰지 못하므로, Mac에서는 LM Studio나 Ollama를 직접 설치합니다.

## 알아 둘 점

- `.env`의 설정은 모두 서버에 전달됩니다. 포트는 `MIRA_PORT`로 바꾸고, `MIRA_VERSION`으로 버전을 고정합니다.
- 볼륨은 Docker 안에 있어서, Docker Desktop을 초기화하거나 `docker compose down -v`를 하면 그 안의 백업까지 사라집니다. 스크립트가 묻는 바깥 백업 폴더를 꼭 정하세요.
- Docker로 설치한 서버는 **업데이트** 버튼 대신 명령으로 올립니다. [명령줄로 업데이트](page:명령줄-업데이트)를 보세요.
- Windows에서는 `.\install-docker.ps1`을 씁니다.

## 관련 페이지

- [설치하기](page:설치)
- [AI 서버 준비](page:AI-서버-준비)
