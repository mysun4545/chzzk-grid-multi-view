'use strict';

/* =========================================================
 * 치즈그리드 background.js (Service Worker)
 * - 시청 히스토리 저장 / 멀티뷰 복원 / 탭 열기
 * - 외부 API: 치지직 Open API(방송 상태·채널 정보), Google Gemini(자동 태깅)
 * ========================================================= */

// 개인용 키 파일(config.js)을 불러옵니다. 파일이 없으면 설정 화면 값만 사용합니다.
try {
  importScripts('config.js');
} catch (error) {
  console.info('[치즈그리드] config.js가 없어 설정 화면의 값을 사용합니다.');
}

const OPEN_API_BASE = 'https://openapi.chzzk.naver.com';
const WEB_API_BASE = 'https://api.chzzk.naver.com';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const CHZZK_ORIGIN = 'https://chzzk.naver.com';
const CHZZK_LIVE_URL = `${CHZZK_ORIGIN}/live/`;
const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest';
const CHANNEL_ID_PATTERN = /^[0-9a-f]{32}$/i;
const CHANNEL_PATH_PATTERN = /\/(?:live\/)?([0-9a-f]{32})(?:[/?#]|$)/i;
const MAX_GRID_CHANNELS = 6;
const MAX_HISTORY = 100;
const MAX_THUMBNAIL_LENGTH = 200 * 1024;
const COMBO_ALARM_NAME = 'chzzk-grid-combo-check';
const COMBO_CHECK_INTERVAL_MINUTES = 3;
const COMBO_NOTIFICATION_PREFIX = 'chzzk-grid-combo-';
const COMBO_NOTIFIED_KEY = 'notifiedCombos';
const HIGHLIGHTS_KEY = 'highlights';
const MAX_HIGHLIGHTS = 40;
const MAX_HIGHLIGHT_IMAGE_LENGTH = 150 * 1024;
const HIGHLIGHT_REASONS = ['reaction', 'count'];
const KEYWORD_STORAGE_KEY = 'keywordAlert';
const KEYWORD_NOTIFICATION_PREFIX = 'chzzk-grid-keyword-';
const WATCH_REPORT_KEY = 'watchReport';
const WATCH_LOG_KEY = 'watchLog';
const WATCH_LOG_KEEP_DAYS = 60;
const MAX_LIVE_SCAN_PAGES = 15;
const LIVE_PAGE_SIZE = 20;
const CHANNEL_CHUNK_SIZE = 20;
const LIVE_CACHE_TTL_MS = 60 * 1000;
const PENDING_RESTORE_TTL_MS = 60 * 1000;
const CONTEXT_MENU_ID = 'chzzk-grid-add';
const PLACEHOLDER_NAMES = ['추가된 채널', '현재 방송', '알 수 없는 채널'];
const STORAGE_KEYS = { HISTORY: 'history', SETTINGS: 'settings', LIVE_CACHE: 'liveCache' };
const DEFAULT_SETTINGS = {
  chzzkClientId: '',
  chzzkClientSecret: '',
  geminiApiKey: '',
  geminiModel: DEFAULT_GEMINI_MODEL,
  useWebEndpoint: false,
};

/* ---------------------------------------------------------
 * 설치·시작 시 설정
 * --------------------------------------------------------- */

/** 툴바 아이콘 클릭 시 사이드 패널이 열리도록 설정합니다. */
function setupSidePanel() {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => console.warn('[치즈그리드] 사이드 패널 설정 실패:', error.message));
}

/** 치지직 링크 우클릭 메뉴를 등록합니다. */
function setupContextMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: '치즈그리드 멀티뷰에 추가',
      contexts: ['link'],
      documentUrlPatterns: [`${CHZZK_ORIGIN}/*`],
      targetUrlPatterns: [`${CHZZK_ORIGIN}/*`],
    });
  });
}

/** 즐겨찾기 조합 방송 확인 알람(주기 실행)을 등록합니다. */
function setupComboAlarm() {
  chrome.alarms.create(COMBO_ALARM_NAME, { delayInMinutes: 1, periodInMinutes: COMBO_CHECK_INTERVAL_MINUTES });
}

chrome.runtime.onInstalled.addListener(() => {
  setupSidePanel();
  setupContextMenu();
  setupComboAlarm();
});
chrome.runtime.onStartup.addListener(() => {
  setupSidePanel();
  setupComboAlarm();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === COMBO_ALARM_NAME) checkFavoriteCombos().catch((error) => console.warn('[치즈그리드] 합방 확인 실패:', error.message));
});
chrome.notifications.onClicked.addListener((notificationId) => {
  const handler = notificationId.startsWith(KEYWORD_NOTIFICATION_PREFIX) ? focusKeywordTab : openComboFromNotification;
  handler(notificationId).catch((error) => console.warn('[치즈그리드] 알림 처리 실패:', error.message));
});

/** 우클릭 메뉴로 선택한 채널을 현재 탭의 멀티뷰에 추가합니다. */
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !tab?.id) return;
  const channelId = extractChannelId(info.linkUrl);
  if (!channelId) return;
  const channel = { id: channelId, name: cleanName(info.selectionText) || '추가된 채널', image: '' };
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'ADD_CHANNEL', channel }, { frameId: 0 });
  } catch (error) {
    console.warn('[치즈그리드] 페이지에 채널을 추가할 수 없습니다. 페이지를 새로고침해 주세요:', error.message);
  }
});

