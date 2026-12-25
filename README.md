# 🎸 알유22 연습계획 — GitHub Pages 공동 편집 웹앱

**알유22(RU22) 멤버 누구나 단톡 링크 하나로 실시간 공동 편집 + 구글 드라이브 악보 업로드·열람.**

- 사이트 주소: **<https://leejisunssam.github.io/ru22/>**
- 저장소: `leejisunssam/ru22` (GitHub Pages, 정적 무료)
- 곡·일정·악보 목록: Google Sheets 「알유22 2027 연습계획 DB」 (`1ihphJ6OkXJc9JCoMX5j2yJWjyN_jUcUKkUxiJ_KV5as`, 비공개 유지 — Apps Script만 접근)
- 악보 파일 창고: Google Drive 「🎸 알유22 (RU22) 악보 창고」 (`1LlWc53bjFyjmKcvAzJmt7CdFrw10q1Av`) → <https://drive.google.com/drive/folders/1LlWc53bjFyjmKcvAzJmt7CdFrw10q1Av>

```
멤버 폰 (GitHub Pages: https://leejisunssam.github.io/ru22/)
      │  ?api=… 공유 링크로 자동 연결
      ▼
Google Apps Script (gas/Code.gs — 공동 편집 서버, LockService로 동시 저장 보호)
      ├─▶ Google Sheets 「알유22 2027 연습계획 DB」  (songs · schedules · scores)
      └─▶ Google Drive 「🎸 알유22 (RU22) 악보 창고」 (악보 PDF·이미지 저장 + 링크 공개)
```

---

## ✨ 기능

### 🎵 연습곡 탭
- **공연곡 확정 → 연습해보기 → 연습곡 제안 → 취소한 곡(접힘 보관함)** 순서로 정리
- 확정·연습 곡은 `↑`/`↓`로 순서 변경 (같은 그룹 안에서 순서가 함께 저장됨)
- 곡명을 누르면 유튜브 링크 열림 (`https://` 유튜브 주소만 허용, 그 외는 차단)
- 파트 태그, 세션 메모(키·템포·인트로 카운트 등) 수정
- 곡명 아래 **세션 칩**(`보컬 · 피아노 · 기타 · 드럼 · 베이스 + 세션 추가`)
  - 칩을 누르면 그 세션의 악보 시트가 열림
  - **📁 악보 파일 업로드 (PDF·이미지)** — 고른 파일을 base64로 보내 **구글 드라이브 악보 창고에 직접 저장**하고, `링크가 있는 모든 사용자 보기`로 공유한 뒤 `scores` 시트에 기록 (최대 10MB, PDF·JPG·PNG·WEBP·GIF·MXL·XML·ZIP)
  - **🔗 외부 링크 붙여넣기** — 노션·드라이브·PDF 링크 등 `https://` 주소 등록·수정
  - 등록된 악보 칩을 누르면 드라이브 파일(또는 외부 링크)이 새 탭에서 바로 열림
- 상단 **📂 드라이브 폴더 ↗** · **🔄 새로고침** · **⚙ 연동 설정**

### 📅 모일 일정 탭
- 달력 아이콘 → 인앱 달력에서 날짜 선택(오늘 이전 날짜는 고를 수 없음)
- 오전/오후 + 시·분으로 시작·종료 시간 선택
- 장소, 네이버지도/카카오맵 공유 텍스트 붙여넣기 → 링크 자동 추출
  - 링크가 없으면 주소 텍스트로 **네이버지도·카카오맵 주소 검색** 링크를 만들어 「주소 보기」에 연결
- **오늘(한국시간)보다 지난 연습일은 자동 삭제** (서버 `cleanupExpiredSchedules_` + 화면 필터)

### ☁ 실시간 공동 편집
- 모든 멤버가 같은 Apps Script 주소를 사용하므로 곡·일정·악보가 하나의 시트에 모임
- 20초마다 조용히 다시 불러오고, 탭으로 돌아오면 즉시 새로고침
- `localStorage`에는 **Apps Script 웹 앱 주소(`ru22_gas_url`)만** 저장

### 🔗 단톡 공유 링크 (`?api=`)
- `⚙ 연동 설정` 안의 **📋 공유 링크 복사** 버튼 → `https://leejisunssam.github.io/ru22/?api=<앱 주소>` 형태의 링크를 복사
- 이 링크로 들어온 멤버는 **설정 없이 바로 연결**됨 (주소를 저장하고 주소창에서 `api` 파라미터는 정리)
- 주소를 아는 사람은 누구나 곡·일정을 편집할 수 있으니 **우리 단톡 멤버에게만** 공유해 주세요.

