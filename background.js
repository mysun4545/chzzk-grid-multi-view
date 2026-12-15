'use strict';

/* =========================================================
 * 치즈한판 background.js (Service Worker)
 * - 시청 히스토리 저장 / 멀티뷰 복원 / 탭 열기
 * - 외부 API: 치지직 Open API(방송 상태·채널 정보), Google Gemini(자동 태깅)
 * ========================================================= */

// 개인용 키 파일(config.js)을 불러옵니다. 파일이 없으면 설정 화면 값만 사용합니다.
try {
  importScripts('config.js');
} catch (error) {
  console.info('[치즈한판] config.js가 없어 설정 화면의 값을 사용합니다.');
}
importScripts('achievements.js'); // 🏆 업적 목록 (대시보드 · 사이드 패널과 같이 씀)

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
const LIVE_LIST_CACHE_KEY = 'liveListCache';
const LIVE_THUMBNAIL_SIZE = '480';
const CATEGORY_SEARCH_SIZE = 20;
const DASHBOARD_TABS = ['live', 'highlights', 'report', 'explore', 'backup'];
const CHANNEL_ALERTS_KEY = 'channelAlerts';
const CHANNEL_NOTIFIED_KEY = 'notifiedChannels';
const CHANNEL_NOTIFICATION_PREFIX = 'chzzk-grid-channel-';
const MAX_CHANNEL_ALERTS = 50;
const BACKUP_APP_ID = 'chzzk-grid';
const BACKUP_VERSION = 1;
const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const BACKUP_PREFERENCES = {
  chatWidth: (value) => Number.isFinite(value) && value >= 200 && value <= 1000,
  chatMode: (value) => ['side', 'cell', 'off'].includes(value),
  audioMode: (value) => ['solo', 'mix'].includes(value),
  hypeAutoAudio: (value) => typeof value === 'boolean',
  hypeMode: (value) => ['on', 'auto', 'off'].includes(value),
  thermoVisible: (value) => typeof value === 'boolean',
  gridTrackSizes: isValidTrackSizes,
};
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
    .catch((error) => console.warn('[치즈한판] 사이드 패널 설정 실패:', error.message));
}

/** 치지직 링크 우클릭 메뉴를 등록합니다. */
function setupContextMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: '치즈한판 멀티뷰에 추가',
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

chrome.runtime.onInstalled.addListener((details) => {
  setupSidePanel();
  setupContextMenu();
  setupComboAlarm();
  // 👋 처음 설치했을 때만 사용법 안내 페이지를 엽니다
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
});
chrome.runtime.onStartup.addListener(() => {
  setupSidePanel();
  setupComboAlarm();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === COMBO_ALARM_NAME) runLiveAlarm().catch((error) => console.warn('[치즈한판] 방송 확인 실패:', error.message));
});
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'toggle-panel-window') handlePanelShortcut(tab);
});
chrome.notifications.onClicked.addListener((notificationId) => {
  const handler = notificationId.startsWith(KEYWORD_NOTIFICATION_PREFIX) ? focusKeywordTab
    : notificationId.startsWith(CHANNEL_NOTIFICATION_PREFIX) ? openChannelFromNotification
      : openComboFromNotification;
  handler(notificationId).catch((error) => console.warn('[치즈한판] 알림 처리 실패:', error.message));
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
    console.warn('[치즈한판] 페이지에 채널을 추가할 수 없습니다. 페이지를 새로고침해 주세요:', error.message);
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
  FETCH_LIVE_PREVIEW: (message) => fetchLivePreview(message.channelId),
  FETCH_WEATHER: (message) => fetchWeather(message.latitude, message.longitude),
  GENERATE_TAGS: (message) => generateTags(message.entryId),
  TEST_CONNECTIONS: () => testConnections(),
  SAVE_THUMBNAIL: (message) => saveHistoryThumbnail(message.channelIds, message.dataUrl),
  TEST_COMBO_NOTIFICATION: () => sendTestComboNotification(),
  SAVE_HIGHLIGHT: (message) => saveHighlight(message.highlight),
  WATCH_TICK: (message) => recordWatchMinute(message.channels),
  KEYWORD_NOTIFY: (message, sender) => showKeywordNotification(message, sender),
  FETCH_LIVE_LIST: (message) => fetchLiveList(message.force),
  SEARCH_CATEGORIES: (message) => searchCategories(message.query),
  OPEN_DASHBOARD: (message) => openDashboard(message.tab),
  SHOW_FLOAT_PANEL: () => showFloatPanel(),
  GET_FLOAT_TOKEN: (message, sender) => issueFloatToken(sender),
  CHECK_FLOAT_TOKEN: (message, sender) => checkFloatToken(message.token, sender),
  SAVE_FAVORITE_COMBO: (message) => saveFavoriteCombo(message.channels, message.title),
  SET_CHANNEL_ALERT: (message) => setChannelAlert(message.channel, message.enabled),
  EXPORT_BACKUP: (message) => exportBackup(message.includeHighlights),
  IMPORT_BACKUP: (message) => importBackup(message.backup, message.mode),
  GET_APP_CONFIG: () => getAppConfig(),
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = MESSAGE_HANDLERS[message?.type];
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(message, sender))
    .then((result) => sendResponse(result ?? { ok: true }))
    .catch((error) => sendResponse({ ok: false, error: error.message || '알 수 없는 오류가 났어요' }));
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
  if (channels.length < 2) return { ok: false, error: '두 채널 이상이어야 기록돼요' };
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
  const saved = pruneHistory(history);
  await saveHistory(saved);
  return { ok: true, unlocked: await updateHistoryAchievements(saved) };
}

/** 대시보드에서 고른 조합을 이름과 함께 즐겨찾기로 저장합니다. (같은 조합이 있으면 이름·순서만 바꿈) */
async function saveFavoriteCombo(rawChannels, rawTitle) {
  const channels = sanitizeChannels(rawChannels);
  if (channels.length < 2) return { ok: false, error: '두 채널 이상이어야 즐겨찾기 돼요' };
  const title = cleanName(rawTitle);
  const history = await getHistory();
  const comboKey = buildComboKey(channels);
  const existing = history.find((entry) => entry.comboKey === comboKey);
  if (existing) {
    Object.assign(existing, { channels: mergeChannelInfo(existing.channels, channels), favorite: true, title });
  } else {
    history.push({ ...createHistoryEntry(channels, '', comboKey, Date.now()), favorite: true, title, viewCount: 0 });
  }
  const saved = pruneHistory(history);
  await saveHistory(saved);
  return { ok: true, updated: Boolean(existing), unlocked: await updateHistoryAchievements(saved) };
}

