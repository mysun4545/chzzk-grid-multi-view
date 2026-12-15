'use strict';

/* =========================================================
 * 치즈한판 content.js
 * - 최상위 페이지: 팔로우 채널 드래그 감지, 드롭 존, 멀티뷰 그리드 오버레이
 * - 그리드 셀(iframe) 내부: 플레이어만 화면에 꽉 차게 표시하고 음소거를 제어
 * ========================================================= */

const CHZZK_ORIGIN = 'https://chzzk.naver.com';
const CHANNEL_PATH_PATTERN = /\/(?:live\/)?([0-9a-f]{32})(?:[/?#]|$)/i;
const CHANNEL_ID_PATTERN = /^[0-9a-f]{32}$/i;
const MAX_GRID_CHANNELS = 6;
const CELL_FRAME_NAME = 'chzzk-grid-cell';
const PREVIEW_FRAME_NAME = 'chzzk-grid-preview'; // 팔로잉 목록 영상 미리보기 (live-preview.js)
const CHAT_FRAME_NAME = 'chzzk-grid-chat';
const DRAG_DATA_TYPE = 'application/x-chzzk-grid';
const MESSAGE_SOURCE = 'chzzk-grid';
const LINK_SELECTOR = 'a[href*="/live/"]';
const HISTORY_SAVE_DELAY_MS = 1500;
const OVERLAY_SYNC_INTERVAL_MS = 500;
const CELL_LAYOUT_INTERVAL_MS = 1000;
const DOM_OBSERVE_DELAY_MS = 300;
const TALL_GRID_RATIO = 1.3;
const TOAST_DURATION_MS = 2500;
const PLACEHOLDER_NAME = '추가된 채널';
const GENERIC_TITLE_NAMES = ['치지직', 'chzzk', '치지직 chzzk', 'chzzk 치지직', 'naver chzzk'];
const DEFAULT_CHAT_WIDTH = 360;
const MIN_CHAT_WIDTH = 300;
const MAX_CHAT_WIDTH = 560;
const CHAT_WIDTH_STORAGE_KEY = 'chatWidth';
// 📐 칸 크기 조절: 분할 수·모양별 열/행 비율 저장, 두 칸 합의 15%보다 작게는 줄이지 않음
const TRACK_SIZES_STORAGE_KEY = 'gridTrackSizes';
const MIN_TRACK_RATIO = 0.15;
const MAX_TRACK_WEIGHT = 10;
const CHAT_MODE_STORAGE_KEY = 'chatMode';
const CHAT_MODES = ['side', 'cell', 'off'];
const CHAT_MODE_LABELS = { side: '채팅: 오른쪽', cell: '채팅: 화면별', off: '채팅: 끔' };

// 소리 모드: solo = 한 화면만, mix = 메인은 원래 볼륨 + 나머지는 작게
const AUDIO_MODES = ['solo', 'mix'];
const AUDIO_MODE_LABELS = { solo: '소리: 하나만', mix: '소리: 섞어 듣기' };
const AUDIO_MODE_STORAGE_KEY = 'audioMode';
const DUCK_VOLUME_RATIO = 0.2;

// 멀티뷰 인증샷 설정
const CAPTURE_JPEG_QUALITY = 0.9;
const CAPTURE_MAX_WIDTH = 1920;
const CAPTURE_TIMEOUT_MS = 4000;
const CORS_FRAME_TIMEOUT_MS = 3000; // 허락 요청(CORS)을 붙여 영상을 다시 열 때 기다리는 시간
const CAPTURE_FOOTER_HEIGHT = 64;
const CAPTURE_BASE_WIDTH = 1280;
const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_QUALITY = 0.7;
const CAPTURE_FONT = '"Pretendard Variable", Pretendard, "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
const DATE_LABEL_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit',
});

// 🎬 하이라이트 앨범 / 📈 채팅 온도계 설정
const HIGHLIGHT_CAPTURE_WIDTH = 480;
const THERMO_SAMPLES = 30;
const THERMO_WIDTH = 120;
const THERMO_HEIGHT = 32;
const THERMO_HOT_RATIO = 1.8;
const CELL_SAMPLE_PRIORITY_MS = 5000;

// 🔀 자리 바꾸기 / ⌨️ 단축키 / 🔗 공유 링크 설정
const SWAP_DATA_TYPE = 'application/x-chzzk-grid-swap';
const SHARE_HASH_PATTERN = /chzzk-grid=([^&]+)(?:&n=([^&]*))?/;
const CELL_FORWARD_KEY_PATTERN = /^(Digit[1-6]|Numpad[1-6]|KeyF|KeyM|KeyC|KeyS|Slash)$/;
const SHORTCUT_HELP = [
  ['1 ~ 6', '그 화면 소리 듣기 (포커스 중이면 크게 보기도 이동)'],
  ['F', '포커스 모드 켜기 / 끄기'],
  ['M', '소리: 하나만 ↔ 섞어 듣기'],
  ['C', '채팅: 오른쪽 → 화면별 → 끔'],
  ['S', '인증샷'],
  ['Esc', '도움말 닫기 · 크게 보기 해제 · 포커스 해제'],
  ['?', '이 도움말 열기 / 닫기'],
  ['Alt + Shift + 1~6', '채팅 폭발 효과 시연'],
];

// 🗣️ 키워드 알림 / 📊 시청 리포트 설정
const KEYWORD_STORAGE_KEY = 'keywordAlert';
const MAX_KEYWORDS = 20;
const KEYWORD_WARMUP_MS = 5000;
const KEYWORD_COOLDOWN_MS = 15000;
const KEYWORD_HIGHLIGHT_MS = 4000;
const WATCH_TICK_MS = 60 * 1000;
const CELL_LIVE_INFO_REFRESH_MS = 3 * 60 * 1000;
const CELL_LIVE_INFO_DELAY_MS = 800;

// 채팅 폭발 감지 설정
const CHAT_SAMPLE_INTERVAL_MS = 2000;
const CHAT_LIST_SELECTORS = [
  '[class*="live_chatting_list_wrapper"]',
  '[class*="live_chatting_list_container"]',
  '[class*="chatting_list"]',
  '[class*="chat_list"]',
  '[role="log"]',
];
const REACTION_PATTERN = /ㅋㅋㅋ|ㅎㅎㅎ|ㄷㄷ|ㅗㅜㅑ|ㅠㅠㅠ|\?\?\?|!!!|와+아|미쳤|레전드|wow|lol/i;
const HYPE_WINDOW_SAMPLES = 2;
const HYPE_WARMUP_SAMPLES = 5;
const HYPE_BASELINE_ALPHA = 0.1;
const HYPE_SPIKE_RATIO = 2.5;
const HYPE_MIN_MESSAGES = 8;
const HYPE_MIN_REACTIONS = 5;
const HYPE_DURATION_MS = 8000;
const HYPE_COOLDOWN_MS = 20000;
const HYPE_AUTO_AUDIO_STORAGE_KEY = 'hypeAutoAudio'; // 예전 설정(켬/끔) 호환용
const HYPE_MODE_STORAGE_KEY = 'hypeMode';
const THERMO_VISIBLE_STORAGE_KEY = 'thermoVisible';
const HYPE_MODES = ['on', 'auto', 'off'];
const HYPE_MODE_LABELS = { on: '폭발 효과: 켬', auto: '폭발 효과 + 자동 소리', off: '폭발 효과: 끔' };
const HYPE_MODE_TOASTS = {
  on: '폭발 효과 켬',
  auto: '폭발 효과 켬 · 터진 화면으로 소리도 옮겨요',
  off: '폭발 효과 끔 (온도계는 그대로)',
};

/* ---------------------------------------------------------
 * 공통 유틸리티
 * --------------------------------------------------------- */

/** 링크 주소에서 치지직 채널 ID(32자리 16진수)를 추출합니다. */
function extractChannelId(href) {
  if (!href) return null;
  try {
    const url = new URL(href, CHZZK_ORIGIN);
    if (url.hostname !== 'chzzk.naver.com') return null;
    const match = url.pathname.match(CHANNEL_PATH_PATTERN);
    return match ? match[1].toLowerCase() : null;
  } catch (error) {
    return null;
  }
}

/** 공백을 정리하고 길이를 제한한 텍스트를 반환합니다. */
function cleanText(text) {
  return (text || '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

/** 탭 제목(예: '채널명 - CHZZK')에서 채널 닉네임을 추출합니다. 일반 제목이면 빈 문자열 */
function getChannelNameFromTitle() {
  const name = cleanText(document.title.split(/\s[-|]\s/)[0]);
  return name && !GENERIC_TITLE_NAMES.includes(name.toLowerCase()) ? name : '';
}

/** 채널 객체가 올바른 형식인지 검사합니다. */
function isValidChannel(channel) {
  return Boolean(channel && typeof channel.id === 'string' && CHANNEL_ID_PATTERN.test(channel.id));
}

/** 화면에서 가장 크게 보이는 <video> 요소를 찾습니다. (플레이어 영역을 찾을 때 사용) */
function findMainVideo() {
  let best = null;
  let bestArea = -1;
  document.querySelectorAll('video').forEach((video) => {
    const rect = video.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (area > bestArea) {
      best = video;
      bestArea = area;
    }
  });
  return best;
}

/**
 * 실제 방송 화면이 나오는 <video>를 찾습니다. (소리 · 재생 · 인증샷에 사용)
 * 치지직 방송 페이지에는 크기가 같은 빈 <video>가 여러 개 있어서(실제 측정: 4개 중 마지막만 재생),
 * 화면 데이터가 있는 영상을 고르고, 없으면 가장 큰 영상을 돌려줍니다.
 * 플레이어 영역 찾기에는 쓰지 않습니다. (불러오는 중 잠깐 생기는 영상을 잡으면 플레이어가 사라짐)
 */
function findActiveVideo() {
  const videos = [...document.querySelectorAll('video')].filter((video) => video.readyState >= 2);
  return videos.find((video) => !video.paused) || videos[0] || findMainVideo();
}

/** 비디오와 거의 같은 크기를 가진 가장 바깥쪽 부모(플레이어 영역)를 찾습니다. */
function findPlayerContainer(video) {
  const base = video.getBoundingClientRect();
  let container = video;
  let node = video.parentElement;
  while (node && node !== document.body) {
    const rect = node.getBoundingClientRect();
    const tooBig = rect.width > base.width + 40 || rect.height > base.height + 60;
    if (tooBig) break;
    container = node;
    node = node.parentElement;
  }
  return container;
}

/** 확장 프로그램 백그라운드로 메시지를 안전하게 보냅니다. */
async function sendToBackground(message) {
  if (!chrome.runtime?.id) return null;
  try {
    return await chrome.runtime.sendMessage(message);
  } catch (error) {
    console.warn('[치즈한판] 백그라운드와 통신할 수 없습니다:', error.message);
    return null;
  }
}

/** 화면 하단에 잠깐 나타나는 안내 메시지를 표시합니다. */
function showToast(message) {
  if (!document.body) return;
  const toast = document.createElement('div');
  toast.className = 'chzzk-grid-toast';
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), TOAST_DURATION_MS);
}

/** 글자를 입력하는 중인 요소(입력창·채팅창 등)인지 확인합니다. (단축키 무시용) */
function isTypingTarget(target) {
  if (!target || target.nodeType !== Node.ELEMENT_NODE) return false;
  return target.isContentEditable || Boolean(target.closest('input, textarea, select, [contenteditable]'));
}

/* ---------------------------------------------------------
 * 그리드 셀(iframe) 모드
 * --------------------------------------------------------- */

const cellState = {
  muted: true, ducked: false, container: null, video: null, reportedName: '', savedVolume: null, duckedVolume: null,
};

/** 현재 문서가 치즈한판이 만든 멀티뷰 셀(iframe) 또는 영상 미리보기인지 확인합니다. */
function isGridCellFrame() {
  return window.top !== window && [CELL_FRAME_NAME, PREVIEW_FRAME_NAME].includes(window.name);
}

/** 셀 모드 초기화: 플레이어만 남기기 + 부모 페이지와 음소거 상태 통신 */
function initCellMode() {
  document.documentElement.classList.add('chzzk-grid-cell-mode');
  window.addEventListener('message', handleCellMessage);
  // 셀 화면을 클릭한 뒤에도 멀티뷰 단축키가 동작하도록, 치지직보다 먼저 키를 받아 부모 페이지로 전달합니다.
  window.addEventListener('keydown', forwardCellKey, true);
  window.parent.postMessage({ source: MESSAGE_SOURCE, type: 'CELL_READY' }, CHZZK_ORIGIN);
  const tick = () => {
    applyCellLayout();
    reportCellName();
    keepPreviewPlaying();
  };
  setInterval(tick, CELL_LAYOUT_INTERVAL_MS);
  tick();
}

/**
 * [영상 미리보기] 멈춰 있으면 소리 끈 채로 재생합니다.
 * 치지직 플레이어는 소리 켠 자동 재생을 시도하는데, 크롬이 컴퓨터마다(사이트 시청 기록에 따라) 막을 수 있어서
 * 소리 끈 재생(크롬이 항상 허용)으로 다시 시작해 줍니다. 미리보기는 사용자가 직접 멈출 수 없어서 항상 재생 유지
 */
function keepPreviewPlaying() {
  if (window.name !== PREVIEW_FRAME_NAME) return;
  const video = findActiveVideo();
  if (!video || !video.paused || video.readyState < 2) return;
  video.play().catch(() => {
    video.muted = true;
    cellState.muted = true;
    video.play().catch(() => {});
  });
}

/** 이 셀 방송의 채널 닉네임(탭 제목에서 추출)을 부모 페이지에 알립니다. (바뀔 때만 전송) */
function reportCellName() {
  const name = getChannelNameFromTitle();
  if (!name || name === cellState.reportedName) return;
  cellState.reportedName = name;
  window.parent.postMessage({ source: MESSAGE_SOURCE, type: 'CELL_INFO', name }, CHZZK_ORIGIN);
}

/** 부모 페이지에서 보낸 음소거 지시를 처리합니다. (지시가 올 때만 적용) */
function handleCellMessage(event) {
  if (event.origin !== CHZZK_ORIGIN || event.source !== window.parent) return;
  const data = event.data;
  if (!data || data.source !== MESSAGE_SOURCE) return;
  if (data.type === 'CAPTURE_FRAME') {
    replyCapturedFrame(data.requestId, data.maxWidth);
    return;
  }
  if (data.type !== 'SET_MUTED') return;
  cellState.muted = Boolean(data.muted);
  cellState.ducked = Boolean(data.ducked);
  applyCellMute(findActiveVideo());
}

