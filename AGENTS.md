# AGENTS.md — 크롬 확장 프로그램 개발 지침서

본 문서는 AI 코딩 에이전트(Cursor, Copilot, Claude 등)가 본 프로젝트의 코드를 작성·수정할 때 반드시 준수해야 하는 기술 스택, 아키텍처 및 코딩 컨벤션을 정의합니다.

## 1. 프로젝트 개요
* **주력 프로젝트 (Plan A):** 치즈그리드 (CHZZK Grid) — 치지직 팔로우 채널 드래그 앤 드롭 멀티뷰 및 시청 히스토리 확장 프로그램
* **예비 프로젝트 (Plan B):** 튜브노트 (TubeNote) — 유튜브 인터랙티브 타임스탬프 노트 및 AI 학습 요약 확장 프로그램
* **핵심 목표:** 외부 무료 API, 크롬 내장 API(`chrome.*`), 브라우저 DOM 조작의 3가지 요소를 유기적으로 결합하여 완성도 높은 크롬 확장 프로그램을 구현합니다.

## 2. 기술 스택 및 엄격한 제약 사항
1. **순수 바닐라 JS 전용 (No Frameworks):**
   * 모든 자바스크립트 코드는 **순수 JavaScript (Vanilla JS, ES6+)**로만 작성합니다.
   * React, Vue, Svelte, jQuery, TypeScript 및 npm/Webpack/Vite 등의 빌드 도구를 절대 도입하지 마세요.
   * 브라우저가 즉시 실행할 수 있는 순수 `.html`, `.css`, `.js` 파일 구조만 유지합니다.
2. **Chrome Extension Manifest V3 준수:**
   * 반드시 `"manifest_version": 3` 규격을 따릅니다.
   * 백그라운드 스크립트는 Service Worker(`background.js`)로 동작하며, DOM 접근이 필요한 로직은 `content.js`에 분리합니다.
3. **권한 동기화 원칙:**
   * 새로운 `chrome.*` API를 코드에 추가할 때는 반드시 `manifest.json`의 `"permissions"` 배열에 해당 권한을 함께 등록합니다.
   * 외부 API 엔드포인트를 호출할 때는 `manifest.json`의 `"host_permissions"`에 해당 도메인을 명시합니다.

## 3. 표준 파일 구조 및 역할
```text
/
├─ manifest.json      # 확장 프로그램 설정 (Manifest V3)
├─ content.js         # 대상 웹페이지(치지직/유튜브) DOM 감지, 조작, 이벤트 바인딩
├─ background.js      # 외부 API(fetch) 비동기 통신 및 확장 프로그램 전역 이벤트 관리
├─ sidepanel.html     # 우측 사이드 패널 UI 구조
├─ sidepanel.js       # 사이드 패널 렌더링, 사용자 인터랙션, chrome.storage 연동
├─ styles.css         # 웹페이지 삽입 오버레이 및 사이드 패널 스타일
├─ PRD.md             # 제품 요구사항 정의서 (기획안)
└─ AGENTS.md          # 본 AI 에이전트 개발 규칙 문서
```

## 4. 핵심 모듈별 구현 가이드라인

### ① 외부 API 연동 (`background.js` / `sidepanel.js`)
* 모든 외부 API 요청은 표준 `fetch()`와 `async / await` 및 `try-catch` 예외 처리를 사용합니다.
* API 호출 실패 시 확장 프로그램 전체가 멈추지 않도록 사용자에게 친화적인 상태 메시지(예: "상태 정보를 불러올 수 없습니다")를 표시합니다.
* API 키는 코드에 직접 노출(하드코딩)하지 않고, `chrome.storage.local` 또는 설정 UI를 통해 안전하게 관리할 수 있도록 구조화합니다.

### ② 크롬 내장 API 활용 (`chrome.*`)
* **데이터 저장:** `chrome.storage.local.get()` 및 `chrome.storage.local.set()`을 사용하여 히스토리와 노트 데이터를 비동기 저장합니다.
* **사이드 패널:** `chrome.sidePanel` API를 통해 브라우저 우측에 독립된 UI를 제공하며, `content.js`와 `sidepanel.js` 간 통신이 필요할 경우 `chrome.runtime.sendMessage` / `chrome.runtime.onMessage`를 사용합니다.

### ③ 브라우저 DOM 조작 (`content.js`)
* **SPA(Single Page Application) 대응:** 치지직과 유튜브는 페이지 이동 시 전체 새로고침이 일어나지 않으므로, `MutationObserver`를 활용하여 동적으로 생성되는 팔로우 목록이나 비디오 플레이어 요소를 안정적으로 감지합니다.
* **방어적 프로그래밍:** 대상 웹페이지의 UI 업데이트로 특정 DOM 선택자(`querySelector`)가 `null`을 반환하더라도 콘솔 에러가 발생하지 않도록 반드시 유효성 검사(`if (!element) return;`)를 선행합니다.
* **스타일 충돌 방지:** 웹페이지에 직접 삽입하는 오버레이(드롭 존, 분할 그리드 등)의 CSS 클래스명은 고유 접두사(`chzzk-grid-` 또는 `tubenote-`)를 붙여 기존 사이트 스타일과 충돌하지 않도록 합니다.

## 5. 코딩 컨벤션
* **언어:** 모든 주석, 에러 메시지, UI 텍스트는 명확한 **한국어**로 작성합니다.
* **네이밍:** 변수명과 함수명은 `camelCase`를 사용하고, 상수는 `UPPER_SNAKE_CASE`를 사용합니다.
* **모듈화:** 하나의 함수가 40줄을 넘지 않도록 기능 단위(예: `extractChannelId`, `createDropZone`, `saveHistory`)로 명확히 분리하여 작성합니다.