/** 📸 인증샷 썸네일을 같은 채널 조합의 히스토리 항목에 저장합니다. */
async function saveHistoryThumbnail(rawIds, dataUrl) {
  const ids = sanitizeIds(rawIds);
  if (ids.length < 2) return { ok: false, error: '썸네일은 두 채널 이상 조합에만 저장돼요' };
  const validImage = typeof dataUrl === 'string' && dataUrl.startsWith('data:image/jpeg;base64,');
  if (!validImage || dataUrl.length > MAX_THUMBNAIL_LENGTH) return { ok: false, error: '썸네일 형식이 이상해요' };
  const history = await getHistory();
  const comboKey = [...ids].sort().join('+');
  const entry = history.find((item) => item.comboKey === comboKey);
  if (!entry) return { ok: false, error: '히스토리에 이 조합이 없어요' };
  Object.assign(entry, { thumbnail: dataUrl, thumbnailAt: Date.now() });
  await saveHistory(history);
  return { ok: true };
}

/* ---------------------------------------------------------
 * 🔔 합방 조합 알림 (chrome.alarms + chrome.notifications)
 * - 즐겨찾기 조합의 멤버가 모두 방송 중이 되면 한 번 알립니다.
 * --------------------------------------------------------- */

/** (3분마다) 즐겨찾기 조합 · 🔔 알림 채널의 방송 상태를 한 번에 조회해 알림을 띄웁니다. */
async function runLiveAlarm() {
  const favorites = (await getHistory()).filter((entry) => entry.favorite && entry.channels?.length >= 2);
  const alerts = await getChannelAlerts();
  const ids = [...new Set([...favorites.flatMap((entry) => entry.channels.map((channel) => channel.id)), ...Object.keys(alerts)])];
  if (!ids.length) return;
  const result = await fetchLiveStatus(ids);
  if (!result.ok) return;
  await checkFavoriteCombos(favorites, result.statuses);
  await checkChannelAlerts(alerts, result.statuses);
}

/** 즐겨찾기 조합의 멤버가 모두 방송 중이면 (한 번만) 알림을 띄웁니다. */
async function checkFavoriteCombos(favorites, statuses) {
  if (!favorites.length) return;
  const result = { statuses };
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
    title: isTest ? '[미리보기] 합방 조합이 모두 켜졌어요!' : '합방 조합이 모두 켜졌어요!',
    message: entry.channels.map((channel) => channel.name).join(' × '),
    contextMessage: '누르면 멀티뷰로 열려요',
    priority: 2,
  });
}

/** 알림을 누르면 해당 조합을 멀티뷰로 복원하고 브라우저 창을 앞으로 가져옵니다. */
async function openComboFromNotification(notificationId) {
  if (!notificationId.startsWith(COMBO_NOTIFICATION_PREFIX)) return;
  console.info('[치즈한판] 알림 클릭:', notificationId);
  chrome.notifications.clear(notificationId);
  const entryId = notificationId.slice(COMBO_NOTIFICATION_PREFIX.length);
  const entry = (await getHistory()).find((item) => item.id === entryId);
  if (!entry) {
    console.warn('[치즈한판] 알림의 조합을 히스토리에서 찾을 수 없습니다:', entryId);
    return;
  }
  const browserWindow = await chrome.windows.getLastFocused();
  if (browserWindow?.id) await chrome.windows.update(browserWindow.id, { focused: true });
  const result = await restoreMultiview(entry.channels);
  console.info('[치즈한판] 알림 → 멀티뷰 복원 결과:', result);
}