/** 플레이어 영역만 남기고 나머지 페이지 요소를 숨깁니다. */
function applyCellLayout() {
  const video = findMainVideo();
  if (!video) return;
  const current = cellState.container;
  if (!current || !current.isConnected || !current.contains(video)) {
    clearCellClasses();
    cellState.container = findPlayerContainer(video);
    markCellPath(cellState.container, video);
  }
  isolateCellPlayer(cellState.container);
  const active = findActiveVideo();
  if (cellState.video !== active) {
    // 실제 방송 영상이 새로 나타났을 때 한 번만 음소거 상태를 적용합니다. (사용자 조작을 덮어쓰지 않음)
    cellState.video = active;
    applyCellMute(active);
  }
}

/** 플레이어 컨테이너부터 비디오까지의 경로에 확대용 클래스를 붙입니다. */
function markCellPath(container, video) {
  container.classList.add('chzzk-grid-cell-player');
  let node = video;
  while (node && node !== container) {
    node.classList.add('chzzk-grid-cell-fill');
    node = node.parentElement;
  }
}

/**
 * 플레이어 → body까지 올라가며, 경로 위 요소는 꽉 채우고 형제 요소(헤더·사이드바·채팅 등)는 숨깁니다.
 * position: fixed는 상위 요소의 transform 때문에 깨질 수 있어 사용하지 않습니다.
 */
function isolateCellPlayer(container) {
  let node = container;
  while (node && node.parentElement) {
    const parent = node.parentElement;
    if (node !== container) node.classList.add('chzzk-grid-cell-path');
    Array.from(parent.children).forEach((sibling) => {
      if (sibling !== node) sibling.classList.add('chzzk-grid-cell-hidden');
    });
    node = parent;
  }
}

/** 이전에 붙인 셀 모드 클래스를 모두 제거합니다. */
function clearCellClasses() {
  const classes = ['chzzk-grid-cell-player', 'chzzk-grid-cell-fill', 'chzzk-grid-cell-path', 'chzzk-grid-cell-hidden'];
  document.querySelectorAll(classes.map((name) => `.${name}`).join(',')).forEach((element) => {
    element.classList.remove(...classes);
  });
}

/** 현재 음소거 상태를 비디오에 반영합니다. 소리를 켤 때 멈췄다면 다시 재생합니다. */
function applyCellMute(video) {
  if (!video) return;
  video.muted = cellState.muted;
  if (!cellState.muted && video.volume === 0) video.volume = 0.5;
  applyCellDuck(video);
  if (!cellState.muted && video.paused) video.play().catch(() => {});
}

/**
 * [섞어 듣기] 보조 화면이면 볼륨을 원래의 일부로 줄이고, 메인이 되면 원래 볼륨으로 되돌립니다.
 * 줄여둔 동안 사용자가 플레이어 슬라이더로 볼륨을 바꿨다면 그 값을 존중해 되돌리지 않습니다.
 */
function applyCellDuck(video) {
  if (cellState.ducked && !cellState.muted) {
    if (cellState.savedVolume === null) cellState.savedVolume = video.volume || 0.5;
    cellState.duckedVolume = Math.round(cellState.savedVolume * DUCK_VOLUME_RATIO * 100) / 100;
    video.volume = cellState.duckedVolume;
    return;
  }
  if (cellState.savedVolume === null) return;
  const untouched = Math.abs(video.volume - cellState.duckedVolume) < 0.01;
  if (untouched) video.volume = cellState.savedVolume;
  cellState.savedVolume = null;
  cellState.duckedVolume = null;
}

/**
 * 셀 안에서 누른 멀티뷰 단축키를 부모 페이지로 전달합니다.
 * 치지직 플레이어의 같은 키(F 전체 화면, M 음소거 등)와 겹치지 않도록 여기서 가로챕니다.
 */
function forwardCellKey(event) {
  if (isTypingTarget(event.target) || event.ctrlKey || event.metaKey) return;
  const isDemo = event.altKey && event.shiftKey && /^Digit[1-6]$/.test(event.code);
  if (!isDemo && (event.altKey || !CELL_FORWARD_KEY_PATTERN.test(event.code))) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const message = { source: MESSAGE_SOURCE, type: 'CELL_KEY', code: event.code, altKey: event.altKey, shiftKey: event.shiftKey };
  window.parent.postMessage(message, CHZZK_ORIGIN);
}

/** 영상 한 장면을 캔버스에 그려 JPEG data URL로 만듭니다. (다른 주소 영상이면 SecurityError를 던짐) */
function drawVideoToDataUrl(video, maxWidth) {
  const scale = Math.min(1, (Number(maxWidth) || video.videoWidth) / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', CAPTURE_JPEG_QUALITY);
}

/**
 * 치지직 영상은 다른 주소(api.chzzk.naver.com)에서 바로 재생돼서 캔버스에서 그림을 꺼낼 수 없습니다(Tainted canvas).
 * 그래서 같은 영상 주소를 "허락 요청(CORS)"을 붙인 소리 없는 영상으로 잠깐 열어 한 장면만 찍고 바로 닫습니다.
 */
function captureCorsFrame(src, maxWidth) {
  return new Promise((resolve) => {
    const clone = document.createElement('video');
    Object.assign(clone, { crossOrigin: 'anonymous', muted: true, playsInline: true });
    const finish = (dataUrl) => {
      clearTimeout(timer);
      clone.removeAttribute('src');
      clone.load(); // 연결 끊기
      resolve(dataUrl);
    };
    const timer = setTimeout(() => finish(null), CORS_FRAME_TIMEOUT_MS);
    clone.addEventListener('loadeddata', () => {
      try {
        finish(clone.videoWidth ? drawVideoToDataUrl(clone, maxWidth) : null);
      } catch (error) {
        finish(null);
      }
    }, { once: true });
    clone.addEventListener('error', () => finish(null), { once: true });
    clone.src = src;
    clone.play().catch(() => {});
  });
}

/** 지금 재생 중인 영상 한 장면을 JPEG로 찍어 반환합니다. (찍을 수 없으면 null) */
async function captureVideoFrame(maxWidth) {
  const video = findActiveVideo();
  if (!video || !video.videoWidth || !video.videoHeight) return null;
  try {
    return drawVideoToDataUrl(video, maxWidth);
  } catch (error) {
    // 다른 주소에서 온 영상: 허락 요청을 붙여 다시 열어서 찍기
    const src = video.currentSrc;
    if (error.name !== 'SecurityError' || !/^https:/.test(src)) return null;
    const dataUrl = await captureCorsFrame(src, maxWidth);
    if (!dataUrl) console.warn('[치즈한판] 이 화면은 캡처할 수 없습니다');
    return dataUrl;
  }
}

/** 부모 페이지의 캡처 요청에 찍은 장면으로 답합니다. */
async function replyCapturedFrame(requestId, maxWidth) {
  const dataUrl = await captureVideoFrame(maxWidth);
  window.parent.postMessage({ source: MESSAGE_SOURCE, type: 'FRAME_CAPTURED', requestId, dataUrl }, CHZZK_ORIGIN);
}

/* ---------------------------------------------------------
 * 채팅 감시 (셀 iframe / 채팅 iframe 내부)
 * - 2초마다 새 채팅 수와 반응 채팅(ㅋㅋㅋ 등) 수를 최상위 페이지에 보고합니다.
 * --------------------------------------------------------- */

const chatWatchState = {
  channelId: null, kind: '', list: null, observer: null, count: 0, reactions: 0, keywords: [], attachedAt: 0,
};

/** 현재 문서가 치즈한판이 만든 채팅 iframe인지 확인합니다. */
function isGridChatFrame() {
  return window.top !== window && window.name === CHAT_FRAME_NAME;
}

/** 채팅 감시를 시작합니다. kind: 'cell'(방송 화면 iframe) 또는 'chat'(채팅 iframe) */
function initChatWatcher(kind) {
  const channelId = extractChannelId(location.pathname);
  if (!channelId) return;
  Object.assign(chatWatchState, { channelId, kind });
  setInterval(reportChatSample, CHAT_SAMPLE_INTERVAL_MS);
  loadKeywordSettings();
  loadVoteSettings();
}

/** 키워드 알림 설정을 불러오고, 사이드 패널에서 바뀌면 바로 반영합니다. */
async function loadKeywordSettings() {
  try {
    const data = await chrome.storage.local.get(KEYWORD_STORAGE_KEY);
    applyKeywordSettings(data[KEYWORD_STORAGE_KEY]);
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes[KEYWORD_STORAGE_KEY]) applyKeywordSettings(changes[KEYWORD_STORAGE_KEY].newValue);
    });
  } catch (error) {
    console.warn('[치즈한판] 키워드 설정을 불러올 수 없습니다:', error.message);
  }
}

/** 켜져 있을 때만 키워드 목록(소문자)을 준비합니다. 꺼져 있으면 빈 목록 */
function applyKeywordSettings(settings) {
  const keywords = settings?.enabled && Array.isArray(settings.keywords) ? settings.keywords : [];
  chatWatchState.keywords = keywords
    .filter((keyword) => typeof keyword === 'string' && keyword.trim())
    .map((keyword) => keyword.trim().toLowerCase())
    .slice(0, MAX_KEYWORDS);
}

/** 새 채팅 줄에 키워드가 있으면 최상위 페이지에 알립니다. (감시 시작 직후 쌓이는 예전 채팅은 제외) */
function checkKeywords(text) {
  if (!chatWatchState.keywords.length || Date.now() - chatWatchState.attachedAt < KEYWORD_WARMUP_MS) return;
  const lower = text.toLowerCase();
  const keyword = chatWatchState.keywords.find((item) => lower.includes(item));
  if (!keyword) return;
  const cleaned = text.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (chatWatchState.kind === 'page') {
    handlePageKeywordHit(keyword, cleaned); // 방송 하나 볼 때: 이 페이지에서 바로 알림
    return;
  }
  const message = { source: MESSAGE_SOURCE, type: 'KEYWORD_HIT', channelId: chatWatchState.channelId, keyword, text: cleaned };
  window.top.postMessage(message, CHZZK_ORIGIN);
}

/** [방송 하나 볼 때] 이 방송 채팅 감시를 시작합니다. (멀티뷰 칸 · 채팅 iframe이 아닌 일반 방송 페이지) */
function initPageKeywordWatcher() {
  chatWatchState.kind = 'page';
  loadKeywordSettings();
  loadVoteSettings();
  setInterval(watchPageChat, CHAT_SAMPLE_INTERVAL_MS);
}

/**
 * 2초마다: 방송 페이지면 채팅 목록에 감시를 붙이고, 다른 방송으로 옮기면(새로고침 없는 이동) 새로 붙입니다.
 * 키워드 알림 · 투표 집계가 모두 꺼져 있거나 멀티뷰가 열려 있으면 쉽니다. (멀티뷰는 칸들이 감시 → 같은 채팅 두 번 알림 방지)
 */
function watchPageChat() {
  const channelId = location.pathname.startsWith('/live/') ? extractChannelId(location.pathname) : null;
  const watching = chatWatchState.keywords.length || voteState.enabled; // 키워드 알림 또는 투표 집계
  const active = Boolean(channelId && watching && !gridState.overlay);
  if (!active || channelId !== chatWatchState.channelId) {
    chatWatchState.observer?.disconnect();
    chatWatchState.list = null;
    chatWatchState.channelId = active ? channelId : null;
  }
  chatWatchState.count = 0;
  chatWatchState.reactions = 0;
  if (active) attachChatObserver();
}

/** 페이지에서 채팅 목록 요소를 찾습니다. (치지직 구조가 바뀌어도 null이면 조용히 넘어감) */
function findChatList() {
  for (const selector of CHAT_LIST_SELECTORS) {
    const element = document.querySelector(selector);
    if (element) return element;
  }
  return null;
}

/** 채팅 목록에 MutationObserver를 연결합니다. (목록이 다시 그려지면 새로 연결) */
function attachChatObserver() {
  if (chatWatchState.list?.isConnected) return;
  chatWatchState.observer?.disconnect();
  const list = findChatList();
  chatWatchState.list = list;
  if (!list) return;
  chatWatchState.observer = new MutationObserver(countChatMutations);
  chatWatchState.observer.observe(list, { childList: true, subtree: true });
  chatWatchState.attachedAt = Date.now();
  console.info(`[치즈한판] 채팅 감지 시작 (${chatWatchState.kind})`);
}

/** 새로 추가된 채팅 줄을 세고, 반응 채팅인지 검사합니다. */
function countChatMutations(records) {
  records.forEach((record) => {
    // 채팅 줄이 쌓이는 목록에 추가된 요소만 셉니다. (이모티콘 이미지 로딩 등은 제외)
    if (record.target.childElementCount < 3) return;
    record.addedNodes.forEach((node) => {
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const text = node.textContent || '';
      if (!text.trim() && !node.querySelector('img')) return;
      chatWatchState.count += 1;
      if (REACTION_PATTERN.test(text)) chatWatchState.reactions += 1;
      checkKeywords(text);
      checkChatVote(node); // 🗳️ 채팅 투표 집계 (chat-vote.js)
    });
  });
}

/** 지난 2초 동안의 채팅 수를 최상위 페이지에 보고하고 초기화합니다. */
function reportChatSample() {
  attachChatObserver();
  if (!chatWatchState.list) return;
  const { channelId, kind, count, reactions } = chatWatchState;
  window.top.postMessage({ source: MESSAGE_SOURCE, type: 'CHAT_SAMPLE', channelId, kind, count, reactions }, CHZZK_ORIGIN);
  chatWatchState.count = 0;
  chatWatchState.reactions = 0;
}

/* ---------------------------------------------------------
 * 최상위 페이지: 채널 정보 추출 및 드래그 가능 표시
 * --------------------------------------------------------- */

const gridState = {
  channels: [],
  overlay: null,
  body: null,
  cells: new Map(),
  expanded: false,
  chatMode: 'side',
  audioMode: 'solo',
  focusId: null,
  swapSourceId: null,
  watchTimer: null,
  liveInfoTimer: null,
  liveInfoDelay: null,
  sideChannelId: null,
  sideChat: null,
  lastRect: null,
  audioChannelId: null,
  saveTimer: null,
  syncTimer: null,
  pausedVideo: null,
  dropZone: null,
  trackSizes: {},
  resizeLayer: null,
  resizeObserver: null,
};