/* ---------------------------------------------------------
 * 메시지 라우터
 * --------------------------------------------------------- */

const MESSAGE_HANDLERS = {
  SAVE_HISTORY: (message) => upsertHistory(message.channels, message.layout),
  CONTENT_READY: (message, sender) => takePendingRestore(sender),
  RESTORE_MULTIVIEW: (message) => restoreMultiview(message.channels),
  OPEN_TABS: (message) => openChannelTabs(message.channelIds),
  FETCH_LIVE_STATUS: (message) => fetchLiveStatus(message.channelIds, message.force),
  GENERATE_TAGS: (message) => generateTags(message.entryId),
  TEST_CONNECTIONS: () => testConnections(),
  SAVE_THUMBNAIL: (message) => saveHistoryThumbnail(message.channelIds, message.dataUrl),
  TEST_COMBO_NOTIFICATION: () => sendTestComboNotification(),
  SAVE_HIGHLIGHT: (message) => saveHighlight(message.highlight),
  WATCH_TICK: (message) => recordWatchMinute(message.channels),
  KEYWORD_NOTIFY: (message, sender) => showKeywordNotification(message, sender),
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = MESSAGE_HANDLERS[message?.type];
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(message, sender))
    .then((result) => sendResponse(result ?? { ok: true }))
    .catch((error) => sendResponse({ ok: false, error: error.message || '알 수 없는 오류가 발생했습니다' }));
  return true;
});

/* ---------------------------------------------------------
 * 입력값 검증 유틸리티
 * --------------------------------------------------------- */

/** URL에서 치지직 채널 ID를 추출합니다. */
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

/** 이름 문자열을 정리합니다. */
function cleanName(text) {
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
}

/** 채널 ID 배열을 검증하고 중복을 제거합니다. */
function sanitizeIds(ids) {
  if (!Array.isArray(ids)) return [];
  const valid = ids.filter((id) => typeof id === 'string' && CHANNEL_ID_PATTERN.test(id));
  return [...new Set(valid.map((id) => id.toLowerCase()))];
}

/** 페이지에서 전달된 채널 목록을 안전한 형태로 정리합니다. */
function sanitizeChannels(channels) {
  if (!Array.isArray(channels)) return [];
  const seen = new Set();
  return channels
    .filter((channel) => typeof channel?.id === 'string' && CHANNEL_ID_PATTERN.test(channel.id))
    .map((channel) => ({
      id: channel.id.toLowerCase(),
      name: cleanName(channel.name) || '알 수 없는 채널',
      image: typeof channel.image === 'string' && channel.image.startsWith('https://') ? channel.image : '',
    }))
    .filter((channel) => !seen.has(channel.id) && seen.add(channel.id))
    .slice(0, MAX_GRID_CHANNELS);
}

/** 값이 비어 있지 않은 속성만 대상 객체에 복사합니다. */
function assignDefined(target, source) {
  if (!target || !source) return;
  Object.entries(source).forEach(([key, value]) => {
    if (value !== '' && value !== null && value !== undefined) target[key] = value;
  });
}

/* ---------------------------------------------------------
 * 히스토리 (chrome.storage.local)
 * --------------------------------------------------------- */

/** 저장된 히스토리 목록을 불러옵니다. */
async function getHistory() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
  const history = data[STORAGE_KEYS.HISTORY];
  return Array.isArray(history) ? history : [];
}

/** 히스토리 목록을 저장합니다. */
async function saveHistory(history) {
  await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: history });
}

/** 채널 순서와 무관하게 같은 조합을 식별하는 키를 만듭니다. */
function buildComboKey(channels) {
  return channels.map((channel) => channel.id).sort().join('+');
}

/** 새 히스토리 항목을 생성합니다. */
function createHistoryEntry(channels, layout, comboKey, now) {
  return {
    id: crypto.randomUUID(),
    comboKey,
    channels,
    layout: String(layout || `${channels.length}분할`),
    createdAt: now,
    lastViewedAt: now,
    viewCount: 1,
    favorite: false,
    tags: [],
    tagSource: null,
  };
}

/** 기존 채널 이름이 더 정확하면 유지하면서 채널 정보를 합칩니다. */
function mergeChannelInfo(oldChannels, newChannels) {
  return newChannels.map((channel) => {
    const old = oldChannels.find((item) => item.id === channel.id);
    const keepOldName = old && PLACEHOLDER_NAMES.includes(channel.name);
    return { ...channel, name: keepOldName ? old.name : channel.name, image: channel.image || old?.image || '' };
  });
}

/** 멀티뷰 조합을 히스토리에 추가하거나, 이미 있으면 시청 일시를 갱신합니다. */
async function upsertHistory(rawChannels, layout) {
  const channels = sanitizeChannels(rawChannels);
  if (channels.length < 2) return { ok: false, error: '멀티뷰 기록은 2개 이상의 채널이 필요합니다' };
  const history = await getHistory();
  const comboKey = buildComboKey(channels);
  const now = Date.now();
  const existing = history.find((entry) => entry.comboKey === comboKey);
  if (existing) {
    Object.assign(existing, {
      channels: mergeChannelInfo(existing.channels, channels),
      layout: String(layout || existing.layout),
      lastViewedAt: now,
      viewCount: (existing.viewCount || 1) + 1,
    });
  } else {
    history.push(createHistoryEntry(channels, layout, comboKey, now));
  }
  await saveHistory(pruneHistory(history));
  return { ok: true };
}

