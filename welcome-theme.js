/**
 * 치즈한판 welcome-theme.js
 * 사용법 페이지(welcome.html)도 대시보드 "꾸미기"에서 고른 배경 색을 따라갑니다.
 * - 저장 위치: chrome.storage.local의 dashDecor.bg (dashboard-decor.js가 저장)
 * - 대시보드에서 색을 바꾸면 열려 있는 사용법 페이지도 바로 바뀜
 */

const WELCOME_DECOR_STORAGE_KEY = 'dashDecor';
const WELCOME_HEX_PATTERN = /^#[0-9a-f]{6}$/i;

/** 밝은 색인지 판단합니다. (검은 글자가 흰 글자보다 잘 보이는 지점) */
function isWelcomeLightColor(hex) {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);
  const linear = channels.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2] > 0.179;
}

/** 고른 색을 입힙니다. (없으면 기본 어두운 색) */
function applyWelcomeTheme(decor) {
  const hex = WELCOME_HEX_PATTERN.test(decor?.bg || '') ? decor.bg.toLowerCase() : '';
  const body = document.body;
  body.classList.toggle('chzzk-grid-dash-themed', Boolean(hex));
  body.classList.toggle('chzzk-grid-dash-light', Boolean(hex) && isWelcomeLightColor(hex));
  if (hex) body.style.setProperty('--chzzk-grid-dash-bg', hex);
  else body.style.removeProperty('--chzzk-grid-dash-bg');
}

/** 저장된 색을 읽고, 대시보드에서 바꾸면 따라 바꿉니다. */
async function initWelcomeTheme() {
  try {
    applyWelcomeTheme((await chrome.storage.local.get(WELCOME_DECOR_STORAGE_KEY))[WELCOME_DECOR_STORAGE_KEY]);
  } catch (error) {
    applyWelcomeTheme(null);
  }
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[WELCOME_DECOR_STORAGE_KEY]) applyWelcomeTheme(changes[WELCOME_DECOR_STORAGE_KEY].newValue);
  });
}

initWelcomeTheme();