/** 링크(<a>) 요소에서 채널 ID, 이름, 프로필 이미지를 추출합니다. */
function extractChannelInfo(anchor) {
  const id = extractChannelId(anchor.getAttribute('href'));
  if (!id) return null;
  const image = anchor.querySelector('img');
  const nameElement = anchor.querySelector('[class*="name"]');
  const name = cleanText(nameElement?.textContent)
    || cleanText(anchor.getAttribute('aria-label'))
    || cleanText(anchor.title)
    || cleanText(image?.alt)
    || cleanText(anchor.textContent)
    || PLACEHOLDER_NAME;
  const imageUrl = image?.src?.startsWith('https://') ? image.src : '';
  return { id, name, image: imageUrl };
}

/** 현재 시청 중인 라이브 페이지의 채널 정보를 반환합니다. */
function getCurrentChannel() {
  if (!location.pathname.startsWith('/live/')) return null;
  const id = extractChannelId(location.pathname);
  if (!id) return null;
  const name = getChannelNameFromTitle() || '현재 방송';
  return { id, name, image: '' };
}

/** 라이브 채널 링크를 드래그 가능하도록 표시합니다. */
function markDraggableLinks() {
  document.querySelectorAll(LINK_SELECTOR).forEach((anchor) => {
    if (anchor.classList.contains('chzzk-grid-draggable')) return;
    if (anchor.closest('.chzzk-grid-overlay')) return;
    if (!extractChannelId(anchor.getAttribute('href'))) return;
    anchor.setAttribute('draggable', 'true');
    anchor.classList.add('chzzk-grid-draggable');
  });
}

/** SPA 화면 변경을 감지해 새로 생긴 팔로우 목록 링크를 처리합니다. */
function observePage() {
  let scheduled = false;
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      markDraggableLinks();
    }, DOM_OBSERVE_DELAY_MS);
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

/* ---------------------------------------------------------
 * 드래그 앤 드롭 및 드롭 존
 * --------------------------------------------------------- */

/** 채널 링크 드래그가 시작되면 채널 정보를 담고 드롭 존을 띄웁니다. */
function handleDragStart(event) {
  const anchor = event.target?.closest?.('a[href]');
  if (!anchor || anchor.closest('.chzzk-grid-overlay')) return;
  const info = extractChannelInfo(anchor);
  if (!info || !event.dataTransfer) return;
  event.dataTransfer.setData(DRAG_DATA_TYPE, JSON.stringify(info));
  event.dataTransfer.effectAllowed = 'copyLink';
  showDropZone();
}

/** 다른 탭·창에서 링크를 끌고 들어온 경우에도 드롭 존을 띄웁니다. */
function handleDocumentDragEnter(event) {
  const types = Array.from(event.dataTransfer?.types || []);
  if (types.includes(DRAG_DATA_TYPE) || types.includes('text/uri-list')) showDropZone();
}

/** 드롭 존 요소를 만들고 이벤트를 연결합니다. */
function createDropZone() {
  const zone = document.createElement('div');
  zone.className = 'chzzk-grid-dropzone';
  const label = document.createElement('div');
  label.className = 'chzzk-grid-dropzone-label';
  zone.appendChild(label);
  zone.addEventListener('dragover', handleDropZoneDragOver);
  zone.addEventListener('dragleave', () => zone.classList.remove('chzzk-grid-dropzone-active'));
  zone.addEventListener('drop', handleDrop);
  document.body.appendChild(zone);
  return zone;
}

/** 다음에 추가될 경우의 분할 수를 계산합니다. */
function getNextChannelCount() {
  if (gridState.overlay) return gridState.channels.length + 1;
  return getCurrentChannel() ? 2 : 1;
}

/** 플레이어 위에 반투명 드롭 존을 표시합니다. */
function showDropZone() {
  if (!document.body) return;
  if (!gridState.dropZone) gridState.dropZone = createDropZone();
  const zone = gridState.dropZone;
  const count = getNextChannelCount();
  zone.firstChild.textContent = count > MAX_GRID_CHANNELS
    ? `멀티뷰는 최대 ${MAX_GRID_CHANNELS}개까지만 돼요`
    : `여기에 놓으면 ${Math.max(count, 2)}분할로 바뀌어요`;
  placeElementOverPlayer(zone, gridState.expanded);
  zone.classList.add('chzzk-grid-dropzone-visible');
}

/** 드롭 존을 숨깁니다. */
function hideDropZone() {
  const zone = gridState.dropZone;
  if (!zone) return;
  zone.classList.remove('chzzk-grid-dropzone-visible', 'chzzk-grid-dropzone-active');
}

/** 드롭 존 위에서 드롭을 허용합니다. */
function handleDropZoneDragOver(event) {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  gridState.dropZone?.classList.add('chzzk-grid-dropzone-active');
}

/** 드롭된 데이터에서 채널을 읽어 멀티뷰에 추가합니다. */
function handleDrop(event) {
  event.preventDefault();
  hideDropZone();
  const channel = readDropData(event.dataTransfer);
  if (!channel) {
    showToast('치지직 채널만 넣을 수 있어요');
    return;
  }
  addChannelToGrid(channel);
}

/** DataTransfer에서 채널 정보(전용 형식 또는 URL)를 읽습니다. */
function readDropData(dataTransfer) {
  if (!dataTransfer) return null;
  try {
    const raw = dataTransfer.getData(DRAG_DATA_TYPE);
    const parsed = raw ? JSON.parse(raw) : null;
    if (isValidChannel(parsed)) return parsed;
  } catch (error) {
    // 전용 형식이 아니면 URL 형식으로 다시 시도합니다.
  }
  const text = dataTransfer.getData('text/uri-list') || dataTransfer.getData('text/plain') || '';
  const id = extractChannelId(text.split('\n')[0].trim());
  return id ? { id, name: PLACEHOLDER_NAME, image: '' } : null;
}

/* ---------------------------------------------------------
 * 오버레이 위치 계산
 * --------------------------------------------------------- */

/** 현재 페이지 플레이어의 화면상 위치를 반환합니다. (없으면 null) */
function getPlayerRect() {
  const video = findMainVideo();
  if (!video) return null;
  const rect = findPlayerContainer(video).getBoundingClientRect();
  return rect.width > 160 && rect.height > 90 ? rect : null;
}

/**
 * 멀티뷰가 차지할 영역을 계산합니다.
 * 플레이어의 왼쪽·위쪽 모서리부터 화면 오른쪽·아래 끝까지(= 원래 플레이어 + 채팅 영역)를 사용하므로,
 * 왼쪽 팔로우 목록과 상단 헤더는 가려지지 않아 계속 드래그할 수 있습니다.
 */
function getContentRect() {
  const player = getPlayerRect();
  if (player) {
    const top = Math.max(player.top, 0);
    const left = Math.max(player.left, 0);
    gridState.lastRect = { top, left, width: document.documentElement.clientWidth - left, height: document.documentElement.clientHeight - top };
  }
  return gridState.lastRect;
}

/** 요소를 콘텐츠 영역(플레이어+채팅)에 겹치거나, 찾을 수 없으면 화면 전체에 배치합니다. */
function placeElementOverPlayer(element, forceFull) {
  const rect = forceFull ? null : getContentRect();
  element.classList.toggle('chzzk-grid-fullscreen', !rect);
  if (!rect) {
    element.style.cssText = '';
    return;
  }
  element.style.top = `${rect.top}px`;
  element.style.left = `${rect.left}px`;
  element.style.width = `${rect.width}px`;
  element.style.height = `${rect.height}px`;
}

/** 오버레이 위치를 갱신하고, 원래 플레이어가 다시 재생되지 않도록 유지합니다. */
function syncOverlay() {
  if (!gridState.overlay) return;
  placeElementOverPlayer(gridState.overlay, gridState.expanded);
  updateGridShape();
  pauseOriginalVideo();
}

/**
 * 멀티뷰 영역 모양에 따라 배치를 고릅니다.
 * 창을 절반으로 줄인 경우처럼 세로로 길면 'tall'로 표시해 화면을 위아래로 쌓습니다. (CSS에서 처리)
 */
function updateGridShape() {
  const body = gridState.body;
  if (!body) return;
  const { width, height } = body.getBoundingClientRect();
  if (!width || !height) return;
  const shape = width / height < TALL_GRID_RATIO ? 'tall' : 'wide';
  if (body.dataset.shape === shape) return;
  body.dataset.shape = shape;
  applyTrackSizes();
}

/** 원래 페이지 플레이어를 음소거·일시정지합니다. (대역폭 절약) */
function pauseOriginalVideo() {
  const video = findMainVideo();
  if (!video) return;
  if (!gridState.pausedVideo || gridState.pausedVideo.video !== video) {
    gridState.pausedVideo = { video, wasMuted: video.muted, wasPlaying: !video.paused };
  }
  if (!video.muted) video.muted = true;
  if (!video.paused) video.pause();
}

/** 멀티뷰를 닫을 때 원래 플레이어 상태를 복원합니다. */
function restoreOriginalVideo() {
  const saved = gridState.pausedVideo;
  gridState.pausedVideo = null;
  if (!saved || !saved.video.isConnected) return;
  saved.video.muted = saved.wasMuted;
  if (saved.wasPlaying) saved.video.play().catch(() => {});
}

/* ---------------------------------------------------------
 * 멀티뷰 그리드
 * --------------------------------------------------------- */

/** 중복 채널을 제거합니다. */
function dedupeChannels(channels) {
  const seen = new Set();
  return channels.filter((channel) => {
    if (!isValidChannel(channel) || seen.has(channel.id)) return false;
    seen.add(channel.id);
    return true;
  });
}

/** 드롭/우클릭 메뉴로 들어온 채널을 멀티뷰에 추가합니다. */
function addChannelToGrid(channel) {
  if (!isValidChannel(channel)) return;
  if (!gridState.overlay) {
    const current = getCurrentChannel();
    if (current?.id === channel.id) {
      showToast('지금 보고 있는 채널이에요');
      return;
    }
    openGrid(current ? [current, channel] : [channel]);
    return;
  }
  if (gridState.channels.some((item) => item.id === channel.id)) {
    showToast('이미 들어가 있는 채널이에요');
    return;
  }
  if (gridState.channels.length >= MAX_GRID_CHANNELS) {
    showToast(`${MAX_GRID_CHANNELS}개까지만 볼 수 있어요`);
    return;
  }
  gridState.channels.push(channel);
  renderGrid();
  scheduleHistorySave();
}

/** 주어진 채널 목록으로 멀티뷰를 엽니다. (히스토리 복원에도 사용) */
function openGrid(channels) {
  const unique = dedupeChannels(channels).slice(0, MAX_GRID_CHANNELS);
  if (!unique.length) return;
  if (!gridState.overlay) createGridOverlay();
  gridState.channels = unique;
  gridState.audioChannelId = unique[0].id;
  pauseOriginalVideo();
  renderGrid();
  sendMuteStates();
  scheduleHistorySave();
}

/** 그리드 오버레이(툴바 + 셀 영역)를 생성합니다. */
function createGridOverlay() {
  const overlay = document.createElement('div');
  overlay.className = 'chzzk-grid-overlay';
  const main = document.createElement('div');
  main.className = 'chzzk-grid-main';
  const body = document.createElement('div');
  body.className = 'chzzk-grid-body';
  const sideChat = createSideChat();
  main.append(body, sideChat);
  overlay.append(createToolbar(), main);
  document.body.appendChild(overlay);
  Object.assign(gridState, { overlay, body, sideChat, cells: new Map() });
  gridState.syncTimer = setInterval(syncOverlay, OVERLAY_SYNC_INTERVAL_MS);
  gridState.watchTimer = setInterval(sendWatchTick, WATCH_TICK_MS);
  gridState.liveInfoTimer = setInterval(refreshCellLiveInfo, CELL_LIVE_INFO_REFRESH_MS);
  window.addEventListener('resize', syncOverlay);
  window.addEventListener('message', handleCellFrameMessage);
  syncOverlay();
  applyChatMode();
  loadChatPreferences();
  loadHypePreference();
  setupTrackResize();
}