/** 📸 인증샷 썸네일을 같은 채널 조합의 히스토리 항목에 저장합니다. */
async function saveHistoryThumbnail(rawIds, dataUrl) {
  const ids = sanitizeIds(rawIds);
  if (ids.length < 2) return { ok: false, error: '썸네일은 2개 이상 채널 조합에만 저장됩니다' };
  const validImage = typeof dataUrl === 'string' && dataUrl.startsWith('data:image/jpeg;base64,');
  if (!validImage || dataUrl.length > MAX_THUMBNAIL_LENGTH) return { ok: false, error: '썸네일 형식이 올바르지 않습니다' };
  const history = await getHistory();
  const comboKey = [...ids].sort().join('+');
  const entry = history.find((item) => item.comboKey === comboKey);
  if (!entry) return { ok: false, error: '히스토리에서 이 조합을 찾을 수 없습니다' };
  Object.assign(entry, { thumbnail: dataUrl, thumbnailAt: Date.now() });
  await saveHistory(history);
  return { ok: true };
}

/* ---------------------------------------------------------
 * 🔔 합방 조합 알림 (chrome.alarms + chrome.notifications)
 * - 즐겨찾기 조합의 멤버가 모두 방송 중이 되면 한 번 알립니다.
 * --------------------------------------------------------- */

/** 즐겨찾기 조합들의 방송 상태를 확인하고, 새로 "모두 방송 중"이 된 조합을 알립니다. */
async function checkFavoriteCombos() {
  const favorites = (await getHistory()).filter((entry) => entry.favorite && entry.channels?.length >= 2);
  if (!favorites.length) return;
  const ids = [...new Set(favorites.flatMap((entry) => entry.channels.map((channel) => channel.id)))];
  const result = await fetchLiveStatus(ids);
  if (!result.ok) return;
  const data = await chrome.storage.session.get(COMBO_NOTIFIED_KEY);
  const notified = data[COMBO_NOTIFIED_KEY] || {};
  for (const entry of favorites) {
    const allLive = entry.channels.every((channel) => result.statuses[channel.id]?.status === 'OPEN');
    if (allLive && !notified[entry.id]) await showComboNotification(entry);
    if (allLive) notified[entry.id] = true;
    else delete notified[entry.id];
  }
  await chrome.storage.session.set({ [COMBO_NOTIFIED_KEY]: notified });
}

/** 조합 알림을 띄웁니다. (알림을 누르면 그 조합으로 멀티뷰가 열림) */
async function showComboNotification(entry, isTest = false) {
  await chrome.notifications.create(`${COMBO_NOTIFICATION_PREFIX}${entry.id}`, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: isTest ? '🔔 [미리보기] 합방 조합이 모두 켜졌어요!' : '🔔 합방 조합이 모두 켜졌어요!',
    message: entry.channels.map((channel) => channel.name).join(' × '),
    contextMessage: '클릭하면 멀티뷰로 바로 열립니다',
    priority: 2,
  });
}

/** 알림을 누르면 해당 조합을 멀티뷰로 복원하고 브라우저 창을 앞으로 가져옵니다. */
async function openComboFromNotification(notificationId) {
  if (!notificationId.startsWith(COMBO_NOTIFICATION_PREFIX)) return;
  console.info('[치즈그리드] 알림 클릭:', notificationId);
  chrome.notifications.clear(notificationId);
  const entryId = notificationId.slice(COMBO_NOTIFICATION_PREFIX.length);
  const entry = (await getHistory()).find((item) => item.id === entryId);
  if (!entry) {
    console.warn('[치즈그리드] 알림의 조합을 히스토리에서 찾을 수 없습니다:', entryId);
    return;
  }
  const browserWindow = await chrome.windows.getLastFocused();
  if (browserWindow?.id) await chrome.windows.update(browserWindow.id, { focused: true });
  const result = await restoreMultiview(entry.channels);
  console.info('[치즈그리드] 알림 → 멀티뷰 복원 결과:', result);
}

/** [시연용] 첫 번째 즐겨찾기 조합으로 알림을 미리 띄웁니다. */
async function sendTestComboNotification() {
  const entry = (await getHistory()).find((item) => item.favorite && item.channels?.length >= 2);
  if (!entry) return { ok: false, error: '즐겨찾기한 조합이 없습니다. 히스토리 카드의 ☆를 먼저 눌러 주세요' };
  await showComboNotification(entry, true);
  return { ok: true };
}

/* ---------------------------------------------------------
 * 🗣️ 키워드 알림 (윈도우 알림은 사이드 패널에서 '윈도우 알림으로도 받기'를 켠 경우만)
 * --------------------------------------------------------- */

