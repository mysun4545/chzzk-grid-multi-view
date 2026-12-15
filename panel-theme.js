/**
 * 치즈한판 panel-theme.js
 * 사이드 패널 · 미니 패널(Alt+Q) 배경 색 바꾸기 (도구 탭 → "패널 색")
 * - 고른 색은 chrome.storage.local의 panelTheme에 저장 → 열려 있는 사이드 패널 · 미니 패널이 바로 같이 바뀜
 * - 밝은 색을 고르면 글자를 진하게 바꿈 (styles.css의 chzzk-grid-panel-light)
 * - 미니 패널 바깥 이름 줄은 float-panel.js가 같은 값을 읽어 맞춤
 */

const PANEL_THEME_STORAGE_KEY = 'panelTheme';
const PANEL_THEME_DEFAULT_COLOR = '#0f1115'; // "기본"일 때 색 고르기 칸에 보일 색 (실제로는 원래 색 그대로)
const PANEL_THEME_HEX_PATTERN = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
const PANEL_THEME_PRESETS = [
  ['기본', ''], ['치지직', '#141517'], ['밤하늘', '#0f1a2e'], ['보라', '#1b1530'], ['숲', '#0f1f19'],
  ['초콜릿', '#231915'], ['회색', '#2a2d33'], ['하늘', '#e6f0fa'], ['밝게', '#f5f6f8'], ['크림', '#f7f1e3'],
];

/** '#abc', 'abc', '#aabbcc' → '#aabbcc' (틀리면 빈 문자열) */
function normalizePanelHex(text) {
  const match = String(text || '').trim().match(PANEL_THEME_HEX_PATTERN);
  if (!match) return '';
  const hex = match[1].length === 3 ? [...match[1]].map((ch) => ch + ch).join('') : match[1];
  return `#${hex.toLowerCase()}`;
}

/** 밝은 색인지 판단합니다. (검은 글자가 흰 글자보다 잘 보이는 지점) */
function isPanelLightColor(hex) {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);
  const linear = channels.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2] > 0.179;
}

/** 패널에 색을 입힙니다. (빈 값이면 원래 색) */
function applyPanelTheme(color) {
  const hex = normalizePanelHex(color);
  const body = document.body;
  body.classList.toggle('chzzk-grid-panel-themed', Boolean(hex));
  body.classList.toggle('chzzk-grid-panel-light', Boolean(hex) && isPanelLightColor(hex));
  if (hex) body.style.setProperty('--chzzk-grid-pt-bg', hex);
  else body.style.removeProperty('--chzzk-grid-pt-bg');
  syncPanelThemeControls(hex);
}

/** 색 칸 · 색 고르기 칸에 지금 색을 표시합니다. */
function syncPanelThemeControls(hex) {
  const picker = document.getElementById('panel-theme-color');
  if (picker) picker.value = hex || PANEL_THEME_DEFAULT_COLOR;
  document.querySelectorAll('#panel-theme-presets .chzzk-grid-dash-swatch').forEach((swatch) => {
    swatch.classList.toggle('chzzk-grid-dash-swatch-active', swatch.dataset.color === hex);
  });
}

/** 고른 색을 저장합니다. (저장되면 storage 변경 알림으로 모든 패널에 적용) */
async function savePanelTheme(color) {
  const hex = normalizePanelHex(color);
  applyPanelTheme(hex);
  try {
    await chrome.storage.local.set({ [PANEL_THEME_STORAGE_KEY]: { bg: hex } });
  } catch (error) {
    // 저장이 안 돼도 지금 화면에는 적용된 상태로 둠
  }
}

/** 미리 정해 둔 색 칸을 그립니다. */
function renderPanelThemePresets() {
  const box = document.getElementById('panel-theme-presets');
  if (!box) return;
  box.replaceChildren(...PANEL_THEME_PRESETS.map(([name, color]) => {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'chzzk-grid-dash-swatch';
    swatch.dataset.color = color;
    swatch.title = color ? `${name} (${color})` : '처음 색으로 되돌리기';
    swatch.style.setProperty('--chzzk-grid-swatch', color || PANEL_THEME_DEFAULT_COLOR);
    swatch.append(Object.assign(document.createElement('span'), { textContent: name }));
    swatch.addEventListener('click', () => savePanelTheme(color));
    return swatch;
  }));
}

/** 저장된 색을 읽어 적용하고, 다른 패널에서 바꾸면 따라 바꿉니다. */
async function initPanelTheme() {
  renderPanelThemePresets();
  const picker = document.getElementById('panel-theme-color');
  picker?.addEventListener('input', (event) => applyPanelTheme(event.target.value)); // 고르는 동안은 미리보기만, 다 고르면 저장
  picker?.addEventListener('change', (event) => savePanelTheme(event.target.value));
  try {
    const stored = (await chrome.storage.local.get(PANEL_THEME_STORAGE_KEY))[PANEL_THEME_STORAGE_KEY];
    applyPanelTheme(stored?.bg);
  } catch (error) {
    applyPanelTheme('');
  }
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[PANEL_THEME_STORAGE_KEY]) applyPanelTheme(changes[PANEL_THEME_STORAGE_KEY].newValue?.bg);
  });
}

initPanelTheme();