/** 공통 버튼을 생성합니다. */
function createButton(text, title, onClick) {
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

/** 멀티뷰 상단 툴바를 생성합니다. */
function createToolbar() {
  const toolbar = document.createElement('div');
  toolbar.className = 'chzzk-grid-toolbar';
  const title = document.createElement('span');
  title.className = 'chzzk-grid-title';
  const expand = createButton('크게 보기', '멀티뷰를 화면 전체로 확장합니다 (Esc로 복귀)', toggleExpanded);
  expand.classList.add('chzzk-grid-expand-button');
  const chat = createButton(CHAT_MODE_LABELS[gridState.chatMode], '채팅 표시 방식 전환: 오른쪽 → 화면별 → 끔', cycleChatMode);
  chat.classList.add('chzzk-grid-chat-mode-button');
  const hype = createButton(HYPE_MODE_LABELS.on, '채팅 폭발 효과 전환: 켬 → 켬 + 자동 소리 → 끔', cycleHypeMode);
  hype.classList.add('chzzk-grid-hype-button');
  const audio = createButton(AUDIO_MODE_LABELS[gridState.audioMode], '소리 모드 전환: 한 화면만 ↔ 메인 + 나머지 작게', cycleAudioMode);
  audio.classList.add('chzzk-grid-audio-mode-button');
  const capture = createButton('인증샷', '지금 멀티뷰 화면을 한 장의 이미지로 저장합니다 (S)', captureMultiview);
  const close = createButton('닫기', '멀티뷰를 닫고 원래 방송으로 돌아갑니다', closeGrid);
  toolbar.append(title, capture, audio, hype, chat, expand, createMoreMenu(), close);
  return toolbar;
}

/** 채널 목록과 화면의 셀을 동기화합니다. (기존 iframe은 다시 로드하지 않음) */
function renderGrid() {
  const { body, cells, channels } = gridState;
  if (!body) return;
  const ids = new Set(channels.map((channel) => channel.id));
  cells.forEach((cell, id) => {
    if (ids.has(id)) return;
    cell.remove();
    cells.delete(id);
  });
  channels.forEach((channel, index) => {
    if (!cells.has(channel.id)) {
      const cell = createCell(channel);
      cells.set(channel.id, cell);
      scheduleCellLiveInfo();
      body.appendChild(cell);
    }
    cells.get(channel.id).style.order = String(index);
  });
  body.dataset.count = String(channels.length);
  updateToolbarTitle();
  updateAudioButtons();
  applyChatMode();
  applyFocus();
}

/** 툴바 제목(분할 수)을 갱신합니다. */
function updateToolbarTitle() {
  const title = gridState.overlay?.querySelector('.chzzk-grid-title');
  if (!title) return;
  title.textContent = `치즈한판 멀티뷰 · ${gridState.channels.length}분할`;
}

/** 채널 하나를 표시하는 셀(iframe + 조작 바)을 생성합니다. */
function createCell(channel) {
  const cell = document.createElement('div');
  cell.className = 'chzzk-grid-cell';
  cell.dataset.channelId = channel.id;
  const video = document.createElement('div');
  video.className = 'chzzk-grid-video';
  const hypeBadge = document.createElement('div');
  hypeBadge.className = 'chzzk-grid-hype-badge';
  video.append(createFrame(channel, cell), createCellBar(channel), hypeBadge, createThermometer());
  cell.appendChild(video);
  bindSwapTarget(cell);
  return cell;
}

/** 채널 라이브 페이지를 담는 iframe을 생성합니다. */
function createFrame(channel, cell) {
  const frame = document.createElement('iframe');
  frame.className = 'chzzk-grid-frame';
  frame.name = CELL_FRAME_NAME;
  frame.src = `${CHZZK_ORIGIN}/live/${channel.id}`;
  // 전체 화면 허용은 allow 속성의 'fullscreen'으로 지정합니다. (allowFullscreen과 중복 지정 시 경고 발생)
  frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
  frame.addEventListener('load', () => checkFrameBlocked(frame, cell, channel));
  return frame;
}

/** iframe 삽입이 차단되었는지 확인하고, 차단 시 대체 안내를 표시합니다. */
function checkFrameBlocked(frame, cell, channel) {
  try {
    const href = frame.contentWindow.location.href;
    if (!href.startsWith(CHZZK_ORIGIN)) throw new Error('삽입 차단');
  } catch (error) {
    showFrameFallback(cell, channel);
  }
}

/** 프레임 삽입이 불가능한 채널에 '새 탭에서 열기' 대체 화면을 보여줍니다. */
function showFrameFallback(cell, channel) {
  if (cell.querySelector('.chzzk-grid-fallback')) return;
  const fallback = document.createElement('div');
  fallback.className = 'chzzk-grid-fallback';
  const message = document.createElement('p');
  message.textContent = `'${channel.name}' 방송은 화면 분할로 불러올 수 없습니다.`;
  const button = createButton('새 탭에서 열기', '이 채널을 새 탭에서 엽니다', () => openChannelTab(channel.id));
  fallback.append(message, button);
  (cell.querySelector('.chzzk-grid-video') || cell).appendChild(fallback);
}

/** 셀 상단의 채널명·소리·새 탭·제거 버튼 바를 생성합니다. */
function createCellBar(channel) {
  const bar = document.createElement('div');
  bar.className = 'chzzk-grid-cell-bar';
  const name = createCellName(channel);
  const audio = createButton('소리', '이 화면의 소리만 듣기', () => setAudioChannel(channel.id));
  audio.classList.add('chzzk-grid-audio-button');
  const focus = createButton('크게', '이 화면 크게 보기 (다시 누르면 원래대로)', () => toggleFocus(channel.id));
  focus.classList.add('chzzk-grid-focus-button');
  const chat = createButton('채팅', '이 채널의 채팅 보기', () => handleCellChatButton(channel.id));
  chat.classList.add('chzzk-grid-chat-button');
  const open = createButton('새 탭', '새 탭에서 열기', () => openChannelTab(channel.id));
  const remove = createButton('✕', '멀티뷰에서 제거', () => removeChannel(channel.id));
  bar.append(name, audio, focus, chat, open, remove);
  return bar;
}

/** 셀 바 왼쪽의 채널명 + 방송 제목 영역을 만듭니다. (끌어서 자리 바꾸기 손잡이 역할도 함) */
function createCellName(channel) {
  const name = document.createElement('span');
  name.className = 'chzzk-grid-cell-name';
  name.draggable = true;
  name.title = '끌어서 다른 화면에 놓으면 자리가 바뀝니다';
  const text = document.createElement('strong');
  text.className = 'chzzk-grid-cell-name-text';
  text.textContent = channel.name;
  const info = document.createElement('span');
  info.className = 'chzzk-grid-cell-live-info';
  name.append(text, info);
  name.addEventListener('dragstart', (event) => startSwapDrag(event, channel.id));
  name.addEventListener('dragend', endSwapDrag);
  return name;
}

/* ---------------------------------------------------------
 * 📺 방송 제목: 셀 바에 제목 · 카테고리 · 시청자 수 표시 (3분마다 갱신)
 * --------------------------------------------------------- */

/** 멀티뷰 채널들의 방송 정보를 받아 셀 바에 표시합니다. (키가 없으면 조용히 건너뜀) */
async function refreshCellLiveInfo() {
  const ids = gridState.channels.map((channel) => channel.id);
  if (!gridState.overlay || !ids.length) return;
  const response = await sendToBackground({ type: 'FETCH_LIVE_STATUS', channelIds: ids });
  if (!response?.ok || !response.statuses) return;
  Object.entries(response.statuses).forEach(([channelId, status]) => applyCellLiveInfo(channelId, status));
}

/** 채널을 추가·변경한 직후 여러 번 불리지 않도록 잠시 모았다가 한 번만 불러옵니다. */
function scheduleCellLiveInfo() {
  clearTimeout(gridState.liveInfoDelay);
  gridState.liveInfoDelay = setTimeout(refreshCellLiveInfo, CELL_LIVE_INFO_DELAY_MS);
}

/** 셀 하나의 바에 방송 정보를 적고, 전체 내용은 마우스를 올리면 보이게 합니다. */
function applyCellLiveInfo(channelId, status) {
  const name = gridState.cells.get(channelId)?.querySelector('.chzzk-grid-cell-name');
  const info = name?.querySelector('.chzzk-grid-cell-live-info');
  if (!name || !info || !status) return;
  const channel = gridState.channels.find((item) => item.id === channelId);
  if (channel?.name === PLACEHOLDER_NAME && status.name) updateChannelName(channelId, cleanText(status.name));
  info.textContent = formatCellLiveInfo(status);
  const fullText = status.status === 'OPEN' ? info.textContent : '';
  name.title = `${fullText ? `${fullText}\n` : ''}끌어서 다른 화면에 놓으면 자리가 바뀝니다`;
}

/** 방송 정보를 '제목 | 카테고리 · 시청자 N' 한 줄로 만듭니다. */
function formatCellLiveInfo(status) {
  if (status.status === 'CLOSE') return '방송 종료';
  if (status.status !== 'OPEN') return '';
  const title = String(status.title || '').replace(/s+/g, ' ').trim();
  const extra = [cleanText(status.category), status.viewers ? `시청자 ${Number(status.viewers).toLocaleString('ko-KR')}` : '']
    .filter(Boolean).join(' · ');
  return [title, extra].filter(Boolean).join(' | ');
}

/* ---------------------------------------------------------
 * 채팅창
 * - side: 치지직처럼 오른쪽에 채팅창 하나 + 상단 탭으로 채널 선택 (기본값)
 * - cell: 각 화면 오른쪽에 채팅창을 하나씩 표시
 * - off : 채팅창 숨김
 * --------------------------------------------------------- */

/** 치지직 채팅 팝업 페이지를 담는 iframe을 생성합니다. */
function createChatIframe(channelId, className) {
  const frame = document.createElement('iframe');
  frame.className = className;
  frame.name = CHAT_FRAME_NAME;
  frame.dataset.channelId = channelId;
  frame.src = `${CHZZK_ORIGIN}/live/${channelId}/chat`;
  return frame;
}

/** 채팅창 왼쪽 경계에 붙는 너비 조절 손잡이를 생성합니다. */
function createChatResizer() {
  const resizer = document.createElement('div');
  resizer.className = 'chzzk-grid-chat-resizer';
  resizer.title = '끌어서 채팅창 너비 조절';
  resizer.addEventListener('pointerdown', startChatResize);
  return resizer;
}

/** [화면별 모드] 셀 오른쪽에 붙는 채팅창을 생성합니다. */
function createCellChat(channelId) {
  const wrapper = document.createElement('div');
  wrapper.className = 'chzzk-grid-chat';
  wrapper.append(createChatResizer(), createChatIframe(channelId, 'chzzk-grid-chat-frame'));
  return wrapper;
}

/** [오른쪽 모드] 채널 선택 탭 + 채팅 영역으로 된 통합 채팅 패널을 생성합니다. */
function createSideChat() {
  const panel = document.createElement('div');
  panel.className = 'chzzk-grid-side-chat';
  const tabs = document.createElement('div');
  tabs.className = 'chzzk-grid-side-tabs';
  const frames = document.createElement('div');
  frames.className = 'chzzk-grid-side-frames';
  panel.append(createChatResizer(), tabs, frames);
  return panel;
}

/** 오른쪽 채팅 패널의 탭과 채팅 iframe을 현재 채널 목록에 맞춥니다. */
function renderSideChat() {
  const panel = gridState.sideChat;
  if (!panel) return;
  const tabs = panel.querySelector('.chzzk-grid-side-tabs');
  const frames = panel.querySelector('.chzzk-grid-side-frames');
  if (gridState.chatMode !== 'side') {
    // 다른 모드에서는 iframe을 제거해 리소스를 아낍니다.
    tabs.replaceChildren();
    frames.replaceChildren();
    return;
  }
  const ids = gridState.channels.map((channel) => channel.id);
  if (!ids.includes(gridState.sideChannelId)) gridState.sideChannelId = ids[0] || null;
  renderSideTabs(tabs);
  syncSideFrames(frames, ids);
}

/** 채널 선택 탭을 그립니다. */
function renderSideTabs(tabs) {
  tabs.replaceChildren(...gridState.channels.map((channel) => {
    const tab = createButton(channel.name, `${channel.name} 채팅 보기`, () => selectSideChat(channel.id));
    tab.classList.add('chzzk-grid-side-tab');
    tab.classList.toggle('chzzk-grid-side-tab-active', channel.id === gridState.sideChannelId);
    return tab;
  }));
}

/** 선택된 채널의 채팅만 보이게 하고, 한 번 연 채팅은 숨겨 두어 탭 전환 시 다시 로드하지 않습니다. */
function syncSideFrames(container, ids) {
  container.querySelectorAll('iframe').forEach((frame) => {
    if (!ids.includes(frame.dataset.channelId)) frame.remove();
  });
  const selected = gridState.sideChannelId;
  const exists = Array.from(container.children).some((frame) => frame.dataset.channelId === selected);
  if (selected && !exists) container.appendChild(createChatIframe(selected, 'chzzk-grid-side-frame'));
  container.querySelectorAll('iframe').forEach((frame) => {
    frame.classList.toggle('chzzk-grid-side-frame-active', frame.dataset.channelId === selected);
  });
}

/** 오른쪽 채팅 패널에서 볼 채널을 선택합니다. */
function selectSideChat(channelId) {
  gridState.sideChannelId = channelId;
  applyChatMode();
}

/** [화면별 모드] 셀의 채팅창을 현재 모드·개별 설정에 맞게 붙이거나 뗍니다. */
function applyCellChat(cell) {
  const channelId = cell.dataset.channelId;
  const wanted = gridState.chatMode === 'cell' && !cell.classList.contains('chzzk-grid-chat-closed');
  const chat = cell.querySelector('.chzzk-grid-chat');
  if (wanted && !chat) cell.appendChild(createCellChat(channelId));
  if (!wanted && chat) chat.remove();
  const selected = wanted || (gridState.chatMode === 'side' && channelId === gridState.sideChannelId);
  cell.querySelector('.chzzk-grid-chat-button')?.classList.toggle('chzzk-grid-button-active', selected);
}

/** 현재 채팅 모드를 오버레이 전체에 반영합니다. */
function applyChatMode() {
  const overlay = gridState.overlay;
  if (!overlay) return;
  CHAT_MODES.forEach((mode) => overlay.classList.toggle(`chzzk-grid-chat-mode-${mode}`, gridState.chatMode === mode));
  renderSideChat();
  gridState.cells.forEach(applyCellChat);
  const button = overlay.querySelector('.chzzk-grid-chat-mode-button');
  if (button) button.textContent = CHAT_MODE_LABELS[gridState.chatMode];
}

/** 툴바 버튼: 오른쪽 → 화면별 → 끔 순서로 채팅 모드를 전환합니다. */
function cycleChatMode() {
  const index = CHAT_MODES.indexOf(gridState.chatMode);
  gridState.chatMode = CHAT_MODES[(index + 1) % CHAT_MODES.length];
  applyChatMode();
  saveChatPreference({ [CHAT_MODE_STORAGE_KEY]: gridState.chatMode });
}

/** 셀의 '채팅' 버튼: 오른쪽 모드면 해당 채널 채팅을 선택하고, 화면별 모드면 그 셀의 채팅만 켜고 끕니다. */
function handleCellChatButton(channelId) {
  const cell = gridState.cells.get(channelId);
  if (!cell) return;
  if (gridState.chatMode === 'cell') {
    cell.classList.toggle('chzzk-grid-chat-closed');
    applyCellChat(cell);
    return;
  }
  gridState.chatMode = 'side';
  selectSideChat(channelId);
}

/** 채팅창 너비를 허용 범위 안으로 제한합니다. */
function clampChatWidth(width) {
  return Math.min(MAX_CHAT_WIDTH, Math.max(MIN_CHAT_WIDTH, Math.round(width)));
}

/** 모든 채팅창 너비를 CSS 변수로 한 번에 적용합니다. */
function applyChatWidth(width) {
  gridState.chatWidth = clampChatWidth(width);
  gridState.overlay?.style.setProperty('--chzzk-grid-chat-width', `${gridState.chatWidth}px`);
}

/** 멀티뷰 설정(채팅 너비·모드, 소리 모드 등)을 저장합니다. 확장 프로그램이 새로고침된 경우에도 오류가 나지 않게 합니다. */
function saveChatPreference(values) {
  try {
    chrome.storage.local.set(values).catch(() => {});
  } catch (error) {
    console.warn('[치즈한판] 채팅 설정을 저장할 수 없습니다:', error.message);
  }
}

/** 저장해 둔 채팅창 너비·모드와 소리 모드를 불러옵니다. (없으면 기본값) */
async function loadChatPreferences() {
  applyChatWidth(gridState.chatWidth || DEFAULT_CHAT_WIDTH);
  try {
    const data = await chrome.storage.local.get([CHAT_WIDTH_STORAGE_KEY, CHAT_MODE_STORAGE_KEY, AUDIO_MODE_STORAGE_KEY]);
    if (data[CHAT_WIDTH_STORAGE_KEY]) applyChatWidth(data[CHAT_WIDTH_STORAGE_KEY]);
    if (CHAT_MODES.includes(data[CHAT_MODE_STORAGE_KEY])) gridState.chatMode = data[CHAT_MODE_STORAGE_KEY];
    if (AUDIO_MODES.includes(data[AUDIO_MODE_STORAGE_KEY])) gridState.audioMode = data[AUDIO_MODE_STORAGE_KEY];
    applyChatMode();
    applyAudioMode();
  } catch (error) {
    console.warn('[치즈한판] 채팅 설정을 불러올 수 없습니다:', error.message);
  }
}

/** 채팅창 왼쪽 경계를 끌어 너비를 조절합니다. (모든 채팅창에 동일하게 적용 후 저장) */
function startChatResize(event) {
  event.preventDefault();
  const startX = event.clientX;
  const startWidth = gridState.chatWidth || DEFAULT_CHAT_WIDTH;
  // 드래그 중 iframe이 마우스 이벤트를 가져가지 않도록 잠시 비활성화합니다.
  gridState.overlay?.classList.add('chzzk-grid-resizing');
  const handleMove = (moveEvent) => applyChatWidth(startWidth + (startX - moveEvent.clientX));
  const handleUp = () => {
    window.removeEventListener('pointermove', handleMove);
    window.removeEventListener('pointerup', handleUp);
    gridState.overlay?.classList.remove('chzzk-grid-resizing');
    saveChatPreference({ [CHAT_WIDTH_STORAGE_KEY]: gridState.chatWidth });
  };
  window.addEventListener('pointermove', handleMove);
  window.addEventListener('pointerup', handleUp);
}

/* ---------------------------------------------------------
 * 소리(음소거) 제어
 * --------------------------------------------------------- */

/** 선택한 채널만 소리가 나도록 전환합니다. 다시 누르면 전체 음소거됩니다. */
function setAudioChannel(channelId) {
  gridState.audioChannelId = gridState.audioChannelId === channelId ? null : channelId;
  sendMuteStates();
  updateAudioButtons();
}

/** 채널의 소리 상태를 반환합니다: 'main'(원래 볼륨) / 'ducked'(작게) / 'muted'(꺼짐) */
function getAudioRole(channelId) {
  const main = gridState.audioChannelId;
  if (channelId === main) return 'main';
  return gridState.audioMode === 'mix' && main ? 'ducked' : 'muted';
}

/** 특정 셀의 iframe에 소리 상태(음소거·볼륨 줄이기)를 전달합니다. */
function postMuteState(cell, channelId) {
  const frame = cell.querySelector('.chzzk-grid-frame');
  if (!frame?.contentWindow) return;
  const role = getAudioRole(channelId);
  const message = { source: MESSAGE_SOURCE, type: 'SET_MUTED', muted: role === 'muted', ducked: role === 'ducked' };
  frame.contentWindow.postMessage(message, CHZZK_ORIGIN);
}

/** 툴바 버튼: 소리 모드를 '하나만' ↔ '섞어 듣기'로 전환합니다. */
function cycleAudioMode() {
  const index = AUDIO_MODES.indexOf(gridState.audioMode);
  gridState.audioMode = AUDIO_MODES[(index + 1) % AUDIO_MODES.length];
  applyAudioMode();
  saveChatPreference({ [AUDIO_MODE_STORAGE_KEY]: gridState.audioMode });
  showToast(gridState.audioMode === 'mix'
    ? '섞어 듣기 · 나머지 화면은 작게'
    : '한 화면 소리만');
}

/** 현재 소리 모드를 툴바 버튼·셀 소리 상태에 반영합니다. */
function applyAudioMode() {
  const button = gridState.overlay?.querySelector('.chzzk-grid-audio-mode-button');
  if (button) {
    button.textContent = AUDIO_MODE_LABELS[gridState.audioMode];
    button.classList.toggle('chzzk-grid-button-active', gridState.audioMode === 'mix');
  }
  sendMuteStates();
  updateAudioButtons();
}

/** 모든 셀에 음소거 상태를 전달합니다. */
function sendMuteStates() {
  gridState.cells.forEach((cell, channelId) => postMuteState(cell, channelId));
}

/** 메시지를 보낸 셀 iframe이 어느 채널인지 찾습니다. */
function findChannelIdByFrame(source) {
  for (const [channelId, cell] of gridState.cells) {
    if (cell.querySelector('.chzzk-grid-frame')?.contentWindow === source) return channelId;
  }
  return null;
}

/** 셀 iframe의 신호 처리: 준비 완료 → 음소거 상태 전달, 닉네임 → 채널명 갱신 */
function handleCellFrameMessage(event) {
  if (event.origin !== CHZZK_ORIGIN) return;
  const data = event.data;
  if (!data || data.source !== MESSAGE_SOURCE) return;
  if (data.type === 'CHAT_SAMPLE') {
    handleChatSample(data);
    return;
  }
  if (data.type === 'KEYWORD_HIT') {
    handleKeywordHit(data);
    return;
  }
  if (data.type === 'VOTE_HIT') {
    handleVoteHit(data);
    return;
  }
  const channelId = findChannelIdByFrame(event.source);
  if (!channelId) return;
  if (data.type === 'CELL_READY') postMuteState(gridState.cells.get(channelId), channelId);
  if (data.type === 'CELL_INFO') updateChannelName(channelId, cleanText(data.name));
  if (data.type === 'FRAME_CAPTURED') finishFrameRequest(data.requestId, data.dataUrl);
  if (data.type === 'CELL_KEY') handleCellKey(data);
}

/** 채널명을 갱신하고 셀 이름표·채팅 탭·히스토리에 반영합니다. */
function updateChannelName(channelId, name) {
  const channel = gridState.channels.find((item) => item.id === channelId);
  if (!channel || !name || channel.name === name) return;
  channel.name = name;
  const label = gridState.cells.get(channelId)?.querySelector('.chzzk-grid-cell-name-text');
  if (label) label.textContent = name;
  renderSideChat();
  scheduleHistorySave();
}

/** 소리 버튼 글자를 현재 상태에 맞게 갱신합니다. */
function updateAudioButtons() {
  gridState.cells.forEach((cell, channelId) => {
    const button = cell.querySelector('.chzzk-grid-audio-button');
    if (!button) return;
    const role = getAudioRole(channelId);
    button.textContent = { main: '듣는 중', ducked: '작게', muted: '소리' }[role];
    button.title = role === 'main' ? '다시 누르면 모든 화면 음소거' : '이 화면을 메인 소리로 듣기';
    button.classList.toggle('chzzk-grid-button-active', role === 'main');
  });
}

/* ---------------------------------------------------------
 * 채팅 폭발 감지 (최상위 페이지)
 * - 채널마다 평소 채팅 속도(기준선)를 학습하고, 갑자기 빨라지면 해당 셀을 강조합니다.
 * --------------------------------------------------------- */

const hypeState = {
  trackers: new Map(), timers: new Map(), lastAt: new Map(), mode: 'on', thermoVisible: true,
  series: new Map(), cellSampleAt: new Map(),
};

/** 프레임이 보낸 채팅 수 보고를 받아 기준선과 비교합니다. */
function handleChatSample(data) {
  const channelId = typeof data.channelId === 'string' ? data.channelId.toLowerCase() : '';
  if (!gridState.cells.has(channelId)) return;
  const count = Math.max(0, Number(data.count) || 0);
  const reactions = Math.max(0, Number(data.reactions) || 0);
  const kind = data.kind === 'cell' ? 'cell' : 'chat';
  const key = `${channelId}:${kind}`;
  const tracker = hypeState.trackers.get(key) || { samples: 0, baseCount: 0, baseReactions: 0, recent: [] };
  hypeState.trackers.set(key, tracker);
  tracker.recent = [...tracker.recent, { count, reactions }].slice(-HYPE_WINDOW_SAMPLES);
  const reason = detectHype(tracker);
  if (reason) triggerHype(channelId, reason);
  updateBaseline(tracker, count, reactions);
  recordThermoSample(channelId, kind, count);
}

/** 최근 채팅 수가 기준선보다 크게 늘었는지 판단합니다. (없으면 빈 문자열) */
function detectHype(tracker) {
  if (tracker.samples < HYPE_WARMUP_SAMPLES) return '';
  const size = tracker.recent.length;
  const count = tracker.recent.reduce((sum, item) => sum + item.count, 0);
  const reactions = tracker.recent.reduce((sum, item) => sum + item.reactions, 0);
  const reactionSpike = reactions >= HYPE_MIN_REACTIONS && reactions >= tracker.baseReactions * size * HYPE_SPIKE_RATIO;
  if (reactionSpike) return 'reaction';
  const countSpike = count >= HYPE_MIN_MESSAGES && count >= tracker.baseCount * size * HYPE_SPIKE_RATIO;
  return countSpike ? 'count' : '';
}

/** 평소 채팅 속도(지수 이동 평균)를 갱신합니다. */
function updateBaseline(tracker, count, reactions) {
  const alpha = tracker.samples ? HYPE_BASELINE_ALPHA : 1;
  tracker.baseCount += (count - tracker.baseCount) * alpha;
  tracker.baseReactions += (reactions - tracker.baseReactions) * alpha;
  tracker.samples += 1;
}

/** 채팅 폭발 셀을 강조하고, 자동 전환이 켜져 있으면 소리를 그 화면으로 옮깁니다. */
function triggerHype(channelId, reason, force = false) {
  const cell = gridState.cells.get(channelId);
  if (!cell) return;
  // 폭발 효과를 꺼 두면 자동 감지는 무시합니다. (Alt+Shift 시연 단축키는 그대로 동작)
  if (!force && hypeState.mode === 'off') return;
  const now = Date.now();
  if (!force && now - (hypeState.lastAt.get(channelId) || 0) < HYPE_COOLDOWN_MS) return;
  hypeState.lastAt.set(channelId, now);
  const badge = cell.querySelector('.chzzk-grid-hype-badge');
  if (badge) badge.textContent = reason === 'reaction' ? '반응 폭발' : '채팅 폭발';
  cell.classList.add('chzzk-grid-cell-hype');
  clearTimeout(hypeState.timers.get(channelId));
  hypeState.timers.set(channelId, setTimeout(() => cell.classList.remove('chzzk-grid-cell-hype'), HYPE_DURATION_MS));
  saveHighlight(channelId, reason);
  if (hypeState.mode === 'auto' && gridState.audioChannelId !== channelId) {
    setAudioChannel(channelId);
    const name = gridState.channels.find((channel) => channel.id === channelId)?.name || '채널';
    showToast(`${name} 채팅 터짐 · 소리 옮김`);
  }
}

/** 툴바 버튼: 폭발 효과를 켬 → 켬 + 자동 소리 → 끔 순서로 바꿉니다. */
function cycleHypeMode() {
  const next = HYPE_MODES[(HYPE_MODES.indexOf(hypeState.mode) + 1) % HYPE_MODES.length];
  hypeState.mode = next;
  if (next === 'off') clearHypeEffects();
  updateHypeButton();
  saveChatPreference({ [HYPE_MODE_STORAGE_KEY]: next });
  showToast(HYPE_MODE_TOASTS[next]);
}

/** 지금 빛나고 있는 폭발 효과를 바로 지웁니다. (감지 기록·온도계는 유지) */
function clearHypeEffects() {
  hypeState.timers.forEach((timer) => clearTimeout(timer));
  hypeState.timers.clear();
  gridState.cells.forEach((cell) => cell.classList.remove('chzzk-grid-cell-hype'));
}

/** 폭발 효과 버튼의 글자·강조 상태를 갱신합니다. */
function updateHypeButton() {
  const button = gridState.overlay?.querySelector('.chzzk-grid-hype-button');
  if (!button) return;
  button.textContent = HYPE_MODE_LABELS[hypeState.mode];
  button.classList.toggle('chzzk-grid-button-active', hypeState.mode !== 'off');
}

/** 저장된 폭발 효과 설정을 불러옵니다. (예전 '자동 소리' 설정이 켜져 있었다면 켬 + 자동 소리) */
async function loadHypePreference() {
  try {
    const keys = [HYPE_MODE_STORAGE_KEY, HYPE_AUTO_AUDIO_STORAGE_KEY, THERMO_VISIBLE_STORAGE_KEY];
    const data = await chrome.storage.local.get(keys);
    const saved = data[HYPE_MODE_STORAGE_KEY];
    if (HYPE_MODES.includes(saved)) hypeState.mode = saved;
    else hypeState.mode = data[HYPE_AUTO_AUDIO_STORAGE_KEY] === true ? 'auto' : 'on';
    hypeState.thermoVisible = data[THERMO_VISIBLE_STORAGE_KEY] !== false;
  } catch (error) {
    console.warn('[치즈한판] 폭발 효과 설정을 불러올 수 없습니다:', error.message);
  }
  updateHypeButton();
  applyThermoVisibility();
}

/** 더보기 메뉴: 📈 채팅 온도계를 숨기거나 다시 보이게 합니다. */
function toggleThermometer() {
  hypeState.thermoVisible = !hypeState.thermoVisible;
  applyThermoVisibility();
  saveChatPreference({ [THERMO_VISIBLE_STORAGE_KEY]: hypeState.thermoVisible });
  showToast(hypeState.thermoVisible ? '온도계 켬' : '온도계 끔');
}

/** 온도계 표시 여부를 화면(CSS 클래스)과 메뉴 글자에 반영합니다. */
function applyThermoVisibility() {
  const overlay = gridState.overlay;
  if (!overlay) return;
  overlay.classList.toggle('chzzk-grid-thermo-hidden', !hypeState.thermoVisible);
  const menuItem = overlay.querySelector('.chzzk-grid-thermo-toggle');
  if (menuItem) menuItem.textContent = hypeState.thermoVisible ? '온도계 숨기기' : '온도계 보이기';
}

/** [시연용] Alt+Shift+숫자(1~6)로 해당 순서의 화면에 채팅 폭발 효과를 바로 보여줍니다. */
function handleHypeDemoKey(event) {
  if (!event.altKey || !event.shiftKey || !gridState.overlay) return false;
  const index = Number(event.code.replace('Digit', '')) - 1;
  const channel = gridState.channels[index];
  if (!channel) return false;
  event.preventDefault();
  triggerHype(channel.id, 'reaction', true);
  return true;
}

/** 채널이 빠지거나 멀티뷰를 닫을 때 감지 기록을 정리합니다. (channelId 없으면 전체) */
function clearHypeState(channelId) {
  const matches = (key) => !channelId || key === channelId || key.startsWith(`${channelId}:`);
  hypeState.timers.forEach((timer, key) => {
    if (matches(key)) clearTimeout(timer);
  });
  [hypeState.trackers, hypeState.timers, hypeState.lastAt, hypeState.series, hypeState.cellSampleAt].forEach((map) => {
    Array.from(map.keys()).filter(matches).forEach((key) => map.delete(key));
  });
}

/* ---------------------------------------------------------
 * 📈 채팅 온도계: 셀마다 최근 1분 채팅 속도를 작은 그래프로 표시
 * --------------------------------------------------------- */

/** 채팅 수를 그래프 기록에 추가합니다. 셀 iframe 보고가 있으면 그것을 우선 사용(중복 방지) */
function recordThermoSample(channelId, kind, count) {
  const now = Date.now();
  if (kind === 'cell') hypeState.cellSampleAt.set(channelId, now);
  else if (now - (hypeState.cellSampleAt.get(channelId) || 0) < CELL_SAMPLE_PRIORITY_MS) return;
  const series = [...(hypeState.series.get(channelId) || []), count].slice(-THERMO_SAMPLES);
  hypeState.series.set(channelId, series);
  drawThermometer(channelId, series);
}

/** 셀 오른쪽 아래의 온도계(분당 채팅 수 + 꺾은선 그래프)를 다시 그립니다. */
function drawThermometer(channelId, series) {
  const thermo = gridState.cells.get(channelId)?.querySelector('.chzzk-grid-thermo');
  const canvas = thermo?.querySelector('canvas');
  if (!thermo || !canvas) return;
  const recent = series.slice(-3);
  const perMinute = Math.round((recent.reduce((sum, value) => sum + value, 0) / recent.length) * (60000 / CHAT_SAMPLE_INTERVAL_MS));
  const average = series.reduce((sum, value) => sum + value, 0) / series.length;
  const hot = thermo.closest('.chzzk-grid-cell-hype') ? 'fire' : (series.at(-1) > Math.max(2, average * THERMO_HOT_RATIO) ? 'warm' : 'calm');
  thermo.dataset.level = hot;
  thermo.querySelector('.chzzk-grid-thermo-label').textContent = `채팅 ${perMinute.toLocaleString('ko-KR')}/분`;
  drawThermoLine(canvas, series, { fire: '#ff5c5c', warm: '#ffc857', calm: '#00ffa3' }[hot]);
}

/** 캔버스에 채팅 속도 꺾은선과 아래 채움 영역을 그립니다. */
function drawThermoLine(canvas, series, color) {
  const context = canvas.getContext('2d');
  const { width, height } = canvas;
  const max = Math.max(4, ...series);
  const step = width / (THERMO_SAMPLES - 1);
  const offset = (THERMO_SAMPLES - series.length) * step;
  const points = series.map((value, index) => [offset + index * step, height - 2 - (value / max) * (height - 6)]);
  context.clearRect(0, 0, width, height);
  context.beginPath();
  points.forEach(([x, y], index) => (index ? context.lineTo(x, y) : context.moveTo(x, y)));
  context.strokeStyle = color;
  context.lineWidth = 2.5;
  context.lineJoin = 'round';
  context.stroke();
  context.lineTo(points.at(-1)[0], height);
  context.lineTo(points[0][0], height);
  context.closePath();
  context.globalAlpha = 0.22;
  context.fillStyle = color;
  context.fill();
  context.globalAlpha = 1;
}

/** 셀에 붙일 온도계 요소를 만듭니다. (첫 채팅 보고가 오면 나타남) */
function createThermometer() {
  const thermo = document.createElement('div');
  thermo.className = 'chzzk-grid-thermo';
  const label = document.createElement('span');
  label.className = 'chzzk-grid-thermo-label';
  const canvas = document.createElement('canvas');
  canvas.width = THERMO_WIDTH * 2;
  canvas.height = THERMO_HEIGHT * 2;
  thermo.append(label, canvas);
  return thermo;
}

/* ---------------------------------------------------------
 * 🎬 하이라이트 앨범: 채팅이 폭발한 순간을 자동으로 찍어 보관
 * --------------------------------------------------------- */

/** 폭발한 셀의 장면을 찍어 백그라운드에 하이라이트로 저장합니다. */
async function saveHighlight(channelId, reason) {
  const cell = gridState.cells.get(channelId);
  const channel = gridState.channels.find((item) => item.id === channelId);
  if (!cell || !channel) return;
  const dataUrl = await requestFrame(cell, HIGHLIGHT_CAPTURE_WIDTH);
  if (!dataUrl) return;
  const highlight = { channelId, channelName: channel.name, reason, dataUrl, at: Date.now() };
  const response = await sendToBackground({ type: 'SAVE_HIGHLIGHT', highlight });
  announceAchievements(response);
  const badge = cell.querySelector('.chzzk-grid-hype-badge');
  if (response?.ok && badge && cell.classList.contains('chzzk-grid-cell-hype')) badge.textContent += ' · 저장됨';
}

/* ---------------------------------------------------------
 * 🎯 포커스 모드: 한 화면은 크게, 나머지는 옆(또는 아래)에 작게
 * --------------------------------------------------------- */

/** 셀의 '크게' 버튼: 그 화면을 크게 보거나 원래 분할로 돌아갑니다. 크게 본 화면으로 소리도 옮깁니다. */
function toggleFocus(channelId) {
  if (gridState.channels.length < 2) return;
  gridState.focusId = gridState.focusId === channelId ? null : channelId;
  if (gridState.focusId && gridState.audioChannelId !== channelId) setAudioChannel(channelId);
  applyFocus();
}

/** 포커스 상태를 그리드 배치(CSS)와 '크게' 버튼 강조에 반영합니다. */
function applyFocus() {
  const body = gridState.body;
  if (!body) return;
  if (!gridState.cells.has(gridState.focusId) || gridState.channels.length < 2) gridState.focusId = null;
  if (gridState.focusId) {
    body.dataset.focus = 'on';
    body.style.setProperty('--chzzk-grid-side-count', String(gridState.channels.length - 1));
    // 5~6분할 포커스: 작은 화면을 두 줄(넓을 때) / 세 칸(세로로 길 때)으로 배치
    body.style.setProperty('--chzzk-grid-side-rows', String(Math.ceil((gridState.channels.length - 1) / 2)));
  } else {
    delete body.dataset.focus;
  }
  gridState.cells.forEach((cell, id) => {
    const focused = id === gridState.focusId;
    cell.classList.toggle('chzzk-grid-cell-focused', focused);
    cell.querySelector('.chzzk-grid-focus-button')?.classList.toggle('chzzk-grid-button-active', focused);
  });
  applyTrackSizes();
}

/* ---------------------------------------------------------
 * 📐 칸 크기 조절 (칸 사이 경계를 끌어 열·행 크기 바꾸기, 더블클릭하면 원래대로)
 * --------------------------------------------------------- */

/** 손잡이 층을 만들고, 멀티뷰 크기가 바뀌면 손잡이 위치를 다시 맞추며, 저장된 크기를 불러옵니다. */
function setupTrackResize() {
  const body = gridState.body;
  if (!body) return;
  const layer = document.createElement('div');
  layer.className = 'chzzk-grid-resize-layer';
  body.appendChild(layer);
  gridState.resizeLayer = layer;
  gridState.resizeObserver = new ResizeObserver(() => positionResizeHandles());
  gridState.resizeObserver.observe(body);
  loadTrackSizes();
}

/** 저장된 칸 크기를 불러와 검증 후 적용합니다. */
async function loadTrackSizes() {
  try {
    const data = await chrome.storage.local.get(TRACK_SIZES_STORAGE_KEY);
    const saved = data[TRACK_SIZES_STORAGE_KEY];
    const isWeights = (list) => Array.isArray(list) && list.every((value) => Number.isFinite(value) && value > 0 && value <= MAX_TRACK_WEIGHT);
    Object.entries(saved && typeof saved === 'object' ? saved : {}).forEach(([key, sizes]) => {
      if (!/^[1-6]-(wide|tall)$/.test(key)) return;
      const entry = {};
      if (isWeights(sizes?.columns)) entry.columns = sizes.columns;
      if (isWeights(sizes?.rows)) entry.rows = sizes.rows;
      gridState.trackSizes[key] = entry;
    });
  } catch (error) {
    console.warn('[치즈한판] 칸 크기 설정을 불러올 수 없습니다:', error.message);
  }
  applyTrackSizes();
}

/** 칸 크기를 저장합니다. */
function saveTrackSizes() {
  chrome.storage.local.set({ [TRACK_SIZES_STORAGE_KEY]: gridState.trackSizes }).catch(() => {});
}

/** 지금 배치를 구분하는 키 (예: '4-wide', '3-tall') */
function getLayoutKey() {
  return `${gridState.channels.length}-${gridState.body?.dataset.shape === 'tall' ? 'tall' : 'wide'}`;
}

/** 비율 배열을 grid-template 값으로 바꿉니다. (칸 안 내용 때문에 늘어나지 않도록 minmax(0, …)) */
function toTrackTemplate(weights) {
  return weights.map((weight) => `minmax(0, ${weight.toFixed(3)}fr)`).join(' ');
}

/** 지금 그려진 열 또는 행의 실제 크기(px) 목록을 읽습니다. */
function readTrackPixels(axis) {
  const value = getComputedStyle(gridState.body)[axis === 'columns' ? 'gridTemplateColumns' : 'gridTemplateRows'];
  return value.split(/\s+/).map((size) => parseFloat(size)).filter((size) => Number.isFinite(size));
}

/** 저장된 크기를 지금 배치에 적용하고 손잡이를 다시 만듭니다. (포커스 모드에서는 끔) */
function applyTrackSizes() {
  const body = gridState.body;
  if (!body || !gridState.resizeLayer) return;
  body.style.gridTemplateColumns = '';
  body.style.gridTemplateRows = '';
  if (gridState.focusId || gridState.channels.length < 2) {
    gridState.resizeLayer.replaceChildren();
    return;
  }
  const counts = { columns: readTrackPixels('columns').length, rows: readTrackPixels('rows').length };
  const sizes = gridState.trackSizes[getLayoutKey()] || {};
  if (sizes.columns?.length === counts.columns) body.style.gridTemplateColumns = toTrackTemplate(sizes.columns);
  if (sizes.rows?.length === counts.rows) body.style.gridTemplateRows = toTrackTemplate(sizes.rows);
  const handles = [];
  ['columns', 'rows'].forEach((axis) => {
    for (let index = 0; index < counts[axis] - 1; index += 1) handles.push(createResizeHandle(axis, index));
  });
  gridState.resizeLayer.replaceChildren(...handles);
  positionResizeHandles();
}

/** 칸 경계 손잡이 하나를 만듭니다. */
function createResizeHandle(axis, index) {
  const handle = document.createElement('div');
  handle.className = `chzzk-grid-track-handle chzzk-grid-track-handle-${axis}`;
  handle.dataset.axis = axis;
  handle.dataset.index = String(index);
  handle.title = '끌어서 칸 크기 조절 · 더블클릭하면 원래대로';
  handle.addEventListener('pointerdown', (event) => startTrackResize(event, axis, index));
  handle.addEventListener('dblclick', () => resetTrackSizes(axis));
  return handle;
}

/** 손잡이를 실제 칸 경계 위치로 옮깁니다. */
function positionResizeHandles() {
  const layer = gridState.resizeLayer;
  if (!layer?.childElementCount || !gridState.body) return;
  const gap = parseFloat(getComputedStyle(gridState.body).columnGap) || 0;
  const pixels = { columns: readTrackPixels('columns'), rows: readTrackPixels('rows') };
  layer.querySelectorAll('.chzzk-grid-track-handle').forEach((handle) => {
    const sizes = pixels[handle.dataset.axis];
    const index = Number(handle.dataset.index);
    const offset = sizes.slice(0, index + 1).reduce((sum, size) => sum + size, 0) + gap * index + gap / 2;
    handle.style[handle.dataset.axis === 'columns' ? 'left' : 'top'] = `${offset}px`;
  });
}

/** 손잡이를 끌어 이웃한 두 열(또는 행)의 크기를 바꿉니다. */
function startTrackResize(event, axis, index) {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const sizes = readTrackPixels(axis);
  if (sizes.length < index + 2) return;
  const start = axis === 'columns' ? event.clientX : event.clientY;
  const pair = sizes[index] + sizes[index + 1];
  const minSize = pair * MIN_TRACK_RATIO;
  const overlay = gridState.overlay;
  overlay?.classList.add('chzzk-grid-resizing', `chzzk-grid-resizing-${axis}`);
  const handleMove = (moveEvent) => {
    const delta = (axis === 'columns' ? moveEvent.clientX : moveEvent.clientY) - start;
    const first = Math.min(pair - minSize, Math.max(minSize, sizes[index] + delta));
    const next = [...sizes];
    next[index] = first;
    next[index + 1] = pair - first;
    setTrackWeights(axis, next);
  };
  const handleUp = () => {
    window.removeEventListener('pointermove', handleMove);
    window.removeEventListener('pointerup', handleUp);
    overlay?.classList.remove('chzzk-grid-resizing', `chzzk-grid-resizing-${axis}`);
    saveTrackSizes();
  };
  window.addEventListener('pointermove', handleMove);
  window.addEventListener('pointerup', handleUp);
}

/** 크기(px) 목록을 비율(같은 크기 = 1)로 바꿔 적용하고 기억합니다. */
function setTrackWeights(axis, pixels) {
  const total = pixels.reduce((sum, size) => sum + size, 0);
  if (!total) return;
  const weights = pixels.map((size) => (size / total) * pixels.length);
  const key = getLayoutKey();
  gridState.trackSizes[key] = { ...gridState.trackSizes[key], [axis]: weights };
  gridState.body.style[axis === 'columns' ? 'gridTemplateColumns' : 'gridTemplateRows'] = toTrackTemplate(weights);
  positionResizeHandles();
}

/** 더블클릭: 이 방향(열 또는 행)의 칸 크기를 똑같이 되돌립니다. */
function resetTrackSizes(axis) {
  const key = getLayoutKey();
  const entry = { ...gridState.trackSizes[key] };
  delete entry[axis];
  gridState.trackSizes[key] = entry;
  applyTrackSizes();
  saveTrackSizes();
}

/* ---------------------------------------------------------
 * 🗣️ 키워드 알림 (최상위 페이지): 셀이 찾은 키워드를 화면 안내 + (설정 시) 윈도우 알림으로
 * --------------------------------------------------------- */

const keywordState = { lastAt: new Map(), timers: new Map() };

/** 셀/채팅 iframe이 찾은 키워드를 알립니다. 같은 채널·키워드는 15초에 한 번만 */
function handleKeywordHit(data) {
  const channelId = typeof data.channelId === 'string' ? data.channelId.toLowerCase() : '';
  const cell = gridState.cells.get(channelId);
  const keyword = cleanText(data.keyword);
  if (!cell || !keyword) return;
  const key = `${channelId}:${keyword}`;
  const now = Date.now();
  if (now - (keywordState.lastAt.get(key) || 0) < KEYWORD_COOLDOWN_MS) return;
  keywordState.lastAt.set(key, now);
  const name = gridState.channels.find((channel) => channel.id === channelId)?.name || '채널';
  const text = typeof data.text === 'string' ? data.text.slice(0, 80) : '';
  showToast(`${name} 채팅에 '${keyword}' · ${text}`);
  cell.classList.add('chzzk-grid-cell-keyword');
  clearTimeout(keywordState.timers.get(channelId));
  keywordState.timers.set(channelId, setTimeout(() => cell.classList.remove('chzzk-grid-cell-keyword'), KEYWORD_HIGHLIGHT_MS));
  sendToBackground({ type: 'KEYWORD_NOTIFY', channelName: name, keyword, text });
}

/** [방송 하나 볼 때] 키워드를 화면 안내 + (설정 시) 윈도우 알림으로 알립니다. 같은 방송 · 키워드는 15초에 한 번만 */
function handlePageKeywordHit(keyword, text) {
  if (gridState.overlay) return;
  const key = `page:${chatWatchState.channelId}:${keyword}`;
  const now = Date.now();
  if (now - (keywordState.lastAt.get(key) || 0) < KEYWORD_COOLDOWN_MS) return;
  keywordState.lastAt.set(key, now);
  const name = getChannelNameFromTitle() || '이 방송';
  showToast(`${name} 채팅에 '${keyword}' · ${text}`);
  sendToBackground({ type: 'KEYWORD_NOTIFY', channelName: name, keyword, text });
}

/** 키워드 알림 기록을 정리합니다. (멀티뷰를 닫을 때) */
function clearKeywordState() {
  keywordState.timers.forEach((timer) => clearTimeout(timer));
  keywordState.timers.clear();
  keywordState.lastAt.clear();
}

/* ---------------------------------------------------------
 * 📊 시청 리포트: 멀티뷰를 보는 동안 1분마다 시청 기록을 보냅니다 (기록 여부는 백그라운드가 설정으로 판단)
 * --------------------------------------------------------- */

/** 지금 보고 있는 조합으로 1분 시청을 기록합니다. */
function sendWatchTick() {
  if (!gridState.channels.length) return;
  sendToBackground({ type: 'WATCH_TICK', channels: gridState.channels }).then(announceAchievements);
}

const ACHIEVEMENT_TOAST_MS = 5000;

/** 🏆 백그라운드가 알려 준 새 업적을 화면 아래에 하나씩 띄웁니다. */
function announceAchievements(response) {
  const unlocked = Array.isArray(response?.unlocked) ? response.unlocked.slice(0, 3) : [];
  unlocked.forEach((achievement, index) => {
    setTimeout(() => showAchievementToast(achievement), index * (ACHIEVEMENT_TOAST_MS + 300));
  });
}

function showAchievementToast(achievement) {
  if (!document.body || !achievement?.name) return;
  const toast = document.createElement('div');
  toast.className = 'chzzk-grid-achievement-toast';
  toast.setAttribute('role', 'status');
  const label = document.createElement('span');
  label.className = 'chzzk-grid-achievement-label';
  label.textContent = '업적 달성';
  const name = document.createElement('strong');
  name.textContent = String(achievement.name).slice(0, 30);
  const desc = document.createElement('span');
  desc.className = 'chzzk-grid-achievement-desc';
  desc.textContent = String(achievement.desc || '').slice(0, 60);
  toast.append(label, name, desc);
  document.body.append(toast);
  setTimeout(() => toast.remove(), ACHIEVEMENT_TOAST_MS);
}

/* ---------------------------------------------------------
 * 🔀 화면 자리 바꾸기: 셀 이름표를 끌어 다른 셀에 놓으면 두 화면의 위치가 바뀜
 * --------------------------------------------------------- */

/** 이름표를 끌기 시작: 끄는 동안 iframe이 마우스를 가져가지 않도록 막습니다. */
function startSwapDrag(event, channelId) {
  if (!event.dataTransfer) return;
  event.stopPropagation();
  event.dataTransfer.setData(SWAP_DATA_TYPE, channelId);
  event.dataTransfer.effectAllowed = 'move';
  gridState.swapSourceId = channelId;
  gridState.overlay?.classList.add('chzzk-grid-swapping');
}

/** 끌기가 끝나면 표시를 정리합니다. */
function endSwapDrag() {
  gridState.swapSourceId = null;
  gridState.overlay?.classList.remove('chzzk-grid-swapping');
  gridState.cells.forEach((cell) => cell.classList.remove('chzzk-grid-cell-swap-target'));
}

/** 셀을 '자리 바꾸기' 놓을 곳으로 만듭니다. */
function bindSwapTarget(cell) {
  cell.addEventListener('dragover', (event) => {
    if (!gridState.swapSourceId) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    cell.classList.toggle('chzzk-grid-cell-swap-target', cell.dataset.channelId !== gridState.swapSourceId);
  });
  cell.addEventListener('dragleave', () => cell.classList.remove('chzzk-grid-cell-swap-target'));
  cell.addEventListener('drop', (event) => {
    if (!gridState.swapSourceId) return;
    event.preventDefault();
    event.stopPropagation();
    const sourceId = gridState.swapSourceId;
    endSwapDrag();
    swapChannels(sourceId, cell.dataset.channelId);
  });
}

/** 두 채널의 순서를 바꿉니다. 포커스(큰 화면) 자리에 들어간 채널이 새 포커스가 됩니다. */
function swapChannels(sourceId, targetId) {
  const list = gridState.channels;
  const from = list.findIndex((channel) => channel.id === sourceId);
  const to = list.findIndex((channel) => channel.id === targetId);
  if (from < 0 || to < 0 || from === to) return;
  [list[from], list[to]] = [list[to], list[from]];
  if (gridState.focusId === targetId) gridState.focusId = sourceId;
  else if (gridState.focusId === sourceId) gridState.focusId = targetId;
  if (gridState.focusId && gridState.audioChannelId !== gridState.focusId) setAudioChannel(gridState.focusId);
  renderGrid();
  scheduleHistorySave();
}

/* ---------------------------------------------------------
 * ⌨️ 단축키 (최상위 페이지 + 셀 iframe에서 전달된 키)
 * - 한글 입력 상태에서도 동작하도록 event.key 대신 자판 위치(event.code)로 판단합니다.
 * --------------------------------------------------------- */

const SHORTCUT_ACTIONS = {
  KeyF: () => toggleFocus(gridState.focusId || gridState.audioChannelId || gridState.channels[0]?.id),
  KeyM: () => cycleAudioMode(),
  KeyC: () => cycleChatMode(),
  KeyS: () => captureMultiview(),
  Slash: () => toggleShortcutHelp(),
};

/** 자판 위치(code)에 해당하는 멀티뷰 단축키를 실행합니다. 실행했으면 true */
function runShortcut(code) {
  if (!gridState.overlay) return false;
  const digit = Number(code.replace(/^(Digit|Numpad)/, ''));
  if (/^(Digit|Numpad)[1-6]$/.test(code)) {
    selectChannelByIndex(digit - 1);
    return true;
  }
  const action = SHORTCUT_ACTIONS[code];
  if (!action) return false;
  action();
  return true;
}

/** 숫자키: 그 순서의 화면을 메인 소리로 (포커스 중이면 큰 화면도 이동) */
function selectChannelByIndex(index) {
  const channel = gridState.channels[index];
  if (!channel) return;
  if (gridState.audioChannelId !== channel.id) setAudioChannel(channel.id);
  if (gridState.focusId && gridState.focusId !== channel.id) {
    gridState.focusId = channel.id;
    applyFocus();
  }
  showToast(`${index + 1}번 화면 · ${channel.name}`);
}

/** Esc: 도움말 → 크게 보기 → 포커스 순서로 하나씩 닫습니다. */
function handleEscapeKey() {
  const help = gridState.overlay?.querySelector('.chzzk-grid-shortcut-help');
  if (help) help.remove();
  else if (gridState.expanded) toggleExpanded();
  else if (gridState.focusId) toggleFocus(gridState.focusId);
}

/** 단축키 도움말 창을 열거나 닫습니다. */
function toggleShortcutHelp() {
  const overlay = gridState.overlay;
  if (!overlay) return;
  const existing = overlay.querySelector('.chzzk-grid-shortcut-help');
  if (existing) {
    existing.remove();
    return;
  }
  const help = document.createElement('div');
  help.className = 'chzzk-grid-shortcut-help';
  const title = document.createElement('strong');
  title.textContent = '치즈한판 단축키';
  const list = document.createElement('dl');
  SHORTCUT_HELP.forEach(([key, description]) => {
    const term = document.createElement('dt');
    term.textContent = key;
    const detail = document.createElement('dd');
    detail.textContent = description;
    list.append(term, detail);
  });
  const note = document.createElement('p');
  note.textContent = '셀 화면을 클릭한 뒤에도 동작해요. 채팅을 입력하는 중에는 동작하지 않아요.';
  help.append(title, createButton('✕', '닫기', () => help.remove()), list, note);
  overlay.appendChild(help);
}

/* ---------------------------------------------------------
 * 🔗 조합 공유 링크: #chzzk-grid=ID1,ID2&n=이름1,이름2
 * - 치즈한판이 없는 사람이 열면 첫 채널 방송이 그냥 열립니다.
 * --------------------------------------------------------- */

/** 현재 조합을 여는 공유 링크를 만듭니다. */
function buildShareLink(channels) {
  const ids = channels.map((channel) => channel.id).join(',');
  const names = channels.map((channel) => encodeURIComponent(channel.name || '')).join(',');
  return `${CHZZK_ORIGIN}/live/${channels[0].id}#chzzk-grid=${ids}&n=${names}`;
}

/** 공유 링크를 클립보드에 복사합니다. */
async function copyShareLink() {
  if (!gridState.channels.length) return;
  const copied = await copyText(buildShareLink(gridState.channels));
  showToast(copied
    ? '공유 링크 복사됨 (받는 쪽도 치즈한판이 있어야 열려요)'
    : '복사가 안 됐어요');
}

/** 클립보드 복사 (권한 문제로 실패하면 예전 방식으로 한 번 더 시도) */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0;';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  }
}