/** 키워드 윈도우 알림을 띄웁니다. 알림을 누르면 그 멀티뷰 탭으로 이동합니다. */
async function showKeywordNotification(message, sender) {
  const data = await chrome.storage.local.get(KEYWORD_STORAGE_KEY);
  const settings = data[KEYWORD_STORAGE_KEY];
  if (!settings?.enabled || !settings.notify || sender.tab?.id == null) return { ok: false };
  const name = cleanName(message.channelName) || '채널';
  const keyword = cleanName(message.keyword);
  const text = typeof message.text === 'string' ? message.text.slice(0, 80) : '';
  await chrome.notifications.create(`${KEYWORD_NOTIFICATION_PREFIX}${sender.tab.id}-${Date.now()}`, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: `💬 ${name} 채팅에 '${keyword}'`,
    message: text || '키워드가 언급되었습니다',
    contextMessage: '클릭하면 멀티뷰 탭으로 이동합니다',
  });
  return { ok: true };
}

/** 키워드 알림을 누르면 해당 탭과 창을 앞으로 가져옵니다. */
async function focusKeywordTab(notificationId) {
  chrome.notifications.clear(notificationId);
  const tabId = Number(notificationId.slice(KEYWORD_NOTIFICATION_PREFIX.length).split('-')[0]);
  if (!Number.isInteger(tabId)) return;
  const tab = await chrome.tabs.update(tabId, { active: true });
  if (tab?.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
}

/* ---------------------------------------------------------
 * 📊 시청 리포트 (chrome.storage.local.watchLog)
 * - 날짜별로 총 시청 분, 시간대별 분(24칸), 조합별·채널별 분을 쌓습니다.
 * --------------------------------------------------------- */

/** 로컬 날짜 키(YYYY-MM-DD)를 만듭니다. */
function toDayKey(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 멀티뷰 1분 시청을 기록합니다. (시청 리포트가 꺼져 있으면 기록하지 않음) */
async function recordWatchMinute(rawChannels) {
  const channels = sanitizeChannels(rawChannels);
  if (!channels.length) return { ok: false };
  const data = await chrome.storage.local.get([WATCH_REPORT_KEY, WATCH_LOG_KEY]);
  if (data[WATCH_REPORT_KEY]?.enabled === false) return { ok: false, disabled: true };
  const log = data[WATCH_LOG_KEY]?.days ? data[WATCH_LOG_KEY] : { days: {} };
  const now = new Date();
  const dayKey = toDayKey(now);
  const day = log.days[dayKey] || { minutes: 0, hours: Array(24).fill(0), combos: {}, channels: {} };
  day.minutes += 1;
  day.hours[now.getHours()] += 1;
  addWatchMinute(day, channels);
  log.days[dayKey] = day;
  pruneWatchLog(log, now);
  await chrome.storage.local.set({ [WATCH_LOG_KEY]: log });
  return { ok: true };
}

/** 하루 기록에 조합·채널별 1분을 더합니다. */
function addWatchMinute(day, channels) {
  const comboKey = buildComboKey(channels);
  const combo = day.combos[comboKey] || { names: '', minutes: 0 };
  day.combos[comboKey] = { names: channels.map((channel) => channel.name).join(' × '), minutes: combo.minutes + 1 };
  channels.forEach((channel) => {
    const previous = day.channels[channel.id]?.minutes || 0;
    day.channels[channel.id] = { name: channel.name, minutes: previous + 1 };
  });
}

/** 오래된 날짜(60일 이전) 기록을 지웁니다. */
function pruneWatchLog(log, now) {
  const oldest = toDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - WATCH_LOG_KEEP_DAYS));
  Object.keys(log.days).forEach((key) => {
    if (key < oldest) delete log.days[key];
  });
}

/* ---------------------------------------------------------
 * 🎬 하이라이트 앨범 (chrome.storage.local)
 * --------------------------------------------------------- */

/** 페이지에서 보낸 하이라이트를 검증해 안전한 형태로 만듭니다. (잘못되면 null) */
function sanitizeHighlight(raw) {
  if (!raw || typeof raw.channelId !== 'string' || !CHANNEL_ID_PATTERN.test(raw.channelId)) return null;
  const image = raw.dataUrl;
  if (typeof image !== 'string' || !image.startsWith('data:image/jpeg;base64,') || image.length > MAX_HIGHLIGHT_IMAGE_LENGTH) return null;
  const at = Number(raw.at);
  return {
    id: crypto.randomUUID(),
    channelId: raw.channelId.toLowerCase(),
    channelName: cleanName(raw.channelName) || '알 수 없는 채널',
    reason: HIGHLIGHT_REASONS.includes(raw.reason) ? raw.reason : 'count',
    image,
    at: Number.isFinite(at) && at > 0 ? at : Date.now(),
  };
}

/** 하이라이트를 맨 앞에 추가하고, 오래된 것부터 최대 개수로 정리합니다. */
async function saveHighlight(raw) {
  const highlight = sanitizeHighlight(raw);
  if (!highlight) return { ok: false, error: '하이라이트 형식이 올바르지 않습니다' };
  const data = await chrome.storage.local.get(HIGHLIGHTS_KEY);
  const list = Array.isArray(data[HIGHLIGHTS_KEY]) ? data[HIGHLIGHTS_KEY] : [];
  await chrome.storage.local.set({ [HIGHLIGHTS_KEY]: [highlight, ...list].slice(0, MAX_HIGHLIGHTS) });
  return { ok: true };
}