### 🔒 보안
- 모든 외부/멤버 입력 문자열은 `textContent`/`setAttribute`로만 화면에 그림 (`innerHTML` 사용 안 함) → 제목·메모에 HTML을 넣어도 글자로만 표시
- 모든 링크(유튜브·악보·지도)는 `https://`만 허용. 유튜브는 `youtu.be`/`youtube.com` 호스트만 허용 (화면 + 서버 양쪽 검증)
- 오류 메시지·서버 응답의 문자열은 항상 텍스트로만 표시

---

## 🚀 설치 가이드 (딱 4단계 · 1분)

> 이미 구글 시트 「알유22 2027 연습계획 DB」와 드라이브 폴더 「🎸 알유22 (RU22) 악보 창고」가 만들어져 있어요. 아래는 Apps Script를 붙여 사이트와 연결하는 단계입니다.
>
> (처음 한 번) 저장소 `leejisunssam/ru22`의 **Settings → Pages → Deploy from a branch → main / (root) → Save**로 GitHub Pages를 켜 두면 1~2분 뒤 <https://leejisunssam.github.io/ru22/> 가 열립니다.

### 1단계 — Apps Script 열기
1. 구글 시트 **「알유22 2027 연습계획 DB」** 를 엽니다. (`https://docs.google.com/spreadsheets/d/1ihphJ6OkXJc9JCoMX5j2yJWjyN_jUcUKkUxiJ_KV5as/edit`)
2. 위 메뉴 **확장 프로그램 → Apps Script** 를 누릅니다.
3. 열린 편집기의 기본 코드(`function myFunction() {}`)를 모두 지웁니다.

### 2단계 — `gas/Code.gs` 복붙
1. 이 저장소의 **`gas/Code.gs`** 내용을 모두 복사해 편집기에 붙여넣습니다.
2. 이름이 `Code.gs`인지 확인하고 **저장(💾 또는 Ctrl+S)** 합니다.
   - 맨 위 `SHEET_ID`·`DRIVE_FOLDER_ID`는 이미 맞게 들어가 있어요(고칠 것 없음).

### 3단계 — 웹 앱으로 배포
1. 오른쪽 위 **배포 → 새 배포**.
2. **유형 선택(⚙) → 웹 앱**.
3. 아래처럼 입력하고 **배포**:
   - 설명: `알유22 연습계획`
   - 실행 계정: **나**
   - 액세스 권한: **모든 사용자** ← 꼭 이걸로!
4. 권한 승인 창이 나오면 **액세스 허용 → (계정 선택) → 고급 → (안전하지 않음)으로 이동 → 허용**.
5. **웹 앱 URL**(`https://script.google.com/macros/s/…/exec`)을 복사합니다.

### 4단계 — 사이트 `⚙ 연동 설정`에 붙여넣기
1. <https://leejisunssam.github.io/ru22/> 를 엽니다.
2. 상단 **⚙ 연동 설정** → 3단계에서 복사한 `…/exec` 주소를 붙여넣고 **💾 저장하고 연결**.
3. **"저장했어요. 멤버들과 함께 편집할 준비가 됐어요."** 가 나오면 끝!
4. 같은 창에 나타난 **📋 공유 링크 복사**를 눌러 단톡방에 보내면, 멤버들은 링크만 누르면 바로 연결돼요.

> 코드를 고쳤을 때는 **배포 → 배포 관리 → 수정(✏️) → 버전: 새 버전 → 배포**로 다시 배포해야 사이트에 반영돼요. (새 배포를 만들면 URL이 바뀌니 주의)

---

## 📊 데이터 구조 (Google Sheets 「알유22 2027 연습계획 DB」)

탭과 헤더가 없으면 Apps Script가 처음 실행될 때 자동으로 만들어 줍니다.

| 탭 | 열 |
| --- | --- |
| `songs` | `id` · `title` · `artist` · `youtubeUrl` · `status` · `order` · `memo` · `tags` · `updatedAt` |
| `schedules` | `id` · `date` · `startTime` · `endTime` · `place` · `mapRaw` · `mapUrl` · `mapProvider` · `updatedAt` |
| `scores` | `id` · `songId` · `session` · `title` · `url` · `driveFileId` · `memo` · `updatedAt` |