/** 주소의 #chzzk-grid=... 부분에서 채널 목록을 읽습니다. (없거나 잘못되면 빈 배열) */
function readShareChannels() {
  const match = location.hash.match(SHARE_HASH_PATTERN);
  if (!match) return [];
  const names = (match[2] || '').split(',').map((text) => {
    try {
      return decodeURIComponent(text);
    } catch (error) {
      return '';
    }
  });
  const channels = match[1].split(',').map((id, index) => ({
    id: id.toLowerCase(), name: cleanText(names[index]) || PLACEHOLDER_NAME, image: '',
  }));
  return dedupeChannels(channels).slice(0, MAX_GRID_CHANNELS);
}

/** 공유 링크로 들어왔으면 그 조합으로 멀티뷰를 엽니다. 연 경우 true */
function openFromShareLink() {
  const channels = readShareChannels();
  if (!channels.length) return false;
  // 주소창에서 공유 정보를 지워 새로고침해도 다시 열리지 않게 합니다.
  history.replaceState(history.state, '', location.pathname + location.search);
  openGrid(channels);
  showToast('공유받은 조합으로 열었어요');
  return true;
}

/* ---------------------------------------------------------
 * 툴바 ⋯ 더보기 메뉴 (공유 링크, 단축키, 모두 새 탭)
 * --------------------------------------------------------- */

