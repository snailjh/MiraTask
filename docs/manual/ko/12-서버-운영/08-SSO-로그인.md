# SSO 로그인

## 이럴 때 씁니다

Google Workspace, Microsoft Entra, Keycloak 같은 회사 계정으로 로그인하게 할 때 씁니다.

## 하는 법

1. 회사의 로그인 서버(OpenID Connect)에 Mira Task를 웹 앱(클라이언트 시크릿이 있는 앱)으로 등록합니다.
2. 리디렉션 URI를 `https://<이 서버 주소>/api/oidc/callback`으로 넣습니다.
3. `.env`에 `OIDC_ISSUER`(발급자 주소), `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`을 넣고, 버튼 이름을 `OIDC_NAME=Google`처럼 정한 뒤 서버를 다시 시작합니다.
4. 로그인 화면에 "Google 계정으로 로그인" 같은 버튼이 생깁니다.

## 알아 둘 점

- SSO로 로그인하면 로그인 서버가 확인해 준 이메일과 같은 계정으로 들어가고, 그다음부터는 로그인 서버의 사용자 ID로 이어집니다.
- 초대 없이 새로 가입되지는 않습니다. 새 사람은 초대 링크를 열고 거기서 SSO 버튼으로 가입합니다.
- 2단계 인증을 켠 사람은 SSO 다음에 인증 앱의 코드도 넣습니다.
- Microsoft Entra처럼 `email_verified`를 보내지 않는 로그인 서버는 `OIDC_TRUST_EMAIL=on`이 필요합니다.
- 연결은 **내 계정 → 보안**의 **연결된 SSO 계정**에서 끊을 수 있습니다.

## 관련 페이지

- [서버 설정 (.env)](page:서버-설정)
- [팀원 초대하기](page:팀원-초대)
