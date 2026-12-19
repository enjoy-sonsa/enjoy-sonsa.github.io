# 관리자 화면 설정 메모

관리자 주소: https://enjoysonsa.com/admin/

## 운영 방식
- 게시글은 `_posts/`에 마크다운으로 저장합니다.
- 관리자 화면의 게시글 작성·수정은 편집 워크플로로 검토용 변경사항을 만듭니다.
- 검토 후 승인·병합해야 공개 사이트의 `main`에 반영됩니다.
- 이미 공개된 글을 수정하거나 삭제하는 작업도 승인 전에는 공개 사이트에 반영되지 않습니다.

## GitHub / Decap 설정
- 저장소: `enjoy-sonsa/enjoy-sonsa.github.io`
- 공개 브랜치: `main`
- 관리자 경로: `/admin/`
- 인증 주소: `https://enjoysonsa-cms-auth.skyleap-45b.workers.dev`

## Cloudflare Worker 인증 설정
Worker 소스는 `cloudflare-worker/worker.js`입니다.
Cloudflare 대시보드의 해당 Worker 코드 편집기에 이 파일 내용을 반영한 뒤 다음 두 값을 **일반 텍스트 변수가 아닌 Secret(비밀)** 로 등록해야 합니다.
- `GITHUB_OAUTH_ID`
- `GITHUB_OAUTH_SECRET`

비밀값은 GitHub 저장소나 공개 설정 파일에 절대 기록하지 않습니다.

GitHub OAuth 앱 설정:
- Homepage URL: `https://enjoysonsa-cms-auth.skyleap-45b.workers.dev`
- Authorization callback URL: `https://enjoysonsa-cms-auth.skyleap-45b.workers.dev/callback?provider=github`

## 주의
- 현재 테스트 브랜치의 설정입니다. 이 브랜치만으로 운영 홈페이지의 관리자 화면이 활성화되지는 않습니다.
- OAuth 앱과 Cloudflare Secret 등록, Worker 코드 교체 및 로그인 검증이 끝나기 전에는 관리자 주소를 공개하거나 운영 배포하지 않습니다.
- Cloudflare 계정 비밀번호, GitHub 토큰, OAuth Client Secret을 채팅에 보내지 마세요.
