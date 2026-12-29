# HTTPS로 열기

## 이럴 때 씁니다

팀원이 다른 컴퓨터에서 안전하게 접속하게 할 때 씁니다. HTTP로 열면 비밀번호와 쿠키가 네트워크에서 그대로 보이고, 브라우저 알림을 켤 수 없습니다.

## 세 가지 방법

**1. 인터넷에 열 때: Cloudflare 터널**

- 서버의 `cloudflared`가 Cloudflare 쪽으로 연결을 열고, Cloudflare가 도메인의 인증서를 맡습니다. 포트를 열 필요가 없습니다.
- `HOST=127.0.0.1`은 그대로 두고, Cloudflare Zero Trust에서 도메인을 `http://localhost:4000`으로 보내는 터널을 만든 뒤, `.env`에 `PUBLIC_URL=https://task.example.com`을 넣습니다.
- 무료 요금제에서는 한 번에 100MB까지 올릴 수 있습니다. 파일 하나의 한도도 100MB라 맞습니다.

**2. 사내망에서: 회사 프록시 뒤에 두기**

회사에 인증서를 가진 프록시(nginx, Apache, F5, IIS 등)가 있다면 그 프록시가 Mira Task로 넘기게 합니다. Mira Task에는 `HOST=0.0.0.0`, 프록시 주소를 담은 `TRUSTED_PROXIES`, `PUBLIC_URL`을 넣고, 방화벽은 그 포트를 프록시에만 엽니다.

**3. 같은 서버에 Caddy 두기 (Linux)**

```sh
./install-https.sh --domain task.example.co.kr --cert fullchain.pem --key privkey.pem
./install-https.sh --domain task.example.co.kr --pfx company.pfx
./install-https.sh --domain task.example.com --auto      # Let's Encrypt
```

Caddy를 설치하고, 인증서가 맞는지 확인하고, 설정을 쓰고, 방화벽의 80·443번을 엽니다. 인증서를 새로 받으면 같은 명령을 다시 실행합니다.

## 어떤 프록시든 지킬 것

- `X-Forwarded-For`와 `X-Forwarded-Proto: https`를 보내고, `Host`는 그대로 넘깁니다.
- 응답을 모아 두지 않습니다(버퍼링 끄기). 화면은 `/api/events`의 긴 응답으로 바뀐 내용을 받습니다.
- 100MB까지 올릴 수 있게 합니다.

## 알아 둘 점

- 인증서 파일에는 서버 인증서 뒤에 중간 인증서를 붙이세요. 없으면 휴대폰과 일부 프로그램에서 열리지 않습니다.
- 공인 인증서의 유효기간은 해마다 짧아집니다(2027년 3월부터 100일). 자동 갱신을 쓰거나 회사 자체 인증기관의 인증서를 쓰세요.
- 만료일 확인: `openssl s_client -connect <도메인>:443 -servername <도메인> </dev/null 2>/dev/null | openssl x509 -noout -enddate`

## 관련 페이지

- [서버 설정 (.env)](page:서버-설정)
- [설치하기](page:설치)