/** 더보기 버튼과 메뉴를 만듭니다. */
function createMoreMenu() {
  const wrapper = document.createElement('div');
  wrapper.className = 'chzzk-grid-more';
  const menu = document.createElement('div');
  menu.className = 'chzzk-grid-more-menu';
  menu.hidden = true;
  const item = (text, onClick) => {
    const button = createButton(text, text, () => {
      menu.hidden = true;
      onClick();
    });
    button.classList.add('chzzk-grid-menu-item');
    return button;
  };
  const thermo = item('온도계 숨기기', toggleThermometer);
  thermo.classList.add('chzzk-grid-thermo-toggle');
  menu.append(
    item('공유 링크 복사', copyShareLink),
    thermo,
    item('단축키 보기 (?)', toggleShortcutHelp),
    item('모두 새 탭에서 열기', openAllInTabs),
  );
  wrapper.append(createButton('⋯', '더보기: 공유 링크 · 온도계 · 단축키 · 모두 새 탭', () => (menu.hidden = !menu.hidden)), menu);
  return wrapper;
}

/** 메뉴 바깥을 누르면 더보기 메뉴를 닫습니다. */
function handleOutsideMenuClick(event) {
  const menu = gridState.overlay?.querySelector('.chzzk-grid-more-menu');
  if (!menu || menu.hidden || menu.parentElement.contains(event.target)) return;
  menu.hidden = true;
}