/** 최신순 정렬 후, 즐겨찾기를 제외한 기록을 최대 개수로 제한합니다. */
function pruneHistory(history) {
  const sorted = [...history].sort((a, b) => b.lastViewedAt - a.lastViewedAt);
  let normalCount = 0;
  return sorted.filter((entry) => {
    if (entry.favorite) return true;
    normalCount += 1;
    return normalCount <= MAX_HISTORY;
  });
}

/** API로 확인한 최신 채널명·프로필 이미지를 히스토리에 반영합니다. */
async function updateHistoryProfiles(statuses) {
  const history = await getHistory();
  let changed = false;
  history.forEach((entry) => entry.channels.forEach((channel) => {
    const status = statuses[channel.id];
    if (status?.name && status.name !== channel.name) {
      channel.name = status.name;
      changed = true;
    }
    if (status?.image && status.image !== channel.image) {
      channel.image = status.image;
      changed = true;
    }
  }));
  if (changed) await saveHistory(history);
}

/* ---------------------------------------------------------
 * 멀티뷰 복원 및 탭 열기
 * --------------------------------------------------------- */

/** 히스토리 조합을 현재 치지직 탭(또는 새 탭)에서 복원합니다. */
async function restoreMultiview(rawChannels) {
  const channels = sanitizeChannels(rawChannels);
  if (!channels.length) return { ok: false, error: '복원할 채널이 없습니다' };
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const isChzzkTab = Boolean(tab?.id && tab.url?.startsWith(`${CHZZK_ORIGIN}/`));
  // 방송(/live/) 페이지에서만 그 자리에 바로 복원합니다. 홈·카테고리 등은 플레이어가 없어 첫 채널 방송으로 이동 후 복원
  const isLivePage = isChzzkTab && tab.url.startsWith(CHZZK_LIVE_URL);
  if (isLivePage && await trySendRestore(tab.id, channels)) return { ok: true };
  return openRestoreTab(channels, isChzzkTab ? tab.id : null);
}

/** 이미 열린 치지직 탭의 content.js에 복원 요청을 보냅니다. */
async function trySendRestore(tabId, channels) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'RESTORE_MULTIVIEW', channels }, { frameId: 0 });
    return Boolean(response?.ok);
  } catch (error) {
    return false;
  }
}

/** 첫 채널 페이지로 이동한 뒤, 페이지가 준비되면 복원하도록 예약합니다. */
async function openRestoreTab(channels, tabId) {
  const url = CHZZK_LIVE_URL + channels[0].id;
  const pending = { channels, createdAt: Date.now() };
  if (tabId) {
    await chrome.storage.session.set({ [`pending_${tabId}`]: pending });
    await chrome.tabs.update(tabId, { url });
    return { ok: true, openedNewTab: false };
  }
  const tab = await chrome.tabs.create({ url });
  await chrome.storage.session.set({ [`pending_${tab.id}`]: pending });
  return { ok: true, openedNewTab: true };
}

/** 페이지가 준비되었을 때, 해당 탭에 예약된 복원 정보를 꺼내 줍니다. */
async function takePendingRestore(sender) {
  const tabId = sender.tab?.id;
  if (tabId == null || sender.frameId !== 0) return { channels: [] };
  const key = `pending_${tabId}`;
  const data = await chrome.storage.session.get(key);
  await chrome.storage.session.remove(key);
  const pending = data[key];
  const isFresh = pending && Date.now() - pending.createdAt < PENDING_RESTORE_TTL_MS;
  return { channels: isFresh ? pending.channels : [] };
}

/** 채널들을 새 탭으로 엽니다. (프레임 삽입이 막혔을 때의 대체 동작) */
async function openChannelTabs(rawIds) {
  const ids = sanitizeIds(rawIds).slice(0, MAX_GRID_CHANNELS);
  for (const [index, id] of ids.entries()) {
    await chrome.tabs.create({ url: CHZZK_LIVE_URL + id, active: index === 0 });
  }
  return { ok: true };
}

/* ---------------------------------------------------------
 * 외부 API ①: 치지직 방송 상태
 * --------------------------------------------------------- */

/** 저장된 설정(API 키 등)을 불러옵니다. */
async function getSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(data[STORAGE_KEYS.SETTINGS] || {}), ...readFileConfig() };
}

/** config.js에 값이 적혀 있는 항목만 설정 형식으로 바꿔 반환합니다. */
function readFileConfig() {
  const config = typeof APP_CONFIG === 'object' && APP_CONFIG ? APP_CONFIG : {};
  const mapped = {
    chzzkClientId: config.CHZZK_CLIENT_ID,
    chzzkClientSecret: config.CHZZK_CLIENT_SECRET,
    geminiApiKey: config.GEMINI_API_KEY,
    geminiModel: config.GEMINI_MODEL,
    useWebEndpoint: config.USE_WEB_ENDPOINT || undefined,
  };
  return Object.fromEntries(Object.entries(mapped).filter(([, value]) => value));
}

/** 치지직 Open API 키가 입력되어 있는지 확인합니다. */
function hasOpenApiKeys(settings) {
  return Boolean(settings.chzzkClientId && settings.chzzkClientSecret);
}

/** 상태를 아직 알 수 없는 기본 객체를 만듭니다. */
function createUnknownStatus() {
  return { status: 'UNKNOWN', title: '', viewers: 0, category: '', name: '', image: '', checkedAt: Date.now() };
}

