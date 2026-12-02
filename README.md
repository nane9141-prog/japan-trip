# 일본 여행 앱 (PWA)

여행 일정·동선 관리 + 구글맵 연동 + 실시간 음성 번역. 서버 없이 정적 파일만으로 동작하며 GitHub Pages에 올려 폰에서 앱처럼 씁니다.

## 기능

| 탭 | 내용 |
|---|---|
| **일정** | 일자별 타임라인, 장소 추가/편집/순서 변경, 방문 체크(번호 탭), 장소 검색(OSM), 구글맵 링크·좌표 붙여넣기 |
| **지도** | 일자별 색상 핀 + 동선 라인, 내 위치 표시, 핀에서 구글맵/길찾기 |
| **번역** | 마이크로 주변 소리를 듣고 실시간 번역(일↔한·영·중), 말하는 도중 번역 미리보기, 읽어주기(TTS), 크게 보기, 자주 쓰는 표현, 직접 입력(한글 입력 시 자동 한→일) |
| **설정** | 번역 엔진 선택, 일정 JSON 내보내기/가져오기, 저장소 버전 불러오기, 환경 점검 |

구글맵 연동은 공식 **Maps URLs**를 써서 API 키·결제가 필요 없고, 폰에서는 구글맵 앱으로 바로 열립니다.
- 장소별 `구글맵` / `여기로 길찾기`(현재 위치 출발)
- 장소 사이 `🚇 대중교통` / `🚶 도보` 길찾기
- `구글맵 하루 동선` (경유지 최대 9곳 · 구글맵 URL이 대중교통 경유지를 지원하지 않아 도보 기준)

## 배포 (GitHub Pages)

```bash
cd japan-trip
git init && git add . && git commit -m "init"
git branch -M main
git remote add origin https://github.com/<아이디>/japan-trip.git
git push -u origin main
```

GitHub 저장소 → **Settings → Pages → Source: Deploy from a branch → `main` / `(root)`** → 1~2분 뒤
`https://<아이디>.github.io/japan-trip/` 접속.

폰에 설치: iPhone Safari 공유 → **홈 화면에 추가** / Android Chrome 메뉴 → **앱 설치**

> ⚠️ 무료 계정의 GitHub Pages는 **공개 저장소**만 가능합니다. `data/trip.json`에는 숙소 주소·예약번호 같은 개인정보를 넣지 말고, 그런 내용은 폰 앱에서 직접 입력하세요(기기에만 저장). 비공개로 운영하려면 private 저장소를 Cloudflare Pages / Netlify / Vercel에 연결하면 됩니다(무료).

## 일정 데이터 흐름

- 앱에서 수정한 일정은 **그 기기의 브라우저(localStorage)** 에 자동 저장됩니다.
- 처음 열 때(저장된 일정이 없을 때)는 저장소의 `data/trip.json`을 불러옵니다.
- PC → 폰 옮기기: PC에서 편집 → 설정 `JSON 내보내기` → `data/trip.json` 교체 후 커밋·푸시 → 폰 설정 `저장소 버전 불러오기`.
- `data/trip.json`을 직접 편집해도 됩니다:

```json
{
  "title": "도쿄 여행",
  "days": [
    {
      "date": "2026-12-24",
      "title": "아사쿠사",
      "items": [
        { "time": "09:00", "name": "센소지", "cat": "sight", "lat": 35.7148, "lng": 139.7967, "memo": "" }
      ]
    }
  ]
}
```

`cat`: `sight` 관광 · `food` 식사 · `cafe` 카페 · `shop` 쇼핑 · `stay` 숙소 · `move` 이동 · `etc` 기타
좌표가 없으면 지도 탭에는 안 보이지만 구글맵 링크는 이름 검색으로 동작합니다. `gmaps`에 구글맵 URL을 넣으면 그 링크를 그대로 엽니다.