/** [시연용] 첫 번째 즐겨찾기 조합으로 알림을 미리 띄웁니다. */
async function sendTestComboNotification() {
  const entry = (await getHistory()).find((item) => item.favorite && item.channels?.length >= 2);
  if (!entry) return { ok: false, error: '즐겨찾기가 없어요. 히스토리에서 ☆부터 눌러 주세요' };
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
    title: `${name} 채팅에 '${keyword}'`,
    message: text || '채팅에 나왔어요',
    contextMessage: '누르면 멀티뷰 탭으로 가요',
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
  const unlocked = await updateAchievements((record) => applyWatchAchievementStats(record, channels, log, now));
  return { ok: true, unlocked };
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
 * 🏆 시청 업적 배지 (목록은 achievements.js)
 * --------------------------------------------------------- */

/** 업적 숫자를 고치고(update), 새로 달성한 업적을 기록해 돌려줍니다. → [{ id, name, desc }] */
async function updateAchievements(update) {
  try {
    const data = await chrome.storage.local.get(ACHIEVEMENT_STORAGE_KEY);
    const record = normalizeAchievementRecord(data[ACHIEVEMENT_STORAGE_KEY]);
    update(record);
    const fresh = findNewAchievements(record);
    fresh.forEach((achievement) => { record.unlocked[achievement.id] = Date.now(); });
    await chrome.storage.local.set({ [ACHIEVEMENT_STORAGE_KEY]: record });
    return fresh.map(({ id, name, desc }) => ({ id, name, desc }));
  } catch (error) {
    console.warn('[치즈한판] 업적을 저장하지 못했습니다:', error.message);
    return [];
  }
}

/** 숫자를 더 큰 값으로만 올립니다. (기록을 지워도 업적 진행이 줄지 않게) */
function raiseStat(stats, name, value) {
  stats[name] = Math.max(Number(stats[name]) || 0, Number(value) || 0);
}

function addStat(stats, name, value = 1) {
  stats[name] = (Number(stats[name]) || 0) + value;
}

/** 처음 한 번: 업적 기능 전에 쌓인 시청 기록(최근 60일)으로 시작 숫자를 채웁니다. */
function seedWatchStats(stats, log) {
  const days = Object.values(log.days);
  const sumHours = (from, to) => days.reduce((sum, day) => sum + (day.hours || []).slice(from, to).reduce((a, b) => a + b, 0), 0);
  stats.totalMinutes = days.reduce((sum, day) => sum + (day.minutes || 0), 0);
  stats.nightMinutes = sumHours(2, 5);
  stats.morningMinutes = sumHours(6, 9);
  stats.bestDayMinutes = Math.max(0, ...days.map((day) => day.minutes || 0));
}

/** 오늘부터 거꾸로 며칠 연속으로 봤는지 셉니다. */
function countWatchStreak(log, now) {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let streak = 0;
  while (log.days[toDayKey(date)]) {
    streak += 1;
    date.setDate(date.getDate() - 1);
  }
  return streak;
}

function sumChannelMinutes(log, channelId) {
  return Object.values(log.days).reduce((sum, day) => sum + (day.channels?.[channelId]?.minutes || 0), 0);
}

/** 1분 시청마다 업적 숫자를 올립니다. */
function applyWatchAchievementStats(record, channels, log, now) {
  const { stats } = record;
  const hour = now.getHours();
  if (stats.totalMinutes === undefined) {
    seedWatchStats(stats, log); // 이번 1분도 이미 기록에 들어 있음
  } else {
    addStat(stats, 'totalMinutes');
    if (hour >= 2 && hour < 5) addStat(stats, 'nightMinutes');
    if (hour >= 6 && hour < 9) addStat(stats, 'morningMinutes');
  }
  raiseStat(stats, 'maxSplit', channels.length);
  raiseStat(stats, 'bestDayMinutes', log.days[toDayKey(now)]?.minutes || 0);
  raiseStat(stats, 'bestStreak', countWatchStreak(log, now));
  channels.forEach((channel) => {
    if (record.channelIds.length < 500 && !record.channelIds.includes(channel.id)) record.channelIds.push(channel.id);
  });
  raiseStat(stats, 'channelCount', record.channelIds.length);
  raiseStat(stats, 'bestChannelMinutes', Math.max(0, ...channels.map((channel) => sumChannelMinutes(log, channel.id))));
}

// 사이드 패널에서 별(즐겨찾기)을 누르는 등 히스토리가 직접 바뀌어도 업적을 확인합니다.
chrome.storage.onChanged.addListener((changes, areaName) => {
  const next = changes[STORAGE_KEYS.HISTORY]?.newValue;
  if (areaName === 'local' && Array.isArray(next)) updateHistoryAchievements(next);
});

/** 히스토리가 바뀌면 조합 수 · 즐겨찾기 수 업적을 확인합니다. */
function updateHistoryAchievements(history) {
  return updateAchievements((record) => {
    raiseStat(record.stats, 'comboCount', history.length);
    raiseStat(record.stats, 'favoriteCount', history.filter((entry) => entry.favorite).length);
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
  if (!highlight) return { ok: false, error: '하이라이트 형식이 이상해요' };
  const data = await chrome.storage.local.get(HIGHLIGHTS_KEY);
  const list = Array.isArray(data[HIGHLIGHTS_KEY]) ? data[HIGHLIGHTS_KEY] : [];
  const next = [highlight, ...list].slice(0, MAX_HIGHLIGHTS);
  await chrome.storage.local.set({ [HIGHLIGHTS_KEY]: next });
  const unlocked = await updateAchievements((record) => raiseStat(record.stats, 'highlightCount', next.length));
  return { ok: true, unlocked };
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
  if (!channels.length) return { ok: false, error: '열 채널이 없어요' };
  // 패널을 따로 띄운 창에서 눌러도 일반 크롬 창의 탭을 기준으로 합니다
  const windowId = await getNormalWindowId();
  const [tab] = await chrome.tabs.query(windowId == null ? { active: true, lastFocusedWindow: true } : { active: true, windowId });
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
  const tab = await createNormalTab({ url });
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

/** 마지막으로 쓴 일반 크롬 창의 ID를 찾습니다. (패널을 띄운 작은 창에는 탭을 열 수 없음) */
async function getNormalWindowId() {
  try {
    const browserWindow = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    return browserWindow?.id;
  } catch (error) {
    return undefined;
  }
}

/** 일반 크롬 창에 새 탭을 엽니다. (앞으로 보낼 탭이면 그 창도 앞으로) */
async function createNormalTab(properties) {
  const windowId = await getNormalWindowId();
  if (windowId == null) return chrome.tabs.create(properties);
  if (properties.active !== false) await chrome.windows.update(windowId, { focused: true });
  return chrome.tabs.create({ ...properties, windowId });
}

/** 채널들을 새 탭으로 엽니다. (프레임 삽입이 막혔을 때의 대체 동작) */
async function openChannelTabs(rawIds) {
  const ids = sanitizeIds(rawIds).slice(0, MAX_GRID_CHANNELS);
  for (const [index, id] of ids.entries()) {
    await createNormalTab({ url: CHZZK_LIVE_URL + id, active: index === 0 });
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

/** config.js 내용 (파일이 없으면 빈 값) */
function readAppConfig() {
  return typeof APP_CONFIG === 'object' && APP_CONFIG ? APP_CONFIG : {};
}

/** config.js에 값이 적혀 있는 항목만 설정 형식으로 바꿔 반환합니다. */
function readFileConfig() {
  const config = readAppConfig();
  const mapped = {
    chzzkClientId: config.CHZZK_CLIENT_ID,
    chzzkClientSecret: config.CHZZK_CLIENT_SECRET,
    geminiApiKey: config.GEMINI_API_KEY,
    geminiModel: config.GEMINI_MODEL,
    useWebEndpoint: config.USE_WEB_ENDPOINT || undefined,
  };
  return Object.fromEntries(Object.entries(mapped).filter(([, value]) => value));
}

/** 사이드 패널 · 대시보드가 물어보는 설정: 설정 탭을 보일지, 치지직 키(또는 웹 엔드포인트)가 있는지 */
async function getAppConfig() {
  const settings = await getSettings();
  return {
    ok: true,
    showSettingsTab: readAppConfig().SHOW_SETTINGS_TAB !== false,
    hasLiveSource: hasOpenApiKeys(settings) || Boolean(settings.useWebEndpoint),
  };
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
    return { ok: false, code: 'NO_SOURCE', error: '치지직 Open API 키가 있어야 방송 상태가 보여요' };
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
    openedAt: parseOpenDate(live.openDate),
  };
}

/** 방송 시작 시간(openDate)을 밀리초로 바꿉니다. 시간대가 없으면 한국 시간으로 봅니다. (모르면 0) */
function parseOpenDate(value) {
  const text = String(value || '').trim();
  if (!text) return 0;
  const isoText = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(text) ? `${text.replace(' ', 'T')}+09:00` : text;
  const time = Date.parse(isoText);
  return Number.isFinite(time) && time > 0 && time <= Date.now() + 60 * 1000 ? time : 0;
}

/** (선택) 치지직 웹 공개 엔드포인트로 남은 채널의 상태를 확인합니다. */
async function applyWebStatuses(ids, statuses, warnings) {
  const results = await Promise.allSettled(ids.map((id) => fetchWebLiveStatus(id)));
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') assignDefined(statuses[ids[index]], result.value);
    else warnings.push(result.reason?.message || '공개 엔드포인트 조회 실패');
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
    openedAt: parseOpenDate(content.openDate),
  };
}

/** 방송 미리보기(썸네일 · 제목)를 가져옵니다. 치지직 웹 공개 엔드포인트 사용 (비공식) */
async function fetchLivePreview(channelId) {
  const id = String(channelId || '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(id)) return { ok: false, error: '채널 ID가 이상해요' };
  try {
    const response = await fetch(`${WEB_API_BASE}/service/v3/channels/${id}/live-detail`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const content = (await response.json()).content || {};
    if (content.status !== 'OPEN') return { ok: true, live: false };
    const image = String(content.liveImageUrl || '').replace('{type}', '480');
    const profile = String(content.channel?.channelImageUrl || '');
    return {
      ok: true,
      live: true,
      image: image.startsWith('https://') ? image : '',
      name: content.channel?.channelName || '',
      profile: profile.startsWith('https://') ? profile : '',
      stream: await pickPreviewStream(content.livePlaybackJson),
      adult: Boolean(content.adult),
      title: content.liveTitle || '',
      viewers: content.concurrentUserCount || 0,
      category: content.liveCategoryValue || '',
    };
  } catch (error) {
    return { ok: false, error: `미리보기를 못 불러왔어요 (${error.message})` };
  }
}

const PREVIEW_STREAM_HEIGHTS = [360, 480, 144]; // 미리보기는 작은 화면이라 가벼운 화질부터

/**
 * 미리보기용 방송 영상 주소(HLS)를 고릅니다. (비공식 · 치지직 플레이어를 거치지 않아 광고 없음)
 * 방송 정보의 livePlaybackJson → 화질 목록(m3u8)에서 360p 주소를 찾습니다. 못 찾으면 빈 문자열.
 */
async function pickPreviewStream(playbackJson) {
  try {
    const media = JSON.parse(playbackJson || '{}').media || [];
    const hls = media.find((item) => item.mediaId === 'HLS') || media.find((item) => item.protocol === 'HLS');
    if (!hls?.path?.startsWith('https://')) return '';
    const response = await fetch(hls.path);
    if (!response.ok) return hls.path;
    return pickStreamVariant(await response.text(), hls.path) || hls.path;
  } catch (error) {
    return '';
  }
}

/** 화질 목록(m3u8)에서 원하는 높이의 화질 주소를 찾아 전체 주소로 바꿉니다. */
function pickStreamVariant(playlist, baseUrl) {
  const lines = playlist.split('\n').map((line) => line.trim());
  const variants = [];
  lines.forEach((line, index) => {
    const height = Number(line.match(/^#EXT-X-STREAM-INF:.*RESOLUTION=\d+x(\d+)/)?.[1]);
    const uri = lines[index + 1];
    if (height && uri && !uri.startsWith('#')) variants.push({ height, uri });
  });
  const picked = PREVIEW_STREAM_HEIGHTS.map((height) => variants.find((item) => item.height === height)).find(Boolean);
  if (!picked) return '';
  const url = new URL(picked.uri, baseUrl).href;
  return url.startsWith('https://') ? url : '';
}

/* ---------------------------------------------------------
 * 날씨 (Open-Meteo · 무료 · 키 없음) → 대시보드 눈 내리기
 * --------------------------------------------------------- */

const WEATHER_API_BASE = 'https://api.open-meteo.com/v1/forecast';
const SNOW_WEATHER_CODES = [71, 73, 75, 77, 85, 86]; // 세계기상기구(WMO) 날씨 코드: 눈 · 싸락눈 · 소낙눈

/** 위도·경도로 지금 날씨를 가져와 눈이 오는지 알려 줍니다. */
async function fetchWeather(latitude, longitude) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return { ok: false, error: '위치 값이 이상해요' };
  }
  try {
    const query = `latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=temperature_2m,weather_code,snowfall&timezone=Asia%2FSeoul`;
    const response = await fetch(`${WEATHER_API_BASE}?${query}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const current = (await response.json()).current || {};
    const code = Number(current.weather_code);
    return {
      ok: true,
      code,
      temperature: Number(current.temperature_2m),
      snowing: SNOW_WEATHER_CODES.includes(code) || Number(current.snowfall) > 0,
    };
  } catch (error) {
    return { ok: false, error: `날씨 정보를 불러올 수 없어요 (${error.message})` };
  }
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
 * 외부 API ①-2: 🖥️ 대시보드용 라이브 목록 · 카테고리 검색
 * --------------------------------------------------------- */

/** 지금 방송 중인 라이브 목록(시청자 많은 순 상위 300개)을 가져옵니다. (1분 캐시) */
async function fetchLiveList(force = false) {
  const settings = await getSettings();
  if (!hasOpenApiKeys(settings)) {
    return { ok: false, code: 'NO_KEY', error: '치지직 Open API 키가 없어서 라이브 목록을 못 불러와요' };
  }
  if (!force) {
    const data = await chrome.storage.session.get(LIVE_LIST_CACHE_KEY);
    const cached = data[LIVE_LIST_CACHE_KEY];
    if (cached && Date.now() - cached.fetchedAt < LIVE_CACHE_TTL_MS) return { ok: true, ...cached };
  }
  const lives = await collectLives(settings);
  const result = { lives, fetchedAt: Date.now() };
  await chrome.storage.session.set({ [LIVE_LIST_CACHE_KEY]: result });
  return { ok: true, ...result };
}

/** GET /open/v1/lives 를 다음 페이지가 없을 때까지(최대 15쪽) 차례로 불러옵니다. */
async function collectLives(settings) {
  const lives = [];
  const seen = new Set();
  let next = '';
  for (let page = 0; page < MAX_LIVE_SCAN_PAGES; page += 1) {
    const query = `size=${LIVE_PAGE_SIZE}${next ? `&next=${encodeURIComponent(next)}` : ''}`;
    const content = await openApiFetch(`/open/v1/lives?${query}`, settings);
    (content.data || []).forEach((raw) => {
      const live = toDashboardLive(raw);
      if (!live || seen.has(live.id)) return;
      seen.add(live.id);
      lives.push(live);
    });
    next = content.page?.next || '';
    if (!next) break;
  }
  return lives;
}

/** 라이브 응답 하나를 대시보드 카드용 형식으로 바꿉니다. (형식이 이상하면 null) */
function toDashboardLive(live) {
  const id = String(live?.channelId || '').toLowerCase();
  if (!CHANNEL_ID_PATTERN.test(id)) return null;
  return {
    ...toLiveInfo(live),
    id,
    name: cleanName(live.channelName) || '알 수 없는 채널',
    image: toHttpsUrl(live.channelImageUrl),
    thumbnail: toHttpsUrl(String(live.liveThumbnailImageUrl || '').replace('{type}', LIVE_THUMBNAIL_SIZE)),
    categoryId: String(live.liveCategory || ''),
    categoryType: String(live.categoryType || ''),
    tags: Array.isArray(live.tags) ? live.tags.filter((tag) => typeof tag === 'string').slice(0, 5) : [],
    adult: Boolean(live.adult),
  };
}

/** https 주소만 통과시킵니다. (그 외에는 빈 문자열) */
function toHttpsUrl(value) {
  return typeof value === 'string' && value.startsWith('https://') ? value : '';
}

/** GET /open/v1/categories/search : 카테고리(게임 등)를 이름으로 검색합니다. */
async function searchCategories(rawQuery) {
  const query = typeof rawQuery === 'string' ? rawQuery.trim().slice(0, 30) : '';
  if (!query) return { ok: false, error: '검색어를 넣어 주세요' };
  const settings = await getSettings();
  if (!hasOpenApiKeys(settings)) {
    return { ok: false, code: 'NO_KEY', error: '치지직 Open API 키가 없어서 검색이 안 돼요' };
  }
  const content = await openApiFetch(`/open/v1/categories/search?query=${encodeURIComponent(query)}&size=${CATEGORY_SEARCH_SIZE}`, settings);
  const categories = (content.data || [])
    .filter((item) => item?.categoryId)
    .map((item) => ({
      id: String(item.categoryId),
      name: cleanName(item.categoryValue) || String(item.categoryId),
      type: String(item.categoryType || ''),
      poster: toHttpsUrl(item.posterImageUrl),
    }));
  return { ok: true, categories };
}

/** 사이드 패널 등에서 대시보드 페이지를 새 탭으로 엽니다. (이미 열려 있으면 그 탭으로 이동) */
async function openDashboard(rawTab) {
  const tab = DASHBOARD_TABS.includes(rawTab) ? rawTab : 'live';
  const baseUrl = chrome.runtime.getURL('dashboard.html');
  // chrome-extension:// 주소는 tabs.query의 url 패턴으로 찾을 수 없어 직접 비교합니다
  const existing = (await chrome.tabs.query({})).find((item) => item.url?.startsWith(baseUrl));
  const url = `${baseUrl}#${tab}`;
  if (existing?.id) {
    await chrome.tabs.update(existing.id, { url, active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await createNormalTab({ url });
  }
  return { ok: true };
}

/* ---------------------------------------------------------
 * 🪟 화면 위 미니 패널 (띄우는 일은 float-panel.js가, 여기서는 탭에 요청 · 다른 사이트엔 넣어 주기)
 * --------------------------------------------------------- */

const FLOAT_TOKENS_KEY = 'floatPanelTokens';
const MAX_FLOAT_TOKENS = 50;
// 크롬이 확장 프로그램을 끼워 넣지 못하게 막아 둔 주소 (이곳에선 사이드 패널을 대신 엶)
const BLOCKED_PAGE_PATTERN = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/;

/** 치지직 탭인지 확인합니다. */
function isChzzkTab(tab) {
  return Boolean(tab?.id && tab.url?.startsWith(`${CHZZK_ORIGIN}/`));
}

/** 미니 패널을 끼워 넣을 수 있는 일반 웹페이지인지 확인합니다. (chrome:// · 웹 스토어 등은 불가) */
function isInjectableTab(tab) {
  return Boolean(tab?.id && /^https?:\/\//.test(tab.url || '') && !BLOCKED_PAGE_PATTERN.test(tab.url));
}

/**
 * 미니 패널 확인표를 새로 만들어 줍니다. (float-panel.js가 패널을 띄울 때 요청)
 * 안쪽 화면(sidepanel.html)은 이 확인표가 있어야 내용을 보여 줘서, 다른 사이트가 몰래 넣은 패널은 비어 보입니다.
 */
async function issueFloatToken(sender) {
  if (!sender?.tab) return { ok: false };
  const token = crypto.randomUUID();
  const data = await chrome.storage.session.get(FLOAT_TOKENS_KEY);
  const tokens = Array.isArray(data[FLOAT_TOKENS_KEY]) ? data[FLOAT_TOKENS_KEY] : [];
  await chrome.storage.session.set({ [FLOAT_TOKENS_KEY]: [...tokens, token].slice(-MAX_FLOAT_TOKENS) });
  return { ok: true, token };
}

/** 미니 패널 안쪽 화면이 보낸 확인표가 진짜인지 확인합니다. */
async function checkFloatToken(token, sender) {
  if (typeof token !== 'string' || !sender?.url?.startsWith(chrome.runtime.getURL(''))) return { ok: false };
  const data = await chrome.storage.session.get(FLOAT_TOKENS_KEY);
  const tokens = Array.isArray(data[FLOAT_TOKENS_KEY]) ? data[FLOAT_TOKENS_KEY] : [];
  return { ok: tokens.includes(token) };
}

/** 치지직이 아닌 탭에 미니 패널(float-panel.js + styles.css)을 넣고 켜고 끕니다. (Alt+Q로 받은 그 탭 권한 사용) */
async function injectFloatPanel(tab) {
  const target = { tabId: tab.id };
  const [check] = await chrome.scripting.executeScript({ target, func: () => Boolean(globalThis.chzzkGridFloat) });
  if (!check?.result) {
    await chrome.scripting.insertCSS({ target, files: ['styles.css'] });
    await chrome.scripting.executeScript({ target, files: ['float-panel.js'] });
  }
  return sendFloatPanelMessage(tab, 'TOGGLE_FLOAT_PANEL');
}

/** 탭에 미니 패널 요청을 보냅니다. (패널 코드가 없거나 페이지가 준비 전이면 false) */
async function sendFloatPanelMessage(tab, type) {
  if (!tab?.id) return false;
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type }, { frameId: 0 });
    return Boolean(response?.ok);
  } catch (error) {
    return false;
  }
}

/** 사이드 패널의 '띄우기' 버튼: 지금 보는 치지직 탭 위에 미니 패널을 띄웁니다. */
async function showFloatPanel() {
  const windowId = await getNormalWindowId();
  const [tab] = await chrome.tabs.query(windowId == null ? { active: true, lastFocusedWindow: true } : { active: true, windowId });
  if (await sendFloatPanelMessage(tab, 'SHOW_FLOAT_PANEL')) return { ok: true };
  return { ok: false, error: isChzzkTab(tab) ? '치지직 탭을 새로고침한 뒤 다시 눌러 주세요' : '이 페이지에서는 Alt+Q를 눌러 띄워 주세요' };
}

/**
 * 단축키(기본 Alt+Q): 지금 보는 탭 위에 미니 패널을 켜고 끕니다.
 * - 치지직: 이미 들어가 있는 패널 코드에 요청 / 다른 웹페이지: 그 탭에만 넣어서 띄움
 * - chrome:// · 웹 스토어처럼 넣을 수 없는 곳: 사이드 패널을 엶 (키를 누른 그 순간에만 허락돼서 기다리지 않고 바로 부름)
 */
function handlePanelShortcut(tab) {
  if (!isInjectableTab(tab)) {
    if (tab?.windowId != null) chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
    return;
  }
  const action = isChzzkTab(tab) ? sendFloatPanelMessage(tab, 'TOGGLE_FLOAT_PANEL') : injectFloatPanel(tab);
  action.then((ok) => {
    if (!ok) console.warn('[치즈한판] 미니 패널을 띄우지 못했어요 (탭을 새로고침한 뒤 다시 눌러 주세요)');
  }).catch((error) => console.warn('[치즈한판] 미니 패널을 넣지 못했어요:', error.message));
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
  if (!entry) return { ok: false, error: '그 기록이 없어요' };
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
    return { tags: ruleBasedTags(entry, statuses), source: 'rule', warning: 'Gemini 키가 없어서 기본 규칙으로 태그를 달았어요' };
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
  if (!tags.length) throw new Error('AI 답에서 태그를 못 찾았어요');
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
  if (!hasOpenApiKeys(settings)) return '치지직 Open API: 키가 없어요';
  try {
    await openApiFetch('/open/v1/lives?size=1', settings);
    return '치지직 Open API: 연결 성공';
  } catch (error) {
    return `치지직 Open API: ${error.message}`;
  }
}

/** Gemini API 키를 점검합니다. */
async function testGemini(settings) {
  if (!settings.geminiApiKey) return 'Gemini API: 키가 없어서 기본 규칙으로 태그를 달아요';
  try {
    const model = await findAvailableGeminiModel(settings.geminiApiKey);
    return model ? `Gemini API: 연결 성공 (사용 가능 모델 예: ${model})` : 'Gemini API: 쓸 수 있는 모델이 없어요';
  } catch (error) {
    return `Gemini API: ${error.message}`;
  }
}

/* ---------------------------------------------------------
 * 🔔 채널 방송 시작 알림 (채널 하나만 켜도 알림)
 * --------------------------------------------------------- */

/** 알림을 받기로 한 채널 목록을 불러옵니다. ({ 채널ID: { name, image, addedAt } }) */
async function getChannelAlerts() {
  const data = await chrome.storage.local.get(CHANNEL_ALERTS_KEY);
  const alerts = data[CHANNEL_ALERTS_KEY];
  return alerts && typeof alerts === 'object' && !Array.isArray(alerts) ? alerts : {};
}

/** 채널 방송 알림을 켜거나 끕니다. */
async function setChannelAlert(rawChannel, enabled) {
  const [channel] = sanitizeChannels([rawChannel]);
  if (!channel) return { ok: false, error: '채널 정보가 이상해요' };
  const alerts = await getChannelAlerts();
  if (!enabled) {
    delete alerts[channel.id];
  } else if (!alerts[channel.id] && Object.keys(alerts).length >= MAX_CHANNEL_ALERTS) {
    return { ok: false, error: `방송 알림은 최대 ${MAX_CHANNEL_ALERTS}개 채널까지예요` };
  } else {
    alerts[channel.id] = { name: channel.name, image: channel.image, addedAt: alerts[channel.id]?.addedAt || Date.now() };
  }
  await chrome.storage.local.set({ [CHANNEL_ALERTS_KEY]: alerts });
  return { ok: true, enabled: Boolean(enabled) };
}

/** 알림 채널이 방송 중이면 (방송마다 한 번만) 알림을 띄웁니다. */
async function checkChannelAlerts(alerts, statuses) {
  const ids = Object.keys(alerts);
  if (!ids.length) return;
  const data = await chrome.storage.session.get(CHANNEL_NOTIFIED_KEY);
  const notified = data[CHANNEL_NOTIFIED_KEY] || {};
  for (const id of ids) {
    const status = statuses[id];
    const isLive = status?.status === 'OPEN';
    if (isLive && !notified[id]) await showChannelNotification(id, alerts[id], status);
    if (isLive) notified[id] = true;
    else delete notified[id];
  }
  await chrome.storage.session.set({ [CHANNEL_NOTIFIED_KEY]: notified });
}

/** 채널 방송 알림을 띄웁니다. (누르면 그 방송이 열림) */
async function showChannelNotification(channelId, alert, status) {
  const name = status.name || alert.name || '알림 채널';
  await chrome.notifications.create(`${CHANNEL_NOTIFICATION_PREFIX}${channelId}`, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: `${name} 방송 켰어요`,
    message: [status.title, status.category].filter(Boolean).join(' · ') || '지금 방송을 켰어요',
    contextMessage: '누르면 방송이 열려요',
    priority: 2,
  });
}

/** 채널 알림을 누르면 브라우저 창을 앞으로 가져오고 방송을 새 탭으로 엽니다. */
async function openChannelFromNotification(notificationId) {
  chrome.notifications.clear(notificationId);
  const channelId = notificationId.slice(CHANNEL_NOTIFICATION_PREFIX.length);
  if (!CHANNEL_ID_PATTERN.test(channelId)) return;
  const browserWindow = await chrome.windows.getLastFocused();
  if (browserWindow?.id) await chrome.windows.update(browserWindow.id, { focused: true });
  await chrome.tabs.create({ url: CHZZK_LIVE_URL + channelId });
}

/* ---------------------------------------------------------
 * 💾 기록 백업 / 불러오기 (API 키는 넣지 않음)
 * --------------------------------------------------------- */

/** 저장된 기록을 백업 객체로 만듭니다. */
async function exportBackup(includeHighlights = true) {
  const keys = [STORAGE_KEYS.HISTORY, WATCH_LOG_KEY, WATCH_REPORT_KEY, KEYWORD_STORAGE_KEY, CHANNEL_ALERTS_KEY, ACHIEVEMENT_STORAGE_KEY, ...Object.keys(BACKUP_PREFERENCES)];
  if (includeHighlights) keys.push(HIGHLIGHTS_KEY);
  const data = await chrome.storage.local.get(keys);
  return { ok: true, backup: { app: BACKUP_APP_ID, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data } };
}

/** 🏆 백업 속 업적 기록을 검증합니다. (아는 업적 · 숫자 · 채널 ID만 남김) */
function sanitizeAchievementBackup(raw) {
  const record = normalizeAchievementRecord(raw);
  const metrics = new Set(ACHIEVEMENTS.map((achievement) => achievement.metric));
  const stats = {};
  Object.entries(record.stats).forEach(([name, value]) => {
    if (metrics.has(name)) stats[name] = Math.min(toCount(value), 10 ** 7);
  });
  const unlocked = {};
  ACHIEVEMENTS.forEach(({ id }) => {
    if (toCount(record.unlocked[id])) unlocked[id] = toCount(record.unlocked[id]);
  });
  const channelIds = record.channelIds.filter((value) => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value));
  return { stats, unlocked, channelIds: [...new Set(channelIds)].slice(0, 500) };
}

/** 업적 합치기: 숫자는 큰 쪽, 달성 날짜는 먼저 달성한 쪽, 본 채널은 합침 */
function mergeAchievementBackup(currentRaw, incoming) {
  const current = normalizeAchievementRecord(currentRaw);
  const stats = { ...current.stats };
  Object.entries(incoming.stats).forEach(([name, value]) => raiseStat(stats, name, value));
  const unlocked = { ...incoming.unlocked, ...current.unlocked };
  Object.entries(incoming.unlocked).forEach(([id, at]) => { unlocked[id] = Math.min(unlocked[id], at); });
  const channelIds = [...new Set([...current.channelIds, ...incoming.channelIds])].slice(0, 500);
  return { stats: { ...stats, channelCount: Math.max(stats.channelCount || 0, channelIds.length) }, unlocked, channelIds };
}

/** 백업 파일을 검증해 지금 기록에 합치거나(merge) 바꿉니다(replace). */
async function importBackup(backup, mode) {
  if (backup?.app !== BACKUP_APP_ID || !backup.data || typeof backup.data !== 'object') {
    return { ok: false, error: '치즈한판 백업 파일이 아니에요' };
  }
  if (Number(backup.version) > BACKUP_VERSION) return { ok: false, error: '더 새 버전에서 만든 백업이라 못 불러와요' };
  const incoming = sanitizeBackupData(backup.data);
  const keys = Object.keys(incoming);
  if (!keys.length) return { ok: false, error: '백업 파일에 기록이 없어요' };
  const current = mode === 'replace' ? {} : await chrome.storage.local.get(keys);
  const merged = mergeBackupData(current, incoming);
  await chrome.storage.local.set(merged);
  return {
    ok: true,
    counts: {
      history: merged[STORAGE_KEYS.HISTORY]?.length || 0,
      highlights: merged[HIGHLIGHTS_KEY]?.length || 0,
      days: Object.keys(merged[WATCH_LOG_KEY]?.days || {}).length,
    },
  };
}

/** 백업 안의 값을 하나씩 검증해 안전한 것만 남깁니다. */
function sanitizeBackupData(data) {
  const result = {};
  if (Array.isArray(data.history)) result[STORAGE_KEYS.HISTORY] = data.history.map(sanitizeBackupEntry).filter(Boolean);
  if (Array.isArray(data.highlights)) result[HIGHLIGHTS_KEY] = data.highlights.map(sanitizeStoredHighlight).filter(Boolean).slice(0, MAX_HIGHLIGHTS);
  if (data.watchLog?.days && typeof data.watchLog.days === 'object') result[WATCH_LOG_KEY] = { days: sanitizeWatchDays(data.watchLog.days) };
  if (typeof data.watchReport?.enabled === 'boolean') result[WATCH_REPORT_KEY] = { enabled: data.watchReport.enabled };
  if (data.keywordAlert && typeof data.keywordAlert === 'object') result[KEYWORD_STORAGE_KEY] = sanitizeKeywordAlert(data.keywordAlert);
  if (data.channelAlerts && typeof data.channelAlerts === 'object') result[CHANNEL_ALERTS_KEY] = sanitizeChannelAlerts(data.channelAlerts);
  if (data.achievements && typeof data.achievements === 'object') result[ACHIEVEMENT_STORAGE_KEY] = sanitizeAchievementBackup(data.achievements);
  Object.entries(BACKUP_PREFERENCES).forEach(([key, isValid]) => {
    if (isValid(data[key])) result[key] = data[key];
  });
  return result;
}

/** 📐 칸 크기 설정({ '4-wide': { columns: [1.2, 0.8] } })이 올바른 형식인지 확인합니다. */
function isValidTrackSizes(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const isWeights = (list) => list === undefined || (Array.isArray(list) && list.length <= 3 && list.every((item) => Number.isFinite(item) && item > 0 && item <= 10));
  return Object.entries(value).every(([key, sizes]) => /^[1-6]-(wide|tall)$/.test(key) && sizes && typeof sizes === 'object' && isWeights(sizes.columns) && isWeights(sizes.rows));
}

/** 0 이상의 정수로 바꿉니다. (아니면 기본값) */
function toCount(value, fallback = 0) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

/** 백업의 히스토리 항목 하나를 검증합니다. (채널 2개 미만이면 null) */
function sanitizeBackupEntry(raw) {
  const channels = sanitizeChannels(raw?.channels);
  if (channels.length < 2) return null;
  const thumbnail = typeof raw.thumbnail === 'string' && raw.thumbnail.startsWith('data:image/jpeg;base64,') && raw.thumbnail.length <= MAX_THUMBNAIL_LENGTH ? raw.thumbnail : '';
  const entry = {
    ...createHistoryEntry(channels, cleanName(raw.layout), buildComboKey(channels), toCount(raw.lastViewedAt, Date.now())),
    id: typeof raw.id === 'string' && raw.id.length <= 64 ? raw.id : crypto.randomUUID(),
    createdAt: toCount(raw.createdAt, Date.now()),
    viewCount: toCount(raw.viewCount, 1),
    favorite: Boolean(raw.favorite),
    title: cleanName(raw.title),
    tags: Array.isArray(raw.tags) ? raw.tags.filter((tag) => typeof tag === 'string').map((tag) => cleanName(tag).slice(0, 20)).filter(Boolean).slice(0, 10) : [],
    tagSource: typeof raw.tagSource === 'string' ? raw.tagSource.slice(0, 20) : null,
  };
  if (thumbnail) Object.assign(entry, { thumbnail, thumbnailAt: toCount(raw.thumbnailAt, entry.lastViewedAt) });
  return entry;
}

/** 저장 형식(image 필드)의 하이라이트를 검증합니다. */
function sanitizeStoredHighlight(raw) {
  const item = sanitizeHighlight({ ...raw, dataUrl: raw?.image });
  if (item && typeof raw.id === 'string' && raw.id.length <= 64) item.id = raw.id;
  return item;
}

/** 시청 기록의 날짜별 값을 검증합니다. */
function sanitizeWatchDays(days) {
  const result = {};
  Object.entries(days).forEach(([key, day]) => {
    if (!DAY_KEY_PATTERN.test(key) || !day || typeof day !== 'object') return;
    const hours = Array.from({ length: 24 }, (_, hour) => toCount(day.hours?.[hour]));
    const combos = {};
    Object.entries(day.combos || {}).forEach(([comboKey, combo]) => {
      if (comboKey.split('+').every((id) => CHANNEL_ID_PATTERN.test(id))) combos[comboKey] = { names: String(combo?.names || '').slice(0, 300), minutes: toCount(combo?.minutes) };
    });
    const channels = {};
    Object.entries(day.channels || {}).forEach(([id, channel]) => {
      if (CHANNEL_ID_PATTERN.test(id)) channels[id.toLowerCase()] = { name: cleanName(channel?.name) || '알 수 없는 채널', minutes: toCount(channel?.minutes) };
    });
    result[key] = { minutes: toCount(day.minutes), hours, combos, channels };
  });
  return result;
}

/** 키워드 알림 설정을 검증합니다. */
function sanitizeKeywordAlert(raw) {
  const keywords = Array.isArray(raw.keywords) ? raw.keywords.filter((word) => typeof word === 'string').map((word) => word.trim().slice(0, 20)).filter(Boolean) : [];
  return { enabled: Boolean(raw.enabled), notify: Boolean(raw.notify), keywords: [...new Set(keywords)].slice(0, 20) };
}

/** 채널 알림 목록을 검증합니다. */
function sanitizeChannelAlerts(raw) {
  const result = {};
  Object.entries(raw).slice(0, MAX_CHANNEL_ALERTS).forEach(([id, alert]) => {
    const [channel] = sanitizeChannels([{ id, name: alert?.name, image: alert?.image }]);
    if (channel) result[channel.id] = { name: channel.name, image: channel.image, addedAt: toCount(alert?.addedAt, Date.now()) };
  });
  return result;
}

/** 지금 기록과 백업 기록을 합칩니다. (current가 비어 있으면 백업 그대로) */
function mergeBackupData(current, incoming) {
  const merged = { ...incoming };
  if (incoming[STORAGE_KEYS.HISTORY]) merged[STORAGE_KEYS.HISTORY] = pruneHistory(mergeHistory(current[STORAGE_KEYS.HISTORY], incoming[STORAGE_KEYS.HISTORY]));
  if (incoming[HIGHLIGHTS_KEY]) {
    const byId = new Map([...(incoming[HIGHLIGHTS_KEY]), ...(Array.isArray(current[HIGHLIGHTS_KEY]) ? current[HIGHLIGHTS_KEY] : [])].map((item) => [item.id, item]));
    merged[HIGHLIGHTS_KEY] = [...byId.values()].sort((a, b) => b.at - a.at).slice(0, MAX_HIGHLIGHTS);
  }
  if (incoming[WATCH_LOG_KEY]) {
    const days = { ...(current[WATCH_LOG_KEY]?.days || {}) };
    Object.entries(incoming[WATCH_LOG_KEY].days).forEach(([key, day]) => {
      if (!days[key] || (days[key].minutes || 0) < day.minutes) days[key] = day;
    });
    merged[WATCH_LOG_KEY] = { days };
  }
  if (incoming[KEYWORD_STORAGE_KEY] && current[KEYWORD_STORAGE_KEY]) {
    const words = [...(current[KEYWORD_STORAGE_KEY].keywords || []), ...incoming[KEYWORD_STORAGE_KEY].keywords];
    merged[KEYWORD_STORAGE_KEY] = { ...incoming[KEYWORD_STORAGE_KEY], ...current[KEYWORD_STORAGE_KEY], keywords: [...new Set(words)].slice(0, 20) };
  }
  if (incoming[ACHIEVEMENT_STORAGE_KEY]) merged[ACHIEVEMENT_STORAGE_KEY] = mergeAchievementBackup(current[ACHIEVEMENT_STORAGE_KEY], incoming[ACHIEVEMENT_STORAGE_KEY]);
  if (incoming[CHANNEL_ALERTS_KEY]) merged[CHANNEL_ALERTS_KEY] = { ...incoming[CHANNEL_ALERTS_KEY], ...(current[CHANNEL_ALERTS_KEY] || {}) };
  [WATCH_REPORT_KEY, ...Object.keys(BACKUP_PREFERENCES)].forEach((key) => {
    if (current[key] !== undefined && incoming[key] !== undefined) merged[key] = current[key];
  });
  return merged;
}

/** 히스토리를 조합(comboKey) 기준으로 합칩니다. 같은 조합이면 즐겨찾기·이름·최근 시청을 살립니다. */
function mergeHistory(currentList, incomingList) {
  const byKey = new Map((Array.isArray(currentList) ? currentList : []).map((entry) => [entry.comboKey, { ...entry }]));
  incomingList.forEach((entry) => {
    const existing = byKey.get(entry.comboKey);
    if (!existing) {
      byKey.set(entry.comboKey, entry);
      return;
    }
    Object.assign(existing, {
      favorite: Boolean(existing.favorite || entry.favorite),
      title: existing.title || entry.title,
      lastViewedAt: Math.max(existing.lastViewedAt || 0, entry.lastViewedAt || 0),
      viewCount: Math.max(existing.viewCount || 0, entry.viewCount || 0),
      tags: existing.tags?.length ? existing.tags : entry.tags,
      thumbnail: existing.thumbnail || entry.thumbnail,
      thumbnailAt: existing.thumbnailAt || entry.thumbnailAt,
    });
  });
  return [...byKey.values()];
}