/** 여러 채널의 방송 상태를 조회합니다. (1분 캐시) */
async function fetchLiveStatus(rawIds, force = false) {
  const ids = sanitizeIds(rawIds);
  const settings = await getSettings();
  if (!hasOpenApiKeys(settings) && !settings.useWebEndpoint) {
    return { ok: false, code: 'NO_SOURCE', error: '설정에서 치지직 Open API 키를 입력하면 방송 상태를 불러올 수 있습니다' };
  }
  const cached = force ? {} : await readLiveCache(ids);
  const missing = ids.filter((id) => !cached[id]);
  const fresh = missing.length
    ? await resolveLiveStatuses(missing, settings)
    : { statuses: {}, warnings: [] };
  await writeLiveCache(fresh.statuses);
  await updateHistoryProfiles(fresh.statuses);
  return { ok: true, statuses: { ...cached, ...fresh.statuses }, warnings: [...new Set(fresh.warnings)] };
}

/** 사용 가능한 데이터 소스를 차례로 사용해 방송 상태를 확정합니다. */
async function resolveLiveStatuses(ids, settings) {
  const statuses = Object.fromEntries(ids.map((id) => [id, createUnknownStatus()]));
  const warnings = [];
  if (hasOpenApiKeys(settings)) {
    try {
      await applyOpenApiStatuses(ids, settings, statuses);
    } catch (error) {
      warnings.push(error.message);
    }
  }
  if (settings.useWebEndpoint) {
    const pending = ids.filter((id) => !['OPEN', 'CLOSE'].includes(statuses[id].status));
    await applyWebStatuses(pending, statuses, warnings);
  }
  return { statuses, warnings };
}

/** 치지직 Open API 공통 요청 함수 */
async function openApiFetch(path, settings) {
  const response = await fetch(`${OPEN_API_BASE}${path}`, {
    headers: {
      'Client-Id': settings.chzzkClientId,
      'Client-Secret': settings.chzzkClientSecret,
      'Content-Type': 'application/json',
    },
  });
  if (!response.ok) throw new Error(`치지직 Open API 요청 실패 (HTTP ${response.status})`);
  const json = await response.json();
  if (json.code !== undefined && json.code !== 200) {
    throw new Error(`치지직 Open API 오류: ${json.message || json.code}`);
  }
  return json.content || {};
}

/** Open API로 채널 이름·프로필 이미지를 가져와 상태에 반영하고, 라이브 목록에서 방송 여부를 확인합니다. */
async function applyOpenApiStatuses(ids, settings, statuses) {
  const profiles = await fetchChannelProfiles(ids, settings);
  Object.entries(profiles).forEach(([id, profile]) => assignDefined(statuses[id], profile));
  const { found, exhausted } = await scanOpenLives(ids, settings);
  ids.forEach((id) => {
    if (found[id]) assignDefined(statuses[id], { ...found[id], status: 'OPEN' });
    else statuses[id].status = exhausted ? 'CLOSE' : 'NOT_FOUND';
  });
}

/** GET /open/v1/channels : 채널 정보 조회 (최대 20개씩) */
async function fetchChannelProfiles(ids, settings) {
  const profiles = {};
  for (let i = 0; i < ids.length; i += CHANNEL_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHANNEL_CHUNK_SIZE);
    const content = await openApiFetch(`/open/v1/channels?channelIds=${chunk.join(',')}`, settings);
    (content.data || []).forEach((item) => {
      const id = String(item.channelId || '').toLowerCase();
      if (!chunk.includes(id)) return;
      profiles[id] = { name: item.channelName || '', image: item.channelImageUrl || '', followers: item.followerCount || 0 };
    });
  }
  return profiles;
}

/** GET /open/v1/lives : 진행 중인 라이브 목록을 페이지 단위로 훑어 대상 채널을 찾습니다. */
async function scanOpenLives(ids, settings) {
  const targets = new Set(ids);
  const found = {};
  let next = '';
  for (let page = 0; page < MAX_LIVE_SCAN_PAGES; page += 1) {
    const query = `size=${LIVE_PAGE_SIZE}${next ? `&next=${encodeURIComponent(next)}` : ''}`;
    const content = await openApiFetch(`/open/v1/lives?${query}`, settings);
    (content.data || []).forEach((live) => {
      const id = String(live.channelId || '').toLowerCase();
      if (targets.has(id)) found[id] = toLiveInfo(live);
    });
    next = content.page?.next || '';
    if (Object.keys(found).length === targets.size || !next) return { found, exhausted: !next };
  }
  return { found, exhausted: false };
}

/** Open API 라이브 응답을 내부 형식으로 변환합니다. */
function toLiveInfo(live) {
  return {
    title: live.liveTitle || '',
    viewers: live.concurrentUserCount || 0,
    category: live.liveCategoryValue || '',
    name: live.channelName || '',
    image: live.channelImageUrl || '',
  };
}

/** (선택) 치지직 웹 공개 엔드포인트로 남은 채널의 상태를 확인합니다. */
async function applyWebStatuses(ids, statuses, warnings) {
  const results = await Promise.allSettled(ids.map((id) => fetchWebLiveStatus(id)));
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') assignDefined(statuses[ids[index]], result.value);
    else warnings.push(result.reason?.message || '공개 엔드포인트 조회에 실패했습니다');
  });
}