**좌표 얻는 법**: 구글맵에서 장소를 연 뒤 브라우저 주소창 URL을 `구글맵 링크 또는 좌표` 칸에 붙여넣으면 자동 추출됩니다. (`maps.app.goo.gl` 단축 링크는 좌표를 읽을 수 없음)

## Google 지도 연동 (선택)

키가 없으면 OpenStreetMap 지도 + 구글맵 링크로 동작합니다. 키를 넣으면 지도 탭이 구글 지도로 바뀌고, 장소 검색이 Google Places로 바뀝니다. 검색으로 고른 장소는 구글맵의 정확한 장소 페이지로 연결됩니다.

1. https://console.cloud.google.com → 새 프로젝트 만들기
2. **결제** → 결제 계정 연결 (카드 등록. 지도 표시·장소 검색은 항목마다 매월 무료 한도가 있어 개인 사용은 사실상 무료)
3. **API 및 서비스 → 라이브러리**에서 사용 설정
   - Maps JavaScript API
   - Places API (New)
4. **API 및 서비스 → 사용자 인증 정보 → 사용자 인증 정보 만들기 → API 키**
5. 만든 키의 **키 수정**
   - 애플리케이션 제한사항: **웹사이트** → `https://nane9141-prog.github.io/*` 추가 (로컬 테스트용 `http://localhost:8000/*` 선택)
   - API 제한사항: **키 제한** → Maps JavaScript API, Places API (New) 체크
6. 키 등록 (둘 중 하나)
   - 모든 기기 공통: `js/config.js`의 `GMAPS_KEY`에 넣고 커밋·푸시 (웹사이트 제한을 걸었으면 공개돼도 다른 사이트에서 못 씀)
   - 기기별: 앱 **설정 → 지도 → Google Maps API 키**에 붙여넣기
7. (권장) **결제 → 예산 및 알림**에서 월 1달러 예산 알림 설정

## 실시간 번역 참고

- 브라우저 내장 음성 인식(Web Speech API)을 사용 → **Android Chrome / iPhone Safari(iOS 14.5+)** 에서 동작. 반드시 **HTTPS**(GitHub Pages OK).
- iPhone: 설정 → 일반 → 키보드 → **받아쓰기 켜기** 필요. 처음 실행 시 마이크·음성 인식 권한 허용.
- 음성 인식과 번역 모두 **인터넷 연결 필요**. 지하철 등 오프라인에서는 일정·이전에 본 지도 영역·기록만 사용 가능.
- 듣는 동안 화면이 꺼지지 않게 유지하며, 읽어주기 재생 중에는 마이크를 잠시 멈춰 스피커 소리를 다시 인식하지 않습니다.
- 번역 엔진
  - 기본: Google 번역 공개 엔드포인트(키 불필요, 비공식이라 차단될 수 있음) → 실패 시 MyMemory로 자동 전환
  - 안정적으로 쓰려면 **Google Cloud Translation API 키**(월 50만 자 무료)를 설정 탭에 입력. GCP 콘솔에서 키를 *HTTP 리퍼러 = `https://<아이디>.github.io/*`* , *API = Cloud Translation* 으로 제한하세요.

## 로컬 실행

```bash
python -m http.server 8000   # http://localhost:8000 (마이크는 localhost/HTTPS에서만 동작)
```

## 구조

```
index.html          화면 구성
css/style.css       스타일 (라이트/다크)
js/app.js           탭 전환·헤더·설정
js/plan.js          일정 탭
js/mapview.js       지도 탭 (Leaflet + OSM/CARTO 타일)
js/gmaps.js         구글맵 URL 생성·링크 파싱·장소 검색
js/talk.js          음성 인식·번역 UI·TTS
js/translate.js     번역 엔진 (Google 무료 / Cloud / MyMemory)
js/store.js         저장(localStorage)·데이터 정규화
sw.js               오프라인 캐시
data/trip.json      기본 일정
vendor/leaflet/     지도 라이브러리
```

앱을 수정해 다시 배포했는데 폰에 반영이 안 되면 `sw.js`의 `VERSION` 값을 올리세요(`jt-v2` 등).
