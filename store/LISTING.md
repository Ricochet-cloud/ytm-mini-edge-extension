# Edge 부가 기능 스토어 제출 자료

Partner Center → Microsoft Edge → 새 확장 만들기 순서대로 채우면 돼요.

## 1. 패키지
- `dist/ytm-mini-1.8.0.zip` 업로드 (manifest.json이 zip 최상위에 있음)

## 2. 가용성
- 표시 여부: 공개(Public)
- 시장: 모든 시장 (또는 대한민국만)

## 3. 속성
- 범주: **엔터테인먼트**
- 개인정보 처리방침 URL: `https://github.com/Ricochet-cloud/ytm-mini-edge-extension/blob/main/PRIVACY.md`
- 웹사이트 URL: `https://github.com/Ricochet-cloud/ytm-mini-edge-extension`
- 지원 연락처: `https://github.com/Ricochet-cloud/ytm-mini-edge-extension/issues`
- 성인 콘텐츠: 아니요

## 4. 스토어 등록 정보 (한국어)

**이름**: 미니 플레이어 for YouTube Music
(manifest의 name과 같아야 해요)

**짧은 설명** (manifest description과 동일):
툴바 팝업에서 YouTube Music 검색·추천곡·고정 앨범/재생목록·최근 들은 곡을 바로 재생 (비공식)

**설명**:
```
YouTube Music 탭을 찾아 들어가지 않아도, 툴바 팝업에서 바로 듣고 싶은 음악을 틀 수 있는 미니 플레이어예요.

■ 주요 기능
• 검색해서 바로 재생 — 노래·아티스트를 입력하고 Enter
• 추천곡 바로 재생 — 빠른 선곡에서 골라 추천 라디오로 끝없이 이어 듣기
• 고정됨 — YouTube Music에서 고정한 앨범·재생목록을 큰 커버 카드로 한눈에 (확장 안에서 직접 고정도 가능)
• 수록곡 보기 — 앨범·재생목록을 누르면 전체 수록곡, 곡을 누르면 그 자리부터 이어서 재생
• 최근 들은 곡 · 내 재생목록
• 재생 바 — 셔플(대기열 섞기)/이전/재생/다음/반복, 좋아요, 재생 시간 표시, 진행 막대 클릭으로 이동
• 가사 보기 — 재생 바를 누르면 앨범 커버가 번진 배경 위로 가사가 흘러요
• 볼륨 휠 — 재생 바 위에서 마우스 휠로 볼륨 조절
• 툴바 아이콘에 지금 곡 제목과 재생 중 표시
• 전역 단축키 — 팝업을 열지 않고 재생/일시정지·이전·다음
• 수면 타이머 — 15분~1시간 30분 뒤 자동 정지
• 설정 — 포인트 색 6가지, 배경 효과, 홈 화면 구성, 가사 글자 크기 등 내 취향대로
• 지금 듣는 곡 커버가 팝업 배경으로 은은하게 번지는 디자인

■ 단축키
Alt+M 팝업 열기 · Alt+Shift+P 재생/일시정지 · Alt+Shift+←/→ 이전/다음 곡
팝업 안: Space 재생/일시정지 · ←/→ 이전/다음 · ↑/↓ 볼륨 · S 셔플 · R 반복 · L 좋아요 · / 검색

■ 사용 방법
YouTube Music(music.youtube.com)에 로그인한 탭을 하나 열어 두고 툴바 아이콘을 누르면 돼요. 탭이 없으면 팝업에서 바로 열 수 있어요.

■ 개인정보
어떤 데이터도 외부 서버로 보내지 않아요. 목록 캐시와 설정은 브라우저 안에만 저장돼요.

※ 이 확장은 YouTube 및 Google과 관련 없는 비공식 확장 프로그램입니다.
```

**검색어(키워드)**: 유튜브뮤직, YouTube Music, 미니 플레이어, 음악, 플레이리스트, 수면 타이머, music player

**이미지**
- 스토어 로고 (300×300): `store/store-logo-300.png`
- 작은 프로모션 타일 (440×280): `store/promo-small-440x280.png`
- 스크린샷 (1280×800): `store/screenshot-1.png`, `screenshot-2.png`, `screenshot-3.png`

## 5. 인증 담당자 메모 (Notes for certification)
```
This extension is an unofficial mini player for YouTube Music (music.youtube.com).
How to test:
1. Open https://music.youtube.com and sign in with any Google account (a free account works).
2. Click the toolbar icon (or press Alt+M). The popup shows recommendations, pinned items, recent songs and playlists from the open YouTube Music tab.
3. Click any song to play it; click an album/playlist card to see its tracks.

Permissions:
- host permission music.youtube.com + scripting: runs a script inside the user's own YouTube Music tab to read lists and control playback (play/pause/next/like). Requests are only sent to music.youtube.com from that tab.
- storage: caches lists and saves pinned items/settings locally.
- alarms: sleep timer that pauses playback at the chosen time.
- content script (watch.js) on music.youtube.com: only reads the current song title and play state to update the toolbar icon tooltip/badge. Nothing is sent outside the browser.
No data is sent to any other server. No remote code is loaded.
```

## 6. 권한 사유 (요청 시)
| 권한 | 사유 |
|---|---|
| music.youtube.com | 사용자가 연 YouTube Music 탭에서 목록을 불러오고 재생을 조작 |
| scripting | 위 탭에 조작 스크립트(확장에 포함된 agent.js) 실행 |
| storage | 목록 캐시·고정 항목·설정 로컬 저장 |
| alarms | 수면 타이머 |