/** 치지직 웹사이트가 사용하는 공개 방송 상태 엔드포인트를 호출합니다. (비공식) */
async function fetchWebLiveStatus(channelId) {
  const response = await fetch(`${WEB_API_BASE}/polling/v2/channels/${channelId}/live-status`);
  if (!response.ok) throw new Error(`방송 상태 조회 실패 (HTTP ${response.status})`);
  const json = await response.json();
  const content = json.content || {};
  return {
    status: content.status === 'OPEN' ? 'OPEN' : 'CLOSE',
    title: content.liveTitle || '',
    viewers: content.concurrentUserCount || 0,
    category: content.liveCategoryValue || '',
  };
}

/** 세션 저장소에서 유효한(1분 이내) 방송 상태 캐시를 읽습니다. */
async function readLiveCache(ids) {
  const data = await chrome.storage.session.get(STORAGE_KEYS.LIVE_CACHE);
  const cache = data[STORAGE_KEYS.LIVE_CACHE] || {};
  const now = Date.now();
  const validIds = ids.filter((id) => cache[id] && now - cache[id].checkedAt < LIVE_CACHE_TTL_MS);
  return Object.fromEntries(validIds.map((id) => [id, cache[id]]));
}

/** 방송 상태 캐시를 세션 저장소에 기록합니다. */
async function writeLiveCache(statuses) {
  if (!Object.keys(statuses).length) return;
  const data = await chrome.storage.session.get(STORAGE_KEYS.LIVE_CACHE);
  const cache = { ...(data[STORAGE_KEYS.LIVE_CACHE] || {}), ...statuses };
  await chrome.storage.session.set({ [STORAGE_KEYS.LIVE_CACHE]: cache });
}

/* ---------------------------------------------------------
 * 외부 API ②: Gemini 자동 태깅 (+ 키가 없을 때 규칙 기반 태깅)
 * --------------------------------------------------------- */

