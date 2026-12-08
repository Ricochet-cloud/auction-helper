# 경매 도우미 (1단계)

부동산 경매 관심 물건을 등록하고, 비용·수익률을 계산하고, 내 기준으로 추천 점수를 매겨 주는 웹사이트예요.

## 기능
- 관심 물건 등록 (아파트·빌라, 주소 검색 시 법정동코드 저장)
- 보드(검토 → 임장 → 입찰 예정 → 낙찰/패찰/제외) / 점수순 보기
- 입찰가 계산기: 보증금, 총 투자금, 예상 차익·수익률, 목표 수익률 기준 최대 입찰가
- 추천 점수: 시세 대비 할인율·예산·선호 지역·수익률·유찰 횟수, 권리 위험 감점
- 다가오는 매각기일 D-day, 보증금 준비 금액
- 낙찰가율 기록 (지역·유형별 평균)
- 백업 내보내기 / 가져오기

금액은 모두 **만원** 단위로 입력해요.

## 바로 써보기 (로컬 모드)
`firebase-config.js`를 그대로 두면 이 브라우저에만 저장되는 로컬 모드로 동작해요.
GitHub Pages에 올리거나, 폴더에서 `python -m http.server`로 열어 보세요.

## 둘이 같이 쓰기 (Firebase)
1. Firebase 콘솔에서 프로젝트 생성 → 웹 앱 추가 → 설정값을 `firebase-config.js`에 붙여넣기
2. Authentication → 로그인 방법 → 이메일/비밀번호 사용 설정
3. Authentication → 사용자 → 사용자 추가로 `admin@example.com` 계정 만들기 (회원가입 화면은 없음)
4. Firestore Database 생성 → 규칙 탭에 `firestore.rules` 내용 붙여넣고 게시
5. 로컬 모드에서 쓰던 데이터는 설정 → 백업 내보내기 → (Firebase 모드에서) 가져오기

## 2단계: 실거래가 자동 조회 (Cloudflare Worker)
공공데이터 API 키를 브라우저에 노출하지 않으려고 `worker/`의 Cloudflare Worker가 대신 호출해요.

1. 공공데이터포털에서 활용신청: `국토교통부_아파트 매매 실거래가 자료`, `국토교통부_연립다세대 매매 실거래가 자료`
2. 마이페이지에서 일반 인증키(Decoding) 복사
3. Worker 배포
   ```powershell
   cd "C:\My_Project_Pri\auction-helper\worker"
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put DATA_GO_KR_KEY
   ```
4. 배포 후 나온 `https://auction-helper-proxy.xxx.workers.dev` 주소를 `firebase-config.js`의 `workerUrl`에 넣기
5. 물건 상세 → "실거래가 불러오기" → "시세로 적용"

주소를 "검색"으로 골라야 지역코드·법정동·건물명이 저장돼서 조회할 수 있어요.

## 3단계: 캘린더 · 온비드 공매
- **캘린더**: 매각기일 월간 달력. 물건 상세에서 구글 캘린더 추가 / .ics 다운로드(전날·당일 2시간 전 알림). 기본 입찰 시간은 설정에서 변경
- **온비드 공매**: 공공데이터포털에서 `한국자산관리공사_차세대 온비드 부동산 물건목록 조회서비스` 활용신청 (실거래가와 같은 키)
  - 시도·시군구로 검색 → "관심 물건으로 담기" → 내 물건 목록에 추가, 실거래가 조회까지 연결
  - 개발계정은 하루 1,000회 호출 제한 (Worker가 30분 캐시)
- Worker를 고치면 다시 배포:
  ```powershell
  cd "C:\My_Project_Pri\auction-helper\worker"
  $env:CLOUDFLARE_API_TOKEN="토큰"
  npx wrangler deploy
  ```

## 임장 기록
- 물건 상세 → "임장 기록" → 방문일·시간대·별점·체크리스트·부동산 의견·점유 상황·메모·사진
- 사진은 브라우저에서 긴 변 1600px JPEG로 압축해 Firestore에 저장 (`photos` 컬렉션, 썸네일은 `visits` 문서 안)
- Storage를 쓰지 않아서 무료(Spark) 플랜 그대로 사용 가능. 백업 내보내기에는 임장 기록·사진은 포함되지 않음