/* ---------------------------------------------------------
 * 📸 멀티뷰 인증샷
 * - 각 셀 iframe이 자기 영상을 찍어 보내면, 화면 배치 그대로 한 장에 합쳐 저장합니다.
 * --------------------------------------------------------- */

const captureState = { busy: false, pending: new Map() };

/** 툴바 '인증샷' 버튼: 모든 화면을 찍어 한 장으로 합친 뒤 다운로드하고 히스토리 썸네일로 저장합니다. */
async function captureMultiview() {
  if (captureState.busy || !gridState.body) return;
  captureState.busy = true;
  try {
    const shots = await requestAllShots();
    const canvas = composeCapture(shots);
    flashOverlay();
    downloadCanvas(canvas);
    await saveCaptureThumbnail(canvas);
    const missing = shots.some((shot) => !shot.image);
    showToast(missing ? '인증샷 저장 (일부 화면은 안 찍혔어요)' : '인증샷 저장했어요');
  } catch (error) {
    console.warn('[치즈한판] 인증샷을 만들 수 없습니다:', error.message);
    showToast('인증샷을 못 찍었어요');
  } finally {
    captureState.busy = false;
  }
}

/** 모든 셀에 장면 캡처를 요청하고, 화면상 위치와 함께 모읍니다. */
function requestAllShots() {
  const jobs = gridState.channels.map(async (channel) => {
    const cell = gridState.cells.get(channel.id);
    const rect = cell?.querySelector('.chzzk-grid-video')?.getBoundingClientRect();
    if (!rect) return null;
    const image = await loadImage(await requestFrame(cell));
    return { channel, image, x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  });
  return Promise.all(jobs).then((shots) => shots.filter(Boolean));
}

/** 셀 iframe 하나에 캡처를 요청합니다. 응답이 없으면 시간 초과 후 null */
function requestFrame(cell, maxWidth = CAPTURE_MAX_WIDTH) {
  const frame = cell?.querySelector('.chzzk-grid-frame');
  if (!frame?.contentWindow) return Promise.resolve(null);
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => finishFrameRequest(requestId, null), CAPTURE_TIMEOUT_MS);
    captureState.pending.set(requestId, { resolve, timer });
    const message = { source: MESSAGE_SOURCE, type: 'CAPTURE_FRAME', requestId, maxWidth };
    frame.contentWindow.postMessage(message, CHZZK_ORIGIN);
  });
}

