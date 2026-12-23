# 관리자 화면 설정 메모

관리자 주소: https://enjoysonsa.com/admin/

## 운영 방식
- 게시글은 `_posts/`에 마크다운으로 저장합니다.
- 관리자 화면의 게시글 작성·수정은 편집 워크플로로 검토용 변경사항을 만듭니다.
- CMS에서 게시를 눌러도 현재 대상은 `cms-admin-test`입니다. 공개 사이트는 별도 검토와 명시적 승인 후 `main`에 병합될 때만 바뀝니다.
- 이미 공개된 글을 수정하거나 삭제하는 작업도 승인 전에는 공개 사이트에 반영되지 않습니다.

## 글 작성 시 자동화
- 제목, 게시일, 검색 설명, 분야, 본문을 입력합니다.
- 대표 이미지는 목록과 공유 미리보기에 표시됩니다. 유튜브 주소는 선택 입력란에 공유 링크를 넣으면 영상이 자동 삽입됩니다.
- 작성자, 전화·카카오톡 상담 안내, 글 목록 이동 링크는 모든 게시글에 자동 추가됩니다.
- 사진·의료기록 등은 공개 저장소에 올라가므로 개인정보가 가려진 공개 승인 자료만 등록합니다. 증거 원본은 별도로 보관하고, 공개용 JPEG 사본은 EXIF/GPS·XMP·IPTC·주석 등 불필요한 메타데이터를 정리한 뒤 등록합니다. 빌드 검증은 게시글의 로컬 JPEG 메타데이터를 검사합니다. 이미지 안의 개인정보나 워터마크는 게시 전 별도 육안 확인이 필요합니다.
- CCTV는 공개 승인 영상만 사용합니다. 모바일 호환용 H.264/AAC MP4 사본에 원본 영상 비율을 유지한 인라인 재생(playsinline)과 확대 없는 맞춤 표시를 적용하고, 원본 영상 링크를 함께 남길 수 있습니다.
- 게시 후 빌드 검증에서 이미지·링크·사이트맵·상담 안내를 확인합니다.

## GitHub / Decap 설정
- 저장소: `enjoy-sonsa/enjoy-sonsa.github.io`
- 공개 브랜치: `main`
- 관리자 경로: `/admin/`
- 인증 주소: `https://enjoysonsa-cms-auth.skyleap-45b.workers.dev`

## Cloudflare Worker 인증 설정
Worker 소스는 `cloudflare-worker/worker.js`입니다.
Cloudflare 대시보드의 해당 Worker 코드 편집기에 이 파일 내용을 반영한 뒤 다음 환경변수 이름이 Worker 코드와 일치해야 합니다.
- `GITHUB_OAUTH_ID`: 일반 변수 또는 Secret으로 등록
- `GITHUB_OAUTH_SECRET`: Secret(비밀)로 등록

비밀값은 GitHub 저장소나 공개 설정 파일에 절대 기록하지 않습니다.

GitHub OAuth 앱 설정:
- Homepage URL: `https://enjoysonsa-cms-auth.skyleap-45b.workers.dev`
- Authorization callback URL: `https://enjoysonsa-cms-auth.skyleap-45b.workers.dev/callback`

## 주의
- 현재 테스트 브랜치의 설정입니다. 이 브랜치만으로 운영 홈페이지의 관리자 화면이 활성화되지는 않습니다.
- OAuth 앱과 Cloudflare Secret 등록, Worker 코드 교체 및 로그인 검증이 끝나기 전에는 관리자 주소를 공개하거나 운영 배포하지 않습니다.
- Cloudflare 계정 비밀번호, GitHub 토큰, OAuth Client Secret을 채팅에 보내지 마세요.
