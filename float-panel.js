/**
 * 치즈한판 - 떠 있는 미니 패널 (float-panel.js)
 * - 사이드 패널 화면(sidepanel.html?mode=float)을 둥근 카드 안에 띄웁니다. 끌어서 옮기기 · 크기 조절 · 접기
 * - 치지직: manifest의 content_scripts로 content.js와 함께 들어갑니다
 * - 다른 사이트: Alt+Q를 누른 그 탭에만 background.js가 넣습니다 (activeTab + scripting, 모든 사이트 권한 없음)
 * - 같은 페이지에 두 번 들어가도 한 번만 동작합니다
 */
'use strict';

// 최상위 페이지에서 처음 들어왔을 때만 (블록 안 const·function은 밖으로 새지 않아 두 번 들어와도 충돌 없음)
if (!globalThis.chzzkGridFloat && window.top === window) {

  const FLOAT_PANEL_STORAGE_KEY = 'floatPanel';
  const FLOAT_PANEL_DEFAULT = { width: 380, height: 640 };
  const FLOAT_PANEL_MIN = { width: 320, height: 320 };
  const FLOAT_PANEL_MARGIN = 12;
  const FLOAT_THEME_STORAGE_KEY = 'panelTheme'; // 도구 탭 "패널 색" (panel-theme.js가 저장)
  const FLOAT_PANEL_BAR_HEIGHT = 40;
  const floatState = { element: null, opening: false, saved: {} };

  /** 확장 프로그램 백그라운드로 메시지를 안전하게 보냅니다. */
  async function sendFloatMessage(message) {
    if (!chrome.runtime?.id) return null;
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      return null;
    }
  }

  /** 이름 줄 버튼을 만듭니다. */
  function createFloatButton(text, title, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chzzk-grid-button';
    button.textContent = text;
    button.title = title;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      onClick(event);
    });
    return button;
  }

  /** 위치·크기를 화면 안으로 맞춥니다. (접힌 상태면 이름 줄 높이만 따짐) */
  function clampFloatBounds(bounds, collapsed) {
    const viewWidth = document.documentElement.clientWidth;
    const viewHeight = window.innerHeight;
    const limit = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));
    const width = limit(Number(bounds.width) || FLOAT_PANEL_DEFAULT.width, FLOAT_PANEL_MIN.width, viewWidth - FLOAT_PANEL_MARGIN * 2);
    const height = limit(Number(bounds.height) || FLOAT_PANEL_DEFAULT.height, FLOAT_PANEL_MIN.height, viewHeight - FLOAT_PANEL_MARGIN * 2);
    const shownHeight = collapsed ? FLOAT_PANEL_BAR_HEIGHT : height;
    const left = Number.isFinite(bounds.left) ? bounds.left : viewWidth - width - FLOAT_PANEL_MARGIN * 2;
    const top = Number.isFinite(bounds.top) ? bounds.top : viewHeight - height - FLOAT_PANEL_MARGIN * 2;
    return {
      left: Math.round(limit(left, FLOAT_PANEL_MARGIN, viewWidth - width - FLOAT_PANEL_MARGIN)),
      top: Math.round(limit(top, FLOAT_PANEL_MARGIN, viewHeight - shownHeight - FLOAT_PANEL_MARGIN)),
      width: Math.round(width),
      height: Math.round(height),
    };
  }

  /** 패널의 지금 위치·크기를 읽습니다. */
  function readFloatBounds(panel) {
    const style = panel.style;
    return { left: parseFloat(style.left), top: parseFloat(style.top), width: parseFloat(style.width), height: parseFloat(style.height) };
  }

  /** 위치·크기를 화면 안으로 맞춰 적용합니다. */
  function placeFloatPanel(bounds) {
    const panel = floatState.element;
    if (!panel) return;
    const next = clampFloatBounds(bounds, panel.classList.contains('chzzk-grid-float-collapsed'));
    Object.assign(panel.style, { left: `${next.left}px`, top: `${next.top}px`, width: `${next.width}px`, height: `${next.height}px` });
  }

  /** 열림 여부 · 접힘 · 위치 · 크기를 저장합니다. (다음에 열거나 페이지를 옮겨도 같은 자리에) */
  function saveFloatPanelState() {
    if (!chrome.runtime?.id) return;
    const panel = floatState.element;
    const value = panel
      ? { open: true, collapsed: panel.classList.contains('chzzk-grid-float-collapsed'), ...readFloatBounds(panel) }
      : { ...floatState.saved, open: false };
    floatState.saved = value;
    chrome.storage.local.set({ [FLOAT_PANEL_STORAGE_KEY]: value }).catch(() => {});
  }

  /** 손잡이를 누른 채 움직이면 onMove(가로 이동, 세로 이동, 시작 위치)를 부르고, 놓으면 저장합니다. */
  function bindFloatPointer(handle, panel, onMove) {
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button')) return;
      event.preventDefault();
      const start = { x: event.clientX, y: event.clientY, bounds: readFloatBounds(panel) };
      panel.classList.add('chzzk-grid-float-busy');
      handle.setPointerCapture(event.pointerId);
      const move = (moveEvent) => onMove(moveEvent.clientX - start.x, moveEvent.clientY - start.y, start.bounds);
      handle.addEventListener('pointermove', move);
      handle.addEventListener('lostpointercapture', () => {
        handle.removeEventListener('pointermove', move);
        panel.classList.remove('chzzk-grid-float-busy');
        saveFloatPanelState();
      }, { once: true });
    });
  }

  /** 이름 줄(끌어서 옮기기)과 오른쪽 아래 손잡이(크기 조절)를 연결합니다. */
  function bindFloatHandles(panel, bar, grip) {
    bindFloatPointer(bar, panel, (dx, dy, start) => placeFloatPanel({ ...start, left: start.left + dx, top: start.top + dy }));
    bindFloatPointer(grip, panel, (dx, dy, start) => {
      const maxWidth = document.documentElement.clientWidth - start.left - FLOAT_PANEL_MARGIN;
      const maxHeight = window.innerHeight - start.top - FLOAT_PANEL_MARGIN;
      placeFloatPanel({ ...start, width: Math.min(start.width + dx, maxWidth), height: Math.min(start.height + dy, maxHeight) });
    });
    bar.addEventListener('dblclick', (event) => {
      if (!event.target.closest('button')) toggleFloatCollapse();
    });
  }

  /** 미니 패널 이름 줄: 아이콘 · 이름 · 대시보드 · 접기 · 닫기 */
  function createFloatBar() {
    const bar = document.createElement('div');
    bar.className = 'chzzk-grid-float-bar';
    bar.title = '끌어서 옮기기 · 더블클릭하면 접기';
    const icon = document.createElement('img');
    icon.className = 'chzzk-grid-float-icon';
    icon.src = chrome.runtime.getURL('icons/icon32.png');
    icon.alt = '';
    const title = document.createElement('span');
    title.className = 'chzzk-grid-float-title';
    title.textContent = '치즈한판';
    const dashboard = createFloatButton('대시보드', '새 탭에서 대시보드를 엽니다', () => sendFloatMessage({ type: 'OPEN_DASHBOARD', tab: 'live' }));
    const collapse = createFloatButton('접기', '작게 접기 / 다시 펼치기', toggleFloatCollapse);
    collapse.classList.add('chzzk-grid-float-collapse');
    const close = createFloatButton('✕', '닫기 (Alt+Q)', closeFloatPanel);
    close.classList.add('chzzk-grid-float-close');
    bar.append(icon, title, dashboard, collapse, close);
    return bar;
  }

  /**
   * 페이지의 실제 배경색을 읽습니다. ('rgb(r, g, b)', 못 찾거나 밝은 배경이면 null)
   * 미니 패널 배경을 페이지와 똑같이 맞추는 데 씁니다. (밝은 배경이면 글자가 안 보여 기본 어두운 색 유지)
   */
  function getPageBackgroundColor() {
    const candidates = [document.body, document.documentElement, document.querySelector('#root'), document.querySelector('main')];
    for (const element of candidates) {
      if (!element) continue;
      const match = getComputedStyle(element).backgroundColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (!match || (match[4] !== undefined && Number(match[4]) < 0.9)) continue;
      const [red, green, blue] = match.slice(1, 4).map(Number);
      const brightness = (red * 299 + green * 587 + blue * 114) / 1000;
      return brightness < 90 ? `rgb(${red}, ${green}, ${blue})` : null;
    }
    return null;
  }

  /** 안쪽 패널 주소: 확인표(token)가 있어야 내용이 보입니다. (다른 사이트가 몰래 넣은 패널 막기) */
  function buildFloatFrameUrl(token, background) {
    const params = new URLSearchParams({ mode: 'float', token });
    if (background) params.set('bg', background);
    return chrome.runtime.getURL(`sidepanel.html?${params}`);
  }

  /** 미니 패널 전체(이름 줄 + 패널 화면 + 크기 손잡이)를 만듭니다. */
  function createFloatPanel(token) {
    const panel = document.createElement('section');
    panel.className = 'chzzk-grid-float';
    panel.setAttribute('aria-label', '치즈한판 미니 패널');
    const background = getPageBackgroundColor();
    if (background) panel.style.setProperty('--chzzk-grid-float-bg', background);
    const bar = createFloatBar();
    const frame = document.createElement('iframe');
    frame.className = 'chzzk-grid-float-frame';
    frame.src = buildFloatFrameUrl(token, background);
    frame.title = '치즈한판 패널';
    const grip = document.createElement('div');
    grip.className = 'chzzk-grid-float-grip';
    grip.title = '끌어서 크기 바꾸기';
    panel.append(bar, frame, grip);
    bindFloatHandles(panel, bar, grip);
    return panel;
  }

  /** 접기 버튼: 이름 줄만 남기고 접거나 다시 펼칩니다. */
  function toggleFloatCollapse() {
    const panel = floatState.element;
    if (!panel) return;
    const collapsed = panel.classList.toggle('chzzk-grid-float-collapsed');
    const button = panel.querySelector('.chzzk-grid-float-collapse');
    if (button) button.textContent = collapsed ? '펼치기' : '접기';
    placeFloatPanel(readFloatBounds(panel));
    saveFloatPanelState();
  }

  /** 저장된 상태를 읽습니다. */
  async function loadFloatPanelState() {
    try {
      const data = await chrome.storage.local.get(FLOAT_PANEL_STORAGE_KEY);
      const saved = data[FLOAT_PANEL_STORAGE_KEY];
      return saved && typeof saved === 'object' ? saved : {};
    } catch (error) {
      return {};
    }
  }

  /** 사용자가 고른 패널 색을 바깥 카드(이름 줄)에도 입힙니다. 고른 색이 없으면 페이지 배경색을 따릅니다. */
  function applyFloatTheme(theme) {
    const panel = floatState.element;
    if (!panel) return;
    const hex = /^#[0-9a-f]{6}$/i.test(theme?.bg || '') ? theme.bg : '';
    const background = hex || getPageBackgroundColor();
    if (background) panel.style.setProperty('--chzzk-grid-float-bg', background);
    else panel.style.removeProperty('--chzzk-grid-float-bg');
    const [red, green, blue] = hex ? [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16)) : [0, 0, 0];
    panel.classList.toggle('chzzk-grid-float-light', (red * 299 + green * 587 + blue * 114) / 1000 > 150);
  }

  /** 저장된 패널 색을 읽어 적용합니다. */
  async function loadFloatTheme() {
    try {
      applyFloatTheme((await chrome.storage.local.get(FLOAT_THEME_STORAGE_KEY))[FLOAT_THEME_STORAGE_KEY]);
    } catch (error) {
      applyFloatTheme(null);
    }
  }

  /** 미니 패널을 엽니다. (이미 열려 있으면 그대로) */
  async function openFloatPanel() {
    if (floatState.element || floatState.opening || !document.body) return;
    floatState.opening = true;
    const [saved, tokenResponse] = await Promise.all([loadFloatPanelState(), sendFloatMessage({ type: 'GET_FLOAT_TOKEN' })]);
    floatState.opening = false;
    if (!tokenResponse?.token) return;
    floatState.saved = saved;
    floatState.element = createFloatPanel(tokenResponse.token);
    document.body.appendChild(floatState.element);
    loadFloatTheme();
    if (saved.collapsed) toggleFloatCollapse();
    placeFloatPanel(saved);
    saveFloatPanelState();
  }

  /** 미니 패널을 닫습니다. (위치·크기는 기억) */
  function closeFloatPanel() {
    if (!floatState.element) return;
    floatState.element.remove();
    floatState.element = null;
    saveFloatPanelState();
  }

  /** 단축키(Alt+Q): 열려 있으면 닫고, 닫혀 있으면 엽니다. */
  async function toggleFloatPanel() {
    if (floatState.element) closeFloatPanel();
    else await openFloatPanel();
  }

  /** (치지직) 페이지를 열 때 지난번에 열어 둔 채였으면 다시 띄웁니다. */
  async function restoreFloatPanel() {
    const saved = await loadFloatPanelState();
    if (saved.open) openFloatPanel();
  }

  /** 백그라운드에서 온 '띄우기 / 켜고 끄기' 요청을 처리합니다. */
  function handleFloatMessage(message, sender, sendResponse) {
    if (message?.type !== 'TOGGLE_FLOAT_PANEL' && message?.type !== 'SHOW_FLOAT_PANEL') return false;
    const action = message.type === 'SHOW_FLOAT_PANEL' ? openFloatPanel : toggleFloatPanel;
    action().then(() => sendResponse({ ok: true, open: Boolean(floatState.element) }));
    return true;
  }

  chrome.runtime.onMessage.addListener(handleFloatMessage);
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[FLOAT_THEME_STORAGE_KEY]) applyFloatTheme(changes[FLOAT_THEME_STORAGE_KEY].newValue);
  });
  window.addEventListener('resize', () => {
    if (floatState.element) placeFloatPanel(readFloatBounds(floatState.element));
  });
  globalThis.chzzkGridFloat = {
    open: openFloatPanel,
    toggle: toggleFloatPanel,
    restore: restoreFloatPanel,
    // 테스트용: 위치를 직접 정하거나 접기
    place: placeFloatPanel,
    collapse: toggleFloatCollapse,
  };
}