/** 셀의 캡처 응답(또는 시간 초과)으로 대기 중인 요청을 끝냅니다. */
function finishFrameRequest(requestId, dataUrl) {
  const job = captureState.pending.get(requestId);
  if (!job) return;
  captureState.pending.delete(requestId);
  clearTimeout(job.timer);
  job.resolve(typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') ? dataUrl : null);
}

/** data URL을 이미지로 불러옵니다. (실패하면 null) */
function loadImage(dataUrl) {
  if (!dataUrl) return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
}

/** 모든 화면을 감싸는 영역(채팅 제외)을 계산합니다. */
function getShotBounds(shots) {
  const left = Math.min(...shots.map((shot) => shot.x));
  const top = Math.min(...shots.map((shot) => shot.y));
  const right = Math.max(...shots.map((shot) => shot.x + shot.width));
  const bottom = Math.max(...shots.map((shot) => shot.y + shot.height));
  return { left, top, width: right - left, height: bottom - top };
}

/** 찍은 장면들을 화면 배치 그대로 한 장의 캔버스에 그립니다. */
function composeCapture(shots) {
  if (!shots.length) throw new Error('찍을 화면이 없어요');
  const bounds = getShotBounds(shots);
  const scale = Math.min(2, CAPTURE_MAX_WIDTH / bounds.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bounds.width * scale);
  const unit = canvas.width / CAPTURE_BASE_WIDTH;
  canvas.height = Math.round(bounds.height * scale + CAPTURE_FOOTER_HEIGHT * unit);
  const context = canvas.getContext('2d');
  context.fillStyle = '#0e0f11';
  context.fillRect(0, 0, canvas.width, canvas.height);
  shots.forEach((shot) => drawShot(context, shot, {
    x: (shot.x - bounds.left) * scale, y: (shot.y - bounds.top) * scale, width: shot.width * scale, height: shot.height * scale,
  }));
  drawCaptureFooter(context, canvas, shots.map((shot) => shot.channel.name), unit);
  return canvas;
}

/** 화면 한 칸을 그립니다: 영상(비율 유지) + 왼쪽 위 채널 이름표 */
function drawShot(context, shot, box) {
  context.fillStyle = '#000';
  context.fillRect(box.x, box.y, box.width, box.height);
  if (shot.image) {
    const ratio = Math.min(box.width / shot.image.width, box.height / shot.image.height);
    const width = shot.image.width * ratio;
    const height = shot.image.height * ratio;
    context.drawImage(shot.image, box.x + (box.width - width) / 2, box.y + (box.height - height) / 2, width, height);
  } else {
    drawCenteredText(context, '캡처할 수 없는 화면', box, '#8a8f98');
  }
  drawNameLabel(context, shot.channel.name, box);
}

/** 칸 가운데에 안내 문구를 그립니다. */
function drawCenteredText(context, text, box, color) {
  context.fillStyle = color;
  context.font = `600 ${Math.max(14, box.height / 18)}px ${CAPTURE_FONT}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, box.x + box.width / 2, box.y + box.height / 2);
}

/** 칸 왼쪽 위에 반투명 이름표를 그립니다. */
function drawNameLabel(context, name, box) {
  const size = Math.round(Math.min(34, Math.max(14, box.height / 18)));
  context.font = `700 ${size}px ${CAPTURE_FONT}`;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  const text = fitText(context, name, box.width * 0.6);
  const width = context.measureText(text).width + size * 1.2;
  context.fillStyle = 'rgba(0, 0, 0, 0.65)';
  context.beginPath();
  context.roundRect(box.x + 12, box.y + 12, width, size * 1.8, size * 0.5);
  context.fill();
  context.fillStyle = '#fff';
  context.fillText(text, box.x + 12 + size * 0.6, box.y + 12 + size * 0.9);
}

/** 최대 너비를 넘으면 말줄임표(…)로 자릅니다. */
function fitText(context, text, maxWidth) {
  if (context.measureText(text).width <= maxWidth) return text;
  let result = text;
  while (result.length > 1 && context.measureText(`${result}…`).width > maxWidth) result = result.slice(0, -1);
  return `${result}…`;
}

/** 아래쪽 띠: 치즈한판 로고 글자 + 채널 이름들 + 날짜 (unit: 이미지 크기에 맞춘 배율) */
function drawCaptureFooter(context, canvas, names, unit) {
  const height = CAPTURE_FOOTER_HEIGHT * unit;
  const top = canvas.height - height;
  const middle = top + height / 2;
  const margin = 28 * unit;
  context.fillStyle = '#141517';
  context.fillRect(0, top, canvas.width, height);
  context.fillStyle = '#00ffa3';
  context.fillRect(0, top, canvas.width, Math.max(2, 3 * unit));
  context.textBaseline = 'middle';
  context.textAlign = 'left';
  context.font = `800 ${26 * unit}px ${CAPTURE_FONT}`;
  context.fillText('치즈한판', margin, middle);
  const brandWidth = context.measureText('치즈한판').width;
  context.textAlign = 'right';
  context.fillStyle = '#8a8f98';
  context.font = `500 ${19 * unit}px ${CAPTURE_FONT}`;
  const dateText = DATE_LABEL_FORMATTER.format(new Date());
  context.fillText(dateText, canvas.width - margin, middle);
  const room = canvas.width - brandWidth - context.measureText(dateText).width - margin * 4;
  context.textAlign = 'left';
  context.fillStyle = '#e8eaed';
  context.font = `600 ${22 * unit}px ${CAPTURE_FONT}`;
  context.fillText(fitText(context, names.join(' × '), room), margin + brandWidth + margin, middle);
}

/** 찰칵 효과: 멀티뷰 위에 잠깐 흰 빛이 번쩍입니다. */
function flashOverlay() {
  const overlay = gridState.overlay;
  if (!overlay) return;
  const flash = document.createElement('div');
  flash.className = 'chzzk-grid-flash';
  flash.addEventListener('animationend', () => flash.remove());
  overlay.appendChild(flash);
}

/** 캔버스를 JPEG 파일로 다운로드합니다. (예: 치즈한판_20261204_1430.jpg) */
function downloadCanvas(canvas) {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `치즈한판_${stamp}.jpg`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }, 'image/jpeg', CAPTURE_JPEG_QUALITY);
}

/** 작은 썸네일을 만들어 이 조합의 히스토리 카드에 붙입니다. */
async function saveCaptureThumbnail(canvas) {
  if (gridState.channels.length < 2) return;
  if (gridState.saveTimer) await saveHistoryNow();
  const thumbnail = document.createElement('canvas');
  thumbnail.width = THUMBNAIL_WIDTH;
  thumbnail.height = Math.round(canvas.height * (THUMBNAIL_WIDTH / canvas.width));
  thumbnail.getContext('2d').drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height);
  const dataUrl = thumbnail.toDataURL('image/jpeg', THUMBNAIL_QUALITY);
  await sendToBackground({ type: 'SAVE_THUMBNAIL', channelIds: gridState.channels.map((channel) => channel.id), dataUrl });
}

/* ---------------------------------------------------------
 * 툴바·셀 동작
 * --------------------------------------------------------- */

/** 멀티뷰에서 채널을 제거합니다. 남은 채널이 없으면 멀티뷰를 닫습니다. */
function removeChannel(channelId) {
  gridState.channels = gridState.channels.filter((channel) => channel.id !== channelId);
  clearHypeState(channelId);
  if (!gridState.channels.length) {
    closeGrid();
    return;
  }
  if (gridState.audioChannelId === channelId) gridState.audioChannelId = gridState.channels[0].id;
  renderGrid();
  sendMuteStates();
  scheduleHistorySave();
}

/** 채널 하나를 새 탭에서 엽니다. */
function openChannelTab(channelId) {
  sendToBackground({ type: 'OPEN_TABS', channelIds: [channelId] });
}

/** 멀티뷰의 모든 채널을 새 탭에서 엽니다. (프레임 삽입 차단 시 대체 동작) */
function openAllInTabs() {
  sendToBackground({ type: 'OPEN_TABS', channelIds: gridState.channels.map((channel) => channel.id) });
}

/** 플레이어 크기 ↔ 화면 전체 크기를 전환합니다. */
function toggleExpanded() {
  gridState.expanded = !gridState.expanded;
  const button = gridState.overlay?.querySelector('.chzzk-grid-expand-button');
  if (button) button.textContent = gridState.expanded ? '원래 크기' : '크게 보기';
  syncOverlay();
}

/** Esc 키로 확대 모드를 해제합니다. */
function handleKeyDown(event) {
  if (handleHypeDemoKey(event)) return;
  if (!gridState.overlay) return;
  if (event.key === 'Escape') {
    handleEscapeKey();
    return;
  }
  if (isTypingTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
  if (!runShortcut(event.code)) return;
  // 멀티뷰 아래에 숨겨진 원래 치지직 플레이어가 같은 키(F, M 등)에 반응하지 않도록 막습니다.
  event.preventDefault();
  event.stopImmediatePropagation();
}

/** 셀 iframe에서 전달된 키를 최상위 페이지에서 누른 것처럼 처리합니다. */
function handleCellKey(data) {
  const code = typeof data.code === 'string' ? data.code : '';
  const fakeEvent = { code, altKey: Boolean(data.altKey), shiftKey: Boolean(data.shiftKey), preventDefault() {} };
  if (handleHypeDemoKey(fakeEvent)) return;
  if (!fakeEvent.altKey) runShortcut(code);
}

/** 멀티뷰를 닫고 원래 페이지 상태로 되돌립니다. */
function closeGrid() {
  if (!gridState.overlay) return;
  if (gridState.saveTimer) saveHistoryNow();
  clearInterval(gridState.syncTimer);
  clearInterval(gridState.watchTimer);
  clearInterval(gridState.liveInfoTimer);
  clearTimeout(gridState.liveInfoDelay);
  clearKeywordState();
  window.removeEventListener('resize', syncOverlay);
  window.removeEventListener('message', handleCellFrameMessage);
  gridState.overlay.remove();
  clearHypeState();
  Object.assign(gridState, {
    overlay: null, body: null, sideChat: null, sideChannelId: null, cells: new Map(), channels: [], expanded: false, syncTimer: null, watchTimer: null, lastRect: null, focusId: null,
  });
  gridState.resizeObserver?.disconnect();
  Object.assign(gridState, { resizeLayer: null, resizeObserver: null });
  restoreOriginalVideo();
}

/* ---------------------------------------------------------
 * 히스토리 저장
 * --------------------------------------------------------- */

/** 조합이 자주 바뀔 수 있으므로 잠시 기다렸다가 히스토리에 저장합니다. */
function scheduleHistorySave() {
  clearTimeout(gridState.saveTimer);
  gridState.saveTimer = setTimeout(saveHistoryNow, HISTORY_SAVE_DELAY_MS);
}

/** 2개 이상의 채널 조합을 백그라운드에 저장 요청합니다. (저장이 끝나면 완료되는 Promise 반환) */
function saveHistoryNow() {
  clearTimeout(gridState.saveTimer);
  gridState.saveTimer = null;
  const channels = gridState.channels;
  if (channels.length < 2) return Promise.resolve(null);
  const saving = sendToBackground({ type: 'SAVE_HISTORY', channels, layout: `${channels.length}분할` });
  saving.then(announceAchievements);
  return saving;
}

/* ---------------------------------------------------------
 * 메시지 처리 및 초기화
 * --------------------------------------------------------- */

/** 백그라운드/사이드 패널에서 온 요청을 처리합니다. */
function handleRuntimeMessage(message, sender, sendResponse) {
  if (!message || typeof message.type !== 'string') return false;
  if (message.type === 'RESTORE_MULTIVIEW') {
    openGrid(Array.isArray(message.channels) ? message.channels : []);
    sendResponse({ ok: true });
  } else if (message.type === 'ADD_CHANNEL') {
    addChannelToGrid(message.channel);
    sendResponse({ ok: true });
  }
  return false;
}

/** 최상위 치지직 페이지 초기화 */
async function initTopPage() {
  if (!document.body) return;
  markDraggableLinks();
  observePage();
  document.addEventListener('dragstart', handleDragStart, true);
  document.addEventListener('dragenter', handleDocumentDragEnter, true);
  document.addEventListener('dragend', hideDropZone, true);
  document.addEventListener('drop', hideDropZone, true);
  window.addEventListener('keydown', handleKeyDown, true);
  document.addEventListener('click', handleOutsideMenuClick);
  window.addEventListener('hashchange', openFromShareLink);
  chrome.runtime.onMessage.addListener(handleRuntimeMessage);
  initPageKeywordWatcher(); // 🗣️ 방송 하나 볼 때도 키워드 알림
  globalThis.chzzkGridFloat?.restore(); // 🪟 미니 패널 (float-panel.js)
  const response = await sendToBackground({ type: 'CONTENT_READY' });
  if (response?.channels?.length) openGrid(response.channels);
  else openFromShareLink();
}

if (isGridCellFrame()) {
  initCellMode();
  if (window.name === CELL_FRAME_NAME) initChatWatcher('cell'); // 미리보기는 채팅 온도계 · 키워드 알림에서 제외
} else if (isGridChatFrame()) {
  initChatWatcher('chat');
} else if (window.top === window) {
  initTopPage();
}