const TAG_RULES = [
  { tag: '#합방', pattern: /합방|콜라보|합동|같이|with|w\//i },
  { tag: '#대회중계', pattern: /대회|리그|LCK|VCT|결승|토너먼트|챔피언스|중계|예선|본선|cup|컵/i },
  { tag: '#저스트채팅', pattern: /저챗|잡담|토크|talk|just\s?chatting/i },
  { tag: '#음악', pattern: /노래|음악|music|커버|싱잉/i },
  { tag: '#스포츠', pattern: /축구|야구|농구|배구|스포츠/i },
];

/** 히스토리 항목에 대한 해시태그를 생성하고 저장합니다. */
async function generateTags(entryId) {
  const history = await getHistory();
  const entry = history.find((item) => item.id === entryId);
  if (!entry) return { ok: false, error: '해당 기록을 찾을 수 없습니다' };
  const live = await fetchLiveStatus(entry.channels.map((channel) => channel.id));
  const statuses = live.ok ? live.statuses : {};
  const settings = await getSettings();
  const result = await buildTags(entry, statuses, settings);
  await saveEntryTags(entryId, result, statuses);
  return { ok: true, ...result };
}

/** Gemini 키가 있으면 AI 태그를, 없거나 실패하면 규칙 기반 태그를 만듭니다. */
async function buildTags(entry, statuses, settings) {
  if (!settings.geminiApiKey) {
    return { tags: ruleBasedTags(entry, statuses), source: 'rule', warning: 'Gemini API 키가 없어 규칙 기반 태그를 생성했습니다' };
  }
  try {
    const tags = await requestGeminiTags(buildTagPrompt(entry, statuses), settings);
    return { tags, source: 'gemini' };
  } catch (error) {
    const warning = `AI 태그 생성에 실패해 규칙 기반 태그를 사용했습니다 (${error.message})`;
    return { tags: ruleBasedTags(entry, statuses), source: 'rule', warning };
  }
}

/** 생성된 태그와 당시 방송 제목을 히스토리 항목에 저장합니다. */
async function saveEntryTags(entryId, result, statuses) {
  const history = await getHistory();
  const entry = history.find((item) => item.id === entryId);
  if (!entry) return;
  entry.tags = result.tags;
  entry.tagSource = result.source;
  entry.taggedAt = Date.now();
  entry.titles = Object.fromEntries(entry.channels.map((channel) => [channel.id, statuses[channel.id]?.title || '']));
  await saveHistory(history);
}

/** Gemini에 보낼 프롬프트를 만듭니다. */
function buildTagPrompt(entry, statuses) {
  const lines = entry.channels.map((channel) => {
    const status = statuses[channel.id] || {};
    const title = status.title || entry.titles?.[channel.id] || '(정보 없음)';
    return `- 채널: ${status.name || channel.name} / 방송 제목: ${title} / 카테고리: ${status.category || '(정보 없음)'}`;
  });
  return [
    '다음은 사용자가 치지직에서 멀티뷰로 함께 시청한 방송 목록입니다.',
    ...lines,
    '이 방송 조합의 공통 주제를 나타내는 한국어 해시태그를 2~4개 만들어 주세요.',
    '예시: #합방, #대회중계, #게임이름, #저스트채팅',
    '반드시 JSON 문자열 배열로만 응답하세요. 예: ["#합방", "#발로란트"]',
  ].join('\n');
}

/** 'models/' 접두사를 제거한 모델 이름을 반환합니다. */
function normalizeModelName(name) {
  return String(name || '').trim().replace(/^models\//, '');
}

/** Gemini generateContent를 호출해 텍스트 응답을 받습니다. */
async function callGemini(model, prompt, apiKey) {
  const response = await fetch(`${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
    }),
  });
  if (!response.ok) {
    const error = new Error(`Gemini API 요청 실패 (HTTP ${response.status})`);
    error.status = response.status;
    throw error;
  }
  const json = await response.json();
  const parts = json.candidates?.[0]?.content?.parts || [];
  return parts.map((part) => part.text || '').join('');
}

/** 설정된 모델로 태그를 요청하고, 모델이 없으면(404) 사용 가능한 모델로 재시도합니다. */
async function requestGeminiTags(prompt, settings) {
  const model = normalizeModelName(settings.geminiModel) || DEFAULT_GEMINI_MODEL;
  try {
    return parseTags(await callGemini(model, prompt, settings.geminiApiKey));
  } catch (error) {
    if (error.status !== 404) throw error;
    const fallback = await findAvailableGeminiModel(settings.geminiApiKey);
    if (!fallback) throw error;
    return parseTags(await callGemini(fallback, prompt, settings.geminiApiKey));
  }
}

/** ListModels로 텍스트 생성이 가능한 Flash 계열 모델을 찾습니다. */
async function findAvailableGeminiModel(apiKey) {
  const response = await fetch(`${GEMINI_API_BASE}/models?pageSize=100`, { headers: { 'x-goog-api-key': apiKey } });
  if (!response.ok) throw new Error(`Gemini 모델 목록 조회 실패 (HTTP ${response.status})`);
  const json = await response.json();
  const models = (json.models || []).filter((model) => model.supportedGenerationMethods?.includes('generateContent'));
  const flash = models.find((model) => /flash/i.test(model.name) && !/image|tts|audio|live|preview|exp/i.test(model.name));
  const picked = flash || models[0];
  return picked ? normalizeModelName(picked.name) : null;
}

/** AI 응답 텍스트에서 해시태그 배열을 추출합니다. */
function parseTags(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    parsed = text.match(/#[^\s#",\]]+/g) || [];
  }
  const list = Array.isArray(parsed) ? parsed : (parsed?.tags || []);
  const tags = normalizeTags(list);
  if (!tags.length) throw new Error('AI 응답에서 태그를 찾지 못했습니다');
  return tags;
}

/** 태그 형식을 '#단어'로 통일하고 중복을 제거합니다. (최대 5개) */
function normalizeTags(list) {
  const unique = new Set();
  list.forEach((item) => {
    const word = String(item).replace(/^#+/, '').replace(/\s+/g, '').slice(0, 20);
    if (word) unique.add(`#${word}`);
  });
  return [...unique].slice(0, 5);
}

/** API 키 없이도 동작하는 키워드 규칙 기반 태그 생성 */
function ruleBasedTags(entry, statuses) {
  const infos = entry.channels.map((channel) => ({
    ...(statuses[channel.id] || {}),
    title: statuses[channel.id]?.title || entry.titles?.[channel.id] || '',
  }));
  const text = infos.map((info) => `${info.title} ${info.category || ''}`).join(' ');
  const tags = TAG_RULES.filter((rule) => rule.pattern.test(text)).map((rule) => rule.tag);
  const categories = infos.map((info) => info.category).filter(Boolean);
  const shared = categories.find((category) => categories.filter((item) => item === category).length >= 2);
  if (shared) tags.push(`#${shared}`);
  if (entry.channels.length >= 3) tags.push('#단체시청');
  if (!tags.length) tags.push('#멀티뷰');
  return normalizeTags(tags);
}

/* ---------------------------------------------------------
 * 설정 화면의 연결 테스트
 * --------------------------------------------------------- */

/** 치지직·Gemini API 연결 상태를 점검합니다. */
async function testConnections() {
  const settings = await getSettings();
  const [chzzk, gemini] = await Promise.all([testChzzk(settings), testGemini(settings)]);
  return { ok: true, results: [chzzk, gemini] };
}

/** 치지직 Open API 키를 점검합니다. */
async function testChzzk(settings) {
  if (!hasOpenApiKeys(settings)) return '치지직 Open API: 키가 입력되지 않았습니다';
  try {
    await openApiFetch('/open/v1/lives?size=1', settings);
    return '치지직 Open API: 연결 성공 ✅';
  } catch (error) {
    return `치지직 Open API: ${error.message}`;
  }
}

/** Gemini API 키를 점검합니다. */
async function testGemini(settings) {
  if (!settings.geminiApiKey) return 'Gemini API: 키가 없어 규칙 기반 태그를 사용합니다';
  try {
    const model = await findAvailableGeminiModel(settings.geminiApiKey);
    return model ? `Gemini API: 연결 성공 ✅ (사용 가능 모델 예: ${model})` : 'Gemini API: 사용 가능한 모델이 없습니다';
  } catch (error) {
    return `Gemini API: ${error.message}`;
  }
}