- `status` 값: `confirmed`(공연곡 확정) · `practicing`(연습해보기) · `proposed`(제안) · `archived`(취소)
- `tags`: `보컬,기타` 처럼 쉼표로 구분
- `schedules.mapProvider`: `naver` · `kakao` · `link` · `search`
- `scores.driveFileId`: 드라이브에 올린 파일이면 파일 ID(삭제 시 휴지통으로 이동), 외부 링크면 비어 있음
- 날짜·시간 열은 시트에서 날짜/숫자로 자동 변환되지 않게 텍스트 서식으로 맞춰 둡니다.

### Apps Script 요청 정리

| 요청 | 하는 일 |
| --- | --- |
| `GET ?action=list` (기본) | 지난 일정 정리 후 `{ ok, songs, schedules, scores, driveFolderUrl, today, removedPast }` |
| `GET ?action=ping` | 연결 확인용 요약 |
| `POST {action:'upsertSong', song}` | 곡 추가·수정·상태 변경 |
| `POST {action:'deleteSong', id}` | 곡 삭제 + 연결된 `scores` 행·드라이브 파일 정리 |
| `POST {action:'reorderSongs', status, ids}` | 같은 그룹 안 `↑/↓` 순서 일괄 저장 |
| `POST {action:'upsertSchedule', schedule}` | 연습일 추가·수정 (지난 날짜 거부) |
| `POST {action:'deleteSchedule', id}` | 연습일 삭제 |
| `POST {action:'uploadScoreFile', songId, session, title, fileName, mimeType, dataBase64, memo}` | 드라이브 폴더에 파일 저장 + `scores` 기록 |
| `POST {action:'upsertScoreLink', score}` | 외부 URL 악보 링크 추가·수정 |
| `POST {action:'deleteScore', id, trashFile}` | 악보 행 삭제 + 드라이브 파일이면 휴지통 이동 |

- POST 본문은 CORS preflight를 피하려고 `Content-Type: text/plain;charset=utf-8`로 JSON 문자열을 보냅니다.
- 쓰기 요청은 모두 `LockService.getScriptLock()`으로 감싸 동시 저장 충돌을 막습니다.

---

## 📁 파일 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | GitHub Pages 화면 뼈대 |
| `style.css` | 화면 스타일 (라이트·다크 자동, 모바일 우선) |
| `app.js` | 화면 로직 · Apps Script 통신 · 달력 · 검증 |
| `gas/Code.gs` | Google Apps Script에 붙여넣는 서버 코드 |
| `screenshots/` | 화면 미리보기 스크린샷 (375×812) |
| `README.md` | 이 문서 |

---

## 🖼 화면 미리보기

| 연습곡 탭 | 악보 시트 | 모일 일정 탭 |
| --- | --- | --- |
| `screenshots/songs.png` | `screenshots/score-sheet.png` | `screenshots/schedule.png` |

다크 모드: `screenshots/songs-dark.png`

---

## 🧰 문제 해결

| 증상 | 확인할 것 |
| --- | --- |
| "불러오지 못했어요" | ⚙ 연동 설정의 주소가 `…/exec`로 끝나는지, 배포 액세스 권한이 **모든 사용자**인지 확인 |
| "다른 멤버가 저장 중이에요" | 잠시 뒤 다시 시도 (LockService 대기 30초 초과) |
| 악보 업로드가 실패 | 파일이 10MB 이하인지, 허용 형식(PDF·JPG·PNG·WEBP·GIF·MXL·XML·ZIP)인지 확인. 첫 배포 후 Drive 권한 승인이 끝났는지 확인 |
| 지난 연습일이 남아 있음 | 🔄 새로고침을 누르면 서버 `cleanupExpiredSchedules_`가 지난 날짜 행을 지웁니다 |
| 코드를 고쳤는데 그대로 | 새 버전으로 다시 배포했는지 확인. 화면은 `?v=1.0` 쿼리스트링으로 캐시를 무효화하므로 고칠 때 `index.html`의 `v`를 올려 주세요 |

---

## 🧪 개발 메모 (검증)

- `app.js`는 모든 통신을 `state.gasUrl`(Apps Script 웹 앱 주소)로만 보내므로, Playwright에서 `https://script.google.com/macros/s/MOCK/exec` 요청을 가로채 Apps Script 응답을 흉내 내면 전체 기능을 그대로 검증할 수 있습니다.
- 검증 항목: 곡 CRUD·순서 변경·유튜브 링크·XSS 차단·세션 파일 업로드(base64 payload)·드라이브 링크 열기·커스텀 달력·오전/오후 시간·지도 링크·지난 날짜 삭제·`?api=` 자동 연동·공유 링크 복사, 375×812 라이트·다크, 콘솔 오류 0.
