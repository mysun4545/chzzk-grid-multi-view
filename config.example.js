"use strict";

/* =========================================================
 * 치즈그리드 config.example.js (설정 파일 견본)
 * - 이 파일을 복사해서 이름을 config.js로 바꾼 뒤 키를 적으세요.
 * - config.js는 .gitignore에 들어 있어 GitHub에 올라가지 않습니다.
 * - 여기에 적은 키는 설정 화면에 저장한 값보다 우선 적용됩니다.
 * - ⚠️ 이 파일에는 Client Secret이 들어가므로 다른 사람에게 공유하거나
 *   GitHub 등에 올리지 마세요. 과제 제출 시에는 키를 지우고 제출하세요.
 * - background.js(importScripts)와 sidepanel.html(<script>)에서 읽습니다.
 * ========================================================= */

// eslint-disable-next-line no-unused-vars
const APP_CONFIG = {
  // 치지직 개발자 센터 → 내 애플리케이션에서 확인
  CHZZK_CLIENT_ID: "",
  CHZZK_CLIENT_SECRET: "",

  // Google AI Studio에서 발급 (비워두면 규칙 기반 태그 사용)
  GEMINI_API_KEY: "",
  GEMINI_MODEL: "gemini-flash-latest",

  // 비공식 웹 공개 엔드포인트 사용 여부
  USE_WEB_ENDPOINT: false,

  // false면 사이드 패널의 "설정" 탭을 숨깁니다
  SHOW_SETTINGS_TAB: false,
};
