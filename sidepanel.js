'use strict';

/* =========================================================
 * 치즈한판 sidepanel.js
 * - 히스토리/즐겨찾기 렌더링, 멀티뷰 복원, LIVE 상태 표시, 태그 생성
 * - 설정(API 키) 저장 및 연결 테스트
 * ========================================================= */

const STORAGE_KEYS = {
  HISTORY: 'history', SETTINGS: 'settings', HIGHLIGHTS: 'highlights',
  KEYWORD: 'keywordAlert', REPORT: 'watchReport', WATCH_LOG: 'watchLog', VOTE: 'chatVote', ACHIEVEMENTS: 'achievements',
};
const MAX_KEYWORDS = 20;
const REPORT_DAYS = 7;
const WEEKDAY_FORMATTER = new Intl.DateTimeFormat('ko-KR', { weekday: 'short' });
const LIVE_REFRESH_INTERVAL_MS = 60 * 1000;
const CHZZK_PAGE_PREFIX = 'https://chzzk.naver.com/';
const STATUS_LABELS = {
  OPEN: { text: 'LIVE', className: 'chzzk-grid-badge-live' },
  CLOSE: { text: 'OFF', className: 'chzzk-grid-badge-off' },
  NOT_FOUND: { text: 'OFF?', className: 'chzzk-grid-badge-off' },
  UNKNOWN: { text: '?', className: 'chzzk-grid-badge-unknown' },
};
const EMPTY_MESSAGES = {
  HISTORY: {
    title: '아직 기록이 없어요',
    lines: ['방송 보다가 왼쪽 팔로우 채널을 플레이어로 끌어 놓으면 시작돼요.', '두 채널 이상 같이 보면 여기 남아요.'],
  },
  FAVORITES: {
    title: '즐겨찾기가 비어 있어요',
    lines: ['히스토리에서 ☆를 누르면 여기로 와요.', '멤버가 다 켜지면 알림이 떠요.'],
  },
  SEARCH: {
    title: '검색 결과 없음',
    lines: ['다른 이름으로 찾아보세요.', '즐겨찾기 탭에선 즐겨찾기 안에서만 찾아요.'],
  },
};
const DATE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit',
});

const DAY_FORMATTER = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });

const state = {
  tab: 'history', history: [], highlights: [], statuses: {}, query: '',
  keywordAlert: { enabled: false, keywords: [], notify: false }, reportEnabled: true, voteEnabled: true, watchLog: { days: {} },
};

/* ---------------------------------------------------------
 * 공통 유틸리티
 * --------------------------------------------------------- */

/** id로 요소를 찾습니다. */
function $(id) {
  return document.getElementById(id);
}

/** 태그명·클래스·텍스트로 요소를 간단히 생성합니다. */
function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/** 패널 버튼을 생성합니다. */
function createPanelButton(text, title, onClick, extraClass = '') {
  const button = createElement('button', `chzzk-grid-panel-button ${extraClass}`.trim(), text);
  button.type = 'button';
  button.title = title;
  button.addEventListener('click', onClick);
  return button;
}

/** 백그라운드로 메시지를 보내고, 실패 시 오류 객체를 돌려줍니다. */
async function sendMessage(message) {
  try {
    const response = await chrome.runtime.sendMessage(message);
    return response || { ok: false, error: '응답이 없어요' };
  } catch (error) {
    return { ok: false, error: '확장 프로그램이 응답하지 않아요. 새로고침해 보세요' };
  }
}

/** 목록 상단 상태 메시지를 표시합니다. */
function setStatus(text, type = 'info') {
  const element = $('status-message');
  element.textContent = text;
  element.dataset.type = type;
}

/** 도구 탭 상태 메시지를 표시합니다. */
function setToolsMessage(text, type = 'info') {
  const element = $('tools-message');
  if (!element) return;
  element.textContent = text;
  element.dataset.type = type;
}

/** 설정 화면 상태 메시지를 표시합니다. */
function setSettingsMessage(text, type = 'info') {
  const element = $('settings-message');
  element.textContent = text;
  element.dataset.type = type;
}

/* ---------------------------------------------------------
 * 히스토리 데이터 (chrome.storage.local)
 * --------------------------------------------------------- */

/** 저장된 히스토리를 불러옵니다. */
async function loadHistory() {
  try {
    const data = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
    state.history = Array.isArray(data[STORAGE_KEYS.HISTORY]) ? data[STORAGE_KEYS.HISTORY] : [];
  } catch (error) {
    state.history = [];
    setStatus('기록을 못 불러왔어요', 'error');
  }
}

/** 특정 기록을 수정해 저장합니다. */
async function updateEntry(entryId, updater) {
  await loadHistory();
  const history = state.history
    .map((entry) => (entry.id === entryId ? updater({ ...entry }) : entry))
    .filter(Boolean);
  await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: history });
}

/** 현재 탭·검색어에 맞는 기록만 최신순으로 반환합니다. */
function getVisibleEntries() {
  const query = state.query.trim().toLowerCase();
  return state.history
    .filter((entry) => state.tab !== 'favorites' || entry.favorite)
    .filter((entry) => !query || buildSearchText(entry).includes(query))
    .sort((a, b) => b.lastViewedAt - a.lastViewedAt);
}

/** 검색 대상 문자열(채널명 + 태그 + 방송 제목)을 만듭니다. */
function buildSearchText(entry) {
  const names = entry.channels.map((channel) => channel.name);
  const titles = entry.channels.map((channel) => state.statuses[channel.id]?.title || '');
  return [entry.title || '', ...names, ...(entry.tags || []), ...titles].join(' ').toLowerCase();
}

/* ---------------------------------------------------------
 * 렌더링
 * --------------------------------------------------------- */

/** 목록 전체를 다시 그립니다. */
function renderList() {
  hideLivePreview();
  const list = $('history-list');
  const entries = getVisibleEntries();
  list.replaceChildren(...entries.map(createEntryCard));
  const empty = $('empty-message');
  empty.hidden = entries.length > 0;
  const message = getEmptyMessage();
  empty.querySelector('.chzzk-grid-empty-title').textContent = message.title;
  renderEmptyDescription(empty.querySelector('.chzzk-grid-empty-description'), message.lines);
}

/** 빈 목록 안내 문구(제목·설명)를 상황에 맞게 반환합니다. */
function getEmptyMessage() {
  if (state.query) return EMPTY_MESSAGES.SEARCH;
  return state.tab === 'favorites' ? EMPTY_MESSAGES.FAVORITES : EMPTY_MESSAGES.HISTORY;
}

/** 설명 문구를 줄바꿈(<br>)과 함께 그립니다. */
function renderEmptyDescription(element, lines) {
  if (!element) return;
  const nodes = lines.flatMap((line, index) => (index ? [document.createElement('br'), line] : [line]));
  element.replaceChildren(...nodes);
}

/** 히스토리 항목 하나를 카드로 만듭니다. */
function createEntryCard(entry) {
  const card = createElement('li', 'chzzk-grid-card');
  const meta = createElement('div', 'chzzk-grid-card-meta');
  meta.append(
    createElement('span', 'chzzk-grid-layout-badge', entry.layout || `${entry.channels.length}분할`),
    createElement('span', 'chzzk-grid-card-date', DATE_FORMATTER.format(new Date(entry.lastViewedAt))),
    createElement('span', 'chzzk-grid-card-count', entry.viewCount === 0 ? '저장만 함' : `${entry.viewCount || 1}회 시청`),
  );
  const channels = createElement('ul', 'chzzk-grid-channel-list');
  channels.append(...entry.channels.map(createChannelRow));
  card.append(meta);
  if (entry.title) card.append(createElement('div', 'chzzk-grid-card-title', `${entry.title}`));
  const thumbnail = createThumbnail(entry);
  if (thumbnail) card.append(thumbnail);
  card.append(channels, createTagRow(entry), createCardActions(entry));
  return card;
}

/** 📸 인증샷 썸네일이 있으면 이미지 요소를 만듭니다. (없으면 null) */
function createThumbnail(entry) {
  if (typeof entry.thumbnail !== 'string' || !entry.thumbnail.startsWith('data:image/jpeg;base64,')) return null;
  const image = createElement('img', 'chzzk-grid-card-thumbnail');
  image.src = entry.thumbnail;
  image.alt = '멀티뷰 인증샷';
  if (entry.thumbnailAt) image.title = `${DATE_FORMATTER.format(new Date(entry.thumbnailAt))}에 찍은 인증샷`;
  return image;
}

/** 채널 한 줄(프로필, 이름, LIVE 배지, 방송 제목)을 만듭니다. */
function createChannelRow(channel) {
  const status = state.statuses[channel.id];
  const row = createElement('li', 'chzzk-grid-channel');
  row.append(createAvatar(channel, status));
  const info = createElement('div', 'chzzk-grid-channel-info');
  const nameLine = createElement('div', 'chzzk-grid-channel-name-line');
  nameLine.append(createElement('span', 'chzzk-grid-channel-name', status?.name || channel.name));
  if (status) nameLine.append(createLiveBadge(status));
  info.append(nameLine);
  if (status?.status === 'OPEN') {
    info.append(createLiveDetail(status));
    bindLivePreview(row, channel);
  }
  row.append(info);
  return row;
}

/** 프로필 이미지(없으면 첫 글자)를 만듭니다. */
function createAvatar(channel, status) {
  const imageUrl = status?.image || channel.image;
  if (!imageUrl) return createElement('div', 'chzzk-grid-avatar', (channel.name || '?').slice(0, 1));
  const image = createElement('img', 'chzzk-grid-avatar');
  image.src = imageUrl;
  image.alt = '';
  image.referrerPolicy = 'no-referrer';
  return image;
}

/** 방송 상태 배지를 만듭니다. */
function createLiveBadge(status) {
  const label = STATUS_LABELS[status.status] || STATUS_LABELS.UNKNOWN;
  const badge = createElement('span', `chzzk-grid-badge ${label.className}`, label.text);
  if (status.status === 'NOT_FOUND') badge.title = '인기 방송 목록에서 찾지 못했습니다 (오프라인으로 추정)';
  return badge;
}

/** 방송 중인 채널의 방제·카테고리·시청자 수를 표시합니다. */
function createLiveDetail(status) {
  const detail = createElement('div', 'chzzk-grid-channel-title', status.title || '(제목 없음)');
  detail.title = status.title || '';
  const extra = [status.category, status.viewers ? `${status.viewers.toLocaleString('ko-KR')}명` : '', formatElapsed(status.openedAt)]
    .filter(Boolean).join(' · ');
  if (extra) detail.append(createElement('span', 'chzzk-grid-channel-extra', ` ${extra}`));
  if (status.openedAt) detail.title = `${status.title || ''}
${formatStartTime(status.openedAt)} 방송 시작`.trim();
  return detail;
}

/* ---------------------------------------------------------
 * 방송 미리보기 (방송 중인 채널에 마우스를 올리면 화면 썸네일)
 * --------------------------------------------------------- */

const PREVIEW_DELAY_MS = 350;
const PREVIEW_CACHE_MS = 60 * 1000;
const previewState = { timer: 0, seq: 0, card: null, cache: new Map() };

/** 채널 줄에 마우스를 올리면 잠깐 뒤 미리보기를 띄웁니다. */
function bindLivePreview(row, channel) {
  row.classList.add('chzzk-grid-channel-previewable');
  row.addEventListener('mouseenter', () => {
    clearTimeout(previewState.timer);
    previewState.timer = setTimeout(() => showLivePreview(row, channel), PREVIEW_DELAY_MS);
  });
  row.addEventListener('mouseleave', hideLivePreview);
}

/** 미리보기 정보를 가져옵니다. (1분 동안은 다시 묻지 않음) */
async function getLivePreview(channelId) {
  const cached = previewState.cache.get(channelId);
  if (cached && Date.now() - cached.at < PREVIEW_CACHE_MS) return cached.data;
  const data = await sendMessage({ type: 'FETCH_LIVE_PREVIEW', channelId });
  if (data.ok) previewState.cache.set(channelId, { at: Date.now(), data });
  return data;
}

/** 미리보기 카드를 띄우고 내용을 채웁니다. */
async function showLivePreview(row, channel) {
  const seq = ++previewState.seq;
  const card = getPreviewCard();
  const status = state.statuses[channel.id] || {};
  renderPreviewCard(card, { name: status.name || channel.name, loading: true });
  placePreviewCard(card, row);
  const data = await getLivePreview(channel.id);
  if (seq !== previewState.seq || !row.isConnected) return;
  renderPreviewCard(card, { ...data, name: status.name || channel.name });
  placePreviewCard(card, row);
}

/** 미리보기를 닫습니다. */
function hideLivePreview() {
  clearTimeout(previewState.timer);
  previewState.seq += 1;
  if (previewState.card) previewState.card.hidden = true;
}

/** 미리보기 카드(화면에 하나만)를 만들거나 돌려줍니다. */
function getPreviewCard() {
  if (!previewState.card) {
    previewState.card = createElement('div', 'chzzk-grid-preview');
    previewState.card.setAttribute('aria-hidden', 'true');
    document.body.append(previewState.card);
  }
  previewState.card.hidden = false;
  return previewState.card;
}

/** 미리보기 카드 안을 그립니다. */
function renderPreviewCard(card, info) {
  card.replaceChildren(createPreviewScreen(info));
  const body = createElement('div', 'chzzk-grid-preview-body');
  body.append(createElement('div', 'chzzk-grid-preview-title', info.title || info.name || ''));
  const extra = [info.name, info.category].filter(Boolean).join(' · ');
  if (extra) body.append(createElement('div', 'chzzk-grid-preview-extra', extra));
  card.append(body);
}

/** 미리보기의 화면 부분(썸네일 · 안내 문구)을 만듭니다. */
function createPreviewScreen(info) {
  const screen = createElement('div', 'chzzk-grid-preview-screen');
  if (info.image) {
    const image = createElement('img');
    image.src = info.image;
    image.alt = '';
    image.referrerPolicy = 'no-referrer';
    screen.append(image);
  } else {
    screen.append(createElement('span', 'chzzk-grid-preview-note', getPreviewNote(info)));
  }
  if (info.live) {
    const viewers = info.viewers ? ` ${info.viewers.toLocaleString('ko-KR')}명` : '';
    screen.append(createElement('span', 'chzzk-grid-preview-live', `LIVE${viewers}`));
  }
  return screen;
}

/** 썸네일이 없을 때 보여 줄 문구를 고릅니다. */
function getPreviewNote(info) {
  if (info.loading) return '불러오는 중…';
  if (info.ok === false) return info.error || '미리보기를 못 불러왔어요';
  if (info.live === false) return '지금은 방송을 안 해요';
  return info.adult ? '연령 제한 방송이라 미리보기가 없어요' : '미리보기 화면이 아직 없어요';
}

/** 채널 줄 아래(자리가 없으면 위)에 카드를 놓습니다. */
function placePreviewCard(card, row) {
  const rect = row.getBoundingClientRect();
  const width = Math.min(340, window.innerWidth - 16);
  card.style.width = `${width}px`;
  card.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
  const height = card.offsetHeight;
  const below = rect.bottom + 6;
  const top = below + height <= window.innerHeight - 8 ? below : rect.top - height - 6;
  card.style.top = `${Math.max(8, top)}px`;
}

/** 방송 시작부터 지금까지를 '2시간 5분째' / '12분째' 형태로 바꿉니다. (모르면 빈 문자열) */
function formatElapsed(openedAt) {
  if (!openedAt) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - openedAt) / 60000));
  const hours = Math.floor(minutes / 60);
  if (!hours) return `${minutes}분째`;
  return `${hours}시간${minutes % 60 ? ` ${minutes % 60}분` : ''}째`;
}

/** 방송 시작 시각을 '오늘 오후 2:30' / '어제 오후 11:05' 형태로 바꿉니다. */
function formatStartTime(openedAt) {
  const date = new Date(openedAt);
  const today = new Date();
  const clock = date.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  if (date.toDateString() === today.toDateString()) return `오늘 ${clock}`;
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  return date.toDateString() === yesterday.toDateString() ? `어제 ${clock}` : `${DAY_FORMATTER.format(date)} ${clock}`;
}

/** 해시태그 줄을 만듭니다. */
function createTagRow(entry) {
  const row = createElement('div', 'chzzk-grid-tag-row');
  (entry.tags || []).forEach((tag) => {
    const chip = createElement('button', 'chzzk-grid-tag', tag);
    chip.type = 'button';
    chip.title = '이 태그로 검색';
    chip.addEventListener('click', () => applySearch(tag));
    row.append(chip);
  });
  if (entry.tagSource) {
    const source = entry.tagSource === 'gemini' ? 'AI 태그' : '자동 태그';
    row.append(createElement('span', 'chzzk-grid-tag-source', source));
  }
  return row;
}

/** 카드 하단 버튼(복원, 즐겨찾기, 태그, 삭제)을 만듭니다. */
function createCardActions(entry) {
  const actions = createElement('div', 'chzzk-grid-card-actions');
  actions.append(
    createPanelButton('멀티뷰 복원', '이 조합으로 멀티뷰를 다시 엽니다', () => restoreEntry(entry), 'chzzk-grid-primary'),
    createPanelButton(entry.favorite ? '★' : '☆', '즐겨찾기', () => toggleFavorite(entry.id), entry.favorite ? 'chzzk-grid-fav-on' : ''),
    createPanelButton('#태그', '방송 제목으로 태그 달기', (event) => requestTags(entry.id, event.currentTarget)),
    createPanelButton('공유', '이 조합의 공유 링크를 복사합니다', () => copyShareLink(entry)),
    createPanelButton('삭제', '이 기록을 삭제합니다', () => deleteEntry(entry.id), 'chzzk-grid-danger'),
  );
  return actions;
}

/* ---------------------------------------------------------
 * 사용자 동작
 * --------------------------------------------------------- */

/** 기록된 조합으로 멀티뷰를 복원합니다. */
async function restoreEntry(entry) {
  setStatus('여는 중…');
  const response = await sendMessage({ type: 'RESTORE_MULTIVIEW', channels: entry.channels });
  if (!response.ok) {
    setStatus(response.error || '멀티뷰를 못 열었어요', 'error');
    return;
  }
  setStatus(response.openedNewTab ? '새 탭에서 열었어요' : '열었어요', 'success');
}

/** 이 조합을 여는 공유 링크를 복사합니다. (content.js의 buildShareLink와 같은 형식) */
async function copyShareLink(entry) {
  const ids = entry.channels.map((channel) => channel.id).join(',');
  const names = entry.channels.map((channel) => encodeURIComponent(channel.name || '')).join(',');
  const link = `https://chzzk.naver.com/live/${entry.channels[0].id}#chzzk-grid=${ids}&n=${names}`;
  try {
    await navigator.clipboard.writeText(link);
    setStatus('공유 링크 복사됨 (받는 쪽도 치즈한판이 있어야 열려요)', 'success');
  } catch (error) {
    setStatus('복사가 안 됐어요', 'error');
  }
}

/** 즐겨찾기를 켜거나 끕니다. */
async function toggleFavorite(entryId) {
  await updateEntry(entryId, (entry) => ({ ...entry, favorite: !entry.favorite }));
}

/** 기록을 삭제합니다. */
async function deleteEntry(entryId) {
  if (!confirm('이 기록을 삭제할까요?')) return;
  await updateEntry(entryId, () => null);
  setStatus('삭제했어요', 'success');
}

/** 해시태그 생성을 요청합니다. */
async function requestTags(entryId, button) {
  button.disabled = true;
  setStatus('태그 만드는 중…');
  const response = await sendMessage({ type: 'GENERATE_TAGS', entryId });
  button.disabled = false;
  if (!response.ok) {
    setStatus(response.error || '태그를 못 만들었어요', 'error');
    return;
  }
  setStatus(response.warning || `태그: ${response.tags.join(' ')}`, response.warning ? 'warn' : 'success');
}

/** 검색어를 적용합니다. */
function applySearch(query) {
  state.query = query;
  $('search-input').value = query;
  renderList();
}

/** 히스토리에 있는 모든 채널의 방송 상태를 새로 불러옵니다. */
async function refreshLiveStatus(force) {
  const ids = [...new Set(state.history.flatMap((entry) => entry.channels.map((channel) => channel.id)))];
  if (!ids.length) return;
  if (force) setStatus('방송 상태 확인 중…');
  const response = await sendMessage({ type: 'FETCH_LIVE_STATUS', channelIds: ids, force });
  setKeyNoticeVisible(response.code === 'NO_SOURCE');
  if (!response.ok) {
    setStatus(response.code === 'NO_SOURCE' ? '' : response.error || '방송 상태를 못 불러왔어요', 'error');
    return;
  }
  state.statuses = { ...state.statuses, ...response.statuses };
  renderList();
  setStatus(buildLiveSummary(ids, response.warnings), response.warnings?.length ? 'warn' : 'success');
}

/** 방송 상태 요약 문구를 만듭니다. */
function buildLiveSummary(ids, warnings = []) {
  const liveCount = ids.filter((id) => state.statuses[id]?.status === 'OPEN').length;
  const time = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  const summary = `채널 ${ids.length}개 중 ${liveCount}개 방송 중 · ${time} 기준`;
  return warnings.length ? `${summary} (일부 실패: ${warnings[0]})` : summary;
}

/* ---------------------------------------------------------
 * 탭 전환
 * --------------------------------------------------------- */

/** 치지직 키가 없을 때 히스토리 위에 "키 넣어 주세요" 안내를 보입니다. */
function setKeyNoticeVisible(visible) {
  const notice = $('key-notice');
  if (notice) notice.hidden = !visible;
}

/** 안내의 "키 넣으러 가기": 설정 탭으로 옮기고 Client ID 칸에 커서를 둡니다. */
function openKeySettings() {
  switchTab('settings');
  $('chzzk-client-id')?.focus();
}

/** 상단 탭을 전환합니다. */
function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.chzzk-grid-tab').forEach((button) => {
    button.classList.toggle('chzzk-grid-tab-active', button.dataset.tab === tab);
  });
  const isList = tab === 'history' || tab === 'favorites';
  $('list-view').hidden = !isList;
  $('highlight-view').hidden = tab !== 'highlights';
  $('tools-view').hidden = tab !== 'tools';
  $('settings-view').hidden = tab !== 'settings';
  if (isList) renderList();
  if (tab === 'highlights') renderHighlights();
  if (tab === 'tools') renderTools();
}

/* ---------------------------------------------------------
 * 🛠 도구: 🗣️ 키워드 알림 설정
 * --------------------------------------------------------- */

/** 도구 탭 데이터(키워드 설정·리포트 설정·시청 기록)를 불러옵니다. */
async function loadTools() {
  try {
    const data = await chrome.storage.local.get([STORAGE_KEYS.KEYWORD, STORAGE_KEYS.REPORT, STORAGE_KEYS.WATCH_LOG, STORAGE_KEYS.VOTE, STORAGE_KEYS.ACHIEVEMENTS]);
    state.keywordAlert = { enabled: false, keywords: [], notify: false, ...(data[STORAGE_KEYS.KEYWORD] || {}) };
    state.reportEnabled = data[STORAGE_KEYS.REPORT]?.enabled !== false;
    state.voteEnabled = data[STORAGE_KEYS.VOTE]?.enabled !== false;
    state.achievements = data[STORAGE_KEYS.ACHIEVEMENTS];
    state.watchLog = data[STORAGE_KEYS.WATCH_LOG]?.days ? data[STORAGE_KEYS.WATCH_LOG] : { days: {} };
  } catch (error) {
    setToolsMessage('도구 설정을 못 불러왔어요', 'error');
  }
}

/** 도구 탭 전체를 다시 그립니다. */
function renderTools() {
  renderKeywordSection();
  $('report-enabled').checked = state.reportEnabled;
  $('vote-enabled').checked = state.voteEnabled;
  renderReport();
  renderAchievementSummary();
}

/** 키워드 스위치·칩 목록·알림 체크를 현재 설정대로 그립니다. */
function renderKeywordSection() {
  const { enabled, keywords, notify } = state.keywordAlert;
  $('keyword-enabled').checked = enabled;
  $('keyword-notify').checked = notify;
  const chips = keywords.map((keyword) => {
    const chip = createElement('span', 'chzzk-grid-keyword-chip', keyword);
    const remove = createElement('button', 'chzzk-grid-keyword-remove', '✕');
    remove.type = 'button';
    remove.title = `'${keyword}' 삭제`;
    remove.addEventListener('click', () => saveKeywordAlert({ keywords: keywords.filter((item) => item !== keyword) }));
    chip.append(remove);
    return chip;
  });
  if (!chips.length) chips.push(createElement('span', 'chzzk-grid-help', '아직 키워드가 없어요'));
  $('keyword-chips').replaceChildren(...chips);
  $('keyword-chips').classList.toggle('chzzk-grid-disabled', !enabled);
}

/** 키워드 설정 일부를 바꿔 저장합니다. (content.js가 바로 반영) */
async function saveKeywordAlert(patch) {
  state.keywordAlert = { ...state.keywordAlert, ...patch };
  await chrome.storage.local.set({ [STORAGE_KEYS.KEYWORD]: state.keywordAlert });
  renderKeywordSection();
}

/** 입력한 키워드를 추가합니다. (중복·빈 값 제외, 최대 20개) */
async function addKeyword(event) {
  event.preventDefault();
  const input = $('keyword-input');
  const keyword = input.value.replace(/\s+/g, ' ').trim().slice(0, 20);
  const { keywords } = state.keywordAlert;
  if (!keyword) return;
  if (keywords.some((item) => item.toLowerCase() === keyword.toLowerCase())) {
    setToolsMessage(`'${keyword}'는 이미 있는 키워드예요`, 'warn');
    return;
  }
  if (keywords.length >= MAX_KEYWORDS) {
    setToolsMessage(`키워드는 최대 ${MAX_KEYWORDS}개까지 등록할 수 있어요`, 'warn');
    return;
  }
  input.value = '';
  await saveKeywordAlert({ keywords: [...keywords, keyword] });
}

/* ---------------------------------------------------------
 * 🛠 도구: 📊 시청 리포트 (최근 7일)
 * --------------------------------------------------------- */

/** 최근 7일 날짜 키(오래된 날 → 오늘)를 만듭니다. */
function getRecentDays() {
  const today = new Date();
  return Array.from({ length: REPORT_DAYS }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (REPORT_DAYS - 1 - index));
    const pad = (value) => String(value).padStart(2, '0');
    return { date, key: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` };
  });
}

/** 시청 기록을 최근 7일 기준으로 합산합니다. */
function computeReport() {
  const days = getRecentDays().map(({ date, key }) => ({ date, record: state.watchLog.days[key] }));
  const hours = Array(24).fill(0);
  const combos = {};
  days.forEach(({ record }) => {
    if (!record) return;
    record.hours?.forEach((minutes, hour) => { hours[hour] += minutes || 0; });
    Object.entries(record.combos || {}).forEach(([key, combo]) => {
      combos[key] = { names: combo.names, minutes: (combos[key]?.minutes || 0) + (combo.minutes || 0) };
    });
  });
  const daily = days.map(({ date, record }) => ({ date, minutes: record?.minutes || 0 }));
  const total = daily.reduce((sum, day) => sum + day.minutes, 0);
  const topCombo = Object.values(combos).sort((a, b) => b.minutes - a.minutes)[0] || null;
  return { daily, hours, total, topCombo };
}

/** 분을 '3시간 20분' / '45분' 형태로 바꿉니다. */
function formatMinutes(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}분`;
  return rest ? `${hours}시간 ${rest}분` : `${hours}시간`;
}

/** 시(0~23)를 '새벽 2시' / '오후 3시' / '밤 9시' 형태로 바꿉니다. */
function formatHour(hour) {
  const period = hour < 6 ? '새벽' : hour < 12 ? '오전' : hour < 18 ? '오후' : hour < 21 ? '저녁' : '밤';
  const clock = hour % 12 === 0 ? 12 : hour % 12;
  return `${period} ${clock}시`;
}

/** 리포트 영역을 그립니다: 요약 숫자 + 최근 7일 막대 + 시간대 막대 */
function renderReport() {
  const body = $('report-body');
  if (!body) return;
  if (!state.reportEnabled) {
    body.replaceChildren(createElement('p', 'chzzk-grid-report-empty', '꺼져 있어요. 스위치를 켜면 이때부터 쌓여요.'));
    return;
  }
  const report = computeReport();
  if (!report.total) {
    body.replaceChildren(createElement('p', 'chzzk-grid-report-empty', '아직 없어요. 멀티뷰를 1분 넘게 보면 쌓여요.'));
    return;
  }
  const peakHour = report.hours.indexOf(Math.max(...report.hours));
  body.replaceChildren(
    createReportStats(report, peakHour),
    createBarChart('최근 7일 시청 시간', report.daily.map((day, index) => ({
      value: day.minutes,
      label: index === REPORT_DAYS - 1 ? '오늘' : WEEKDAY_FORMATTER.format(day.date),
      tip: `${DAY_FORMATTER.format(day.date)} · ${formatMinutes(day.minutes)}`,
    })), REPORT_DAYS - 1, '', true),
    createBarChart('시간대별 시청', report.hours.map((minutes, hour) => ({
      value: minutes,
      label: hour % 6 === 0 ? `${hour}시` : '',
      tip: `${formatHour(hour)} · ${formatMinutes(minutes)}`,
    })), peakHour, `가장 많이 보는 시간: ${formatHour(peakHour)}`),
  );
}

/** 요약 숫자 3개(총 시청, 하루 평균, 가장 많이 본 조합) */
function createReportStats(report, peakHour) {
  const stats = createElement('div', 'chzzk-grid-report-stats');
  const stat = (label, value, detail) => {
    const item = createElement('div', 'chzzk-grid-report-stat');
    item.append(createElement('span', 'chzzk-grid-report-label', label), createElement('strong', '', value));
    if (detail) item.append(createElement('span', 'chzzk-grid-report-detail', detail));
    return item;
  };
  stats.append(
    stat('이번 주 총 시청', formatMinutes(report.total), `하루 평균 ${formatMinutes(Math.round(report.total / REPORT_DAYS))}`),
    stat('자주 보는 시간', formatHour(peakHour)),
  );
  if (report.topCombo) {
    const combo = stat('가장 많이 본 조합', report.topCombo.names, formatMinutes(report.topCombo.minutes));
    combo.classList.add('chzzk-grid-report-wide');
    stats.append(combo);
  }
  return stats;
}

/** 막대 그래프 하나(단일 계열): 바닥에 붙은 막대 + 아래 축 라벨 + 강조 막대 위 직접 라벨 */
function createBarChart(title, bars, highlightIndex, highlightText = '', centerLabels = false) {
  const figure = createElement('figure', 'chzzk-grid-bar-chart');
  figure.classList.toggle('chzzk-grid-bar-chart-centered', centerLabels);
  const caption = createElement('figcaption', '', title);
  if (highlightText) caption.append(createElement('span', 'chzzk-grid-report-detail', ` · ${highlightText}`));
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  const plot = createElement('div', 'chzzk-grid-bars');
  const axis = createElement('div', 'chzzk-grid-bar-axis');
  bars.forEach((bar, index) => {
    const column = createElement('div', 'chzzk-grid-bar-column');
    column.dataset.tip = bar.tip;
    column.setAttribute('aria-label', bar.tip);
    column.tabIndex = 0;
    const fill = createElement('div', 'chzzk-grid-bar');
    fill.style.height = `${(bar.value / max) * 100}%`;
    if (index === highlightIndex && bar.value) fill.classList.add('chzzk-grid-bar-highlight');
    column.append(fill);
    plot.append(column);
    axis.append(createElement('span', index === highlightIndex ? 'chzzk-grid-axis-strong' : '', bar.label));
  });
  figure.append(caption, plot, axis);
  return figure;
}

/** 막대에 마우스를 올리거나 키보드로 고르면 값 말풍선을 보여줍니다. */
function showChartTooltip(event) {
  const column = event.target.closest?.('.chzzk-grid-bar-column');
  const tooltip = $('chart-tooltip');
  if (!column) {
    tooltip.hidden = true;
    return;
  }
  tooltip.textContent = column.dataset.tip;
  tooltip.hidden = false;
  const rect = column.getBoundingClientRect();
  const left = Math.min(window.innerWidth - tooltip.offsetWidth - 8, Math.max(8, rect.left + rect.width / 2 - tooltip.offsetWidth / 2));
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${rect.top - tooltip.offsetHeight - 6 + window.scrollY}px`;
}

/** 시청 기록 켜기/끄기 */
async function toggleReport(event) {
  state.reportEnabled = event.target.checked;
  await chrome.storage.local.set({ [STORAGE_KEYS.REPORT]: { enabled: state.reportEnabled } });
  renderReport();
}

/** 🏆 업적 요약 한 줄: "업적 3 / 16개 · 최근: 올빼미" (자세한 건 대시보드 리포트) */
function renderAchievementSummary() {
  const summary = $('achievement-summary');
  if (!summary || typeof ACHIEVEMENTS === 'undefined') return;
  const unlocked = normalizeAchievementRecord(state.achievements).unlocked;
  const done = ACHIEVEMENTS.filter((achievement) => unlocked[achievement.id]);
  const latest = [...done].sort((a, b) => unlocked[b.id] - unlocked[a.id])[0];
  summary.textContent = `업적 ${done.length} / ${ACHIEVEMENTS.length}개${latest ? ` · 최근: ${latest.name}` : ' · 멀티뷰를 보면 하나씩 열려요'}`;
}

/** 🗳️ 채팅 투표 집계 켜기/끄기 (치지직 탭의 chat-vote.js가 바로 반영) */
async function toggleVote(event) {
  state.voteEnabled = event.target.checked;
  await chrome.storage.local.set({ [STORAGE_KEYS.VOTE]: { enabled: state.voteEnabled } });
  setToolsMessage(state.voteEnabled ? '채팅 투표 집계를 켰어요' : '채팅 투표 집계를 껐어요', 'success');
}

/** 시청 기록을 모두 지웁니다. */
async function resetReport() {
  if (!confirm('시청 기록을 모두 지울까요?')) return;
  await chrome.storage.local.set({ [STORAGE_KEYS.WATCH_LOG]: { days: {} } });
  setToolsMessage('시청 기록 지웠어요', 'success');
}

/* ---------------------------------------------------------
 * 🎬 하이라이트 앨범
 * --------------------------------------------------------- */

/** 저장된 하이라이트(채팅 폭발 순간 캡처)를 불러옵니다. */
async function loadHighlights() {
  try {
    const data = await chrome.storage.local.get(STORAGE_KEYS.HIGHLIGHTS);
    state.highlights = Array.isArray(data[STORAGE_KEYS.HIGHLIGHTS]) ? data[STORAGE_KEYS.HIGHLIGHTS] : [];
  } catch (error) {
    state.highlights = [];
  }
}

/** 하이라이트를 날짜별로 묶어 그립니다. */
function renderHighlights() {
  const list = $('highlight-list');
  if (!list) return;
  const items = [...state.highlights].sort((a, b) => b.at - a.at);
  let lastDay = '';
  const nodes = [];
  items.forEach((item) => {
    const day = formatHighlightDay(item.at);
    if (day !== lastDay) nodes.push(createElement('li', 'chzzk-grid-highlight-day', day));
    lastDay = day;
    nodes.push(createHighlightCard(item));
  });
  list.replaceChildren(...nodes);
  $('highlight-empty').hidden = items.length > 0;
  $('highlight-count').textContent = items.length ? `하이라이트 ${items.length}개` : '';
  $('highlight-clear-button').hidden = !items.length;
}

/** '오늘' / '어제' / '12월 3일 (수)' 형태의 날짜 제목을 만듭니다. */
function formatHighlightDay(time) {
  const date = new Date(time);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return '오늘';
  if (date.toDateString() === yesterday.toDateString()) return '어제';
  return DAY_FORMATTER.format(date);
}

/** 하이라이트 카드: 캡처 이미지 + 시간·채널·이유 + 방송 열기/삭제 버튼 */
function createHighlightCard(item) {
  const card = createElement('li', 'chzzk-grid-highlight');
  if (typeof item.image === 'string' && item.image.startsWith('data:image/jpeg;base64,')) {
    const image = createElement('img', 'chzzk-grid-highlight-image');
    image.src = item.image;
    image.alt = `${item.channelName} 하이라이트`;
    image.title = '눌러서 크게 / 작게 보기';
    image.addEventListener('click', () => card.classList.toggle('chzzk-grid-highlight-expanded'));
    card.append(image);
  }
  const info = createElement('div', 'chzzk-grid-highlight-info');
  const time = new Date(item.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  info.append(
    createElement('span', 'chzzk-grid-highlight-time', `${time}`),
    createElement('span', 'chzzk-grid-highlight-name', item.channelName),
    createElement('span', 'chzzk-grid-highlight-reason', item.reason === 'reaction' ? '반응 폭발' : '채팅 폭발'),
  );
  const actions = createElement('div', 'chzzk-grid-card-actions');
  actions.append(
    createPanelButton('방송 열기', '이 채널을 새 탭에서 엽니다', () => sendMessage({ type: 'OPEN_TABS', channelIds: [item.channelId] })),
    createPanelButton('삭제', '이 하이라이트를 삭제합니다', () => deleteHighlight(item.id), 'chzzk-grid-danger'),
  );
  card.append(info, actions);
  return card;
}

/** 하이라이트 하나를 삭제합니다. */
async function deleteHighlight(highlightId) {
  await loadHighlights();
  const remaining = state.highlights.filter((item) => item.id !== highlightId);
  await chrome.storage.local.set({ [STORAGE_KEYS.HIGHLIGHTS]: remaining });
}

/** 하이라이트를 모두 삭제합니다. */
async function clearHighlights() {
  if (!confirm('하이라이트를 모두 삭제할까요?')) return;
  await chrome.storage.local.set({ [STORAGE_KEYS.HIGHLIGHTS]: [] });
}

/* ---------------------------------------------------------
 * 설정
 * --------------------------------------------------------- */

/** 저장된 설정을 입력 폼에 채웁니다. */
async function loadSettingsForm() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  const settings = data[STORAGE_KEYS.SETTINGS] || {};
  $('chzzk-client-id').value = settings.chzzkClientId || '';
  $('chzzk-client-secret').value = settings.chzzkClientSecret || '';
  $('gemini-api-key').value = settings.geminiApiKey || '';
  $('gemini-model').value = settings.geminiModel || '';
  $('use-web-endpoint').checked = Boolean(settings.useWebEndpoint);
}

/** 입력 폼의 값을 설정으로 저장합니다. */
async function saveSettings(event) {
  event?.preventDefault();
  const settings = {
    chzzkClientId: $('chzzk-client-id').value.trim(),
    chzzkClientSecret: $('chzzk-client-secret').value.trim(),
    geminiApiKey: $('gemini-api-key').value.trim(),
    geminiModel: $('gemini-model').value.trim() || 'gemini-flash-latest',
    useWebEndpoint: $('use-web-endpoint').checked,
  };
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: settings });
    setSettingsMessage('저장했어요', 'success');
  } catch (error) {
    setSettingsMessage('저장이 안 됐어요', 'error');
  }
}

/** 저장 후 API 연결 상태를 점검합니다. */
async function testConnections() {
  await saveSettings();
  setSettingsMessage('연결 확인 중…');
  const response = await sendMessage({ type: 'TEST_CONNECTIONS' });
  if (!response.ok) {
    setSettingsMessage(response.error || '연결 실패', 'error');
    return;
  }
  setSettingsMessage(response.results.join('\n'), 'info');
}

/** 즐겨찾기를 제외한 기록을 삭제합니다. */
async function clearHistory() {
  if (!confirm('즐겨찾기를 제외한 모든 기록을 삭제할까요?')) return;
  await loadHistory();
  const remaining = state.history.filter((entry) => entry.favorite);
  await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: remaining });
  setSettingsMessage(`기록 ${state.history.length - remaining.length}개 지웠어요`, 'success');
}

/* ---------------------------------------------------------
 * 초기화
 * --------------------------------------------------------- */

/** [시연용] 사이드 패널에서 Alt+Shift+N을 누르면 첫 즐겨찾기 조합으로 알림을 미리 띄웁니다. */
async function handleNotificationDemoKey(event) {
  if (!event.altKey || !event.shiftKey || event.code !== 'KeyN') return;
  event.preventDefault();
  const response = await sendMessage({ type: 'TEST_COMBO_NOTIFICATION' });
  setStatus(response.ok ? '알림 미리보기 띄움' : (response.error || '알림이 안 떠요'), response.ok ? 'success' : 'error');
}

/** 버튼·입력 이벤트를 연결합니다. */
function bindEvents() {
  document.addEventListener('keydown', handleNotificationDemoKey);
  document.querySelectorAll('.chzzk-grid-tab').forEach((button) => {
    button.addEventListener('click', () => switchTab(button.dataset.tab));
  });
  $('search-input').addEventListener('input', (event) => applySearch(event.target.value));
  $('refresh-button').addEventListener('click', () => refreshLiveStatus(true));
  $('settings-form').addEventListener('submit', saveSettings);
  $('key-notice-settings').addEventListener('click', openKeySettings);
  $('test-button').addEventListener('click', testConnections);
  $('clear-button').addEventListener('click', clearHistory);
  $('highlight-clear-button').addEventListener('click', clearHighlights);
  document.querySelectorAll('[data-dashboard]').forEach((button) => {
    button.addEventListener('click', () => sendMessage({ type: 'OPEN_DASHBOARD', tab: button.dataset.dashboard }));
  });
  $('panel-window-button').addEventListener('click', openFloatPanel);
  document.addEventListener('scroll', hideLivePreview, true);
  window.addEventListener('blur', hideLivePreview);
  bindToolEvents();
}

/** 치지직 화면 위 미니 패널 안에서 열렸는지 (sidepanel.html?mode=float) */
function isFloatMode() {
  return new URLSearchParams(location.search).get('mode') === 'float';
}

/** 미니 패널 안이면: 이름 줄은 바깥 카드가 맡고, 배경은 치지직 페이지 배경색(content.js가 읽어 준 값)과 똑같이 맞춥니다. */
function applyPanelWindowMode() {
  if (!isFloatMode()) return;
  document.body.classList.add('chzzk-grid-panel-window', 'chzzk-grid-panel-float');
  $('panel-window-button').hidden = true;
  const background = new URLSearchParams(location.search).get('bg') || '';
  if (/^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(background)) {
    document.documentElement.style.setProperty('--chzzk-grid-page-bg', background);
  }
}

/** '띄우기' 버튼은 지금 보는 탭이 치지직일 때만 보입니다. */
async function updateFloatButton() {
  if (isFloatMode() || !chrome.tabs?.query) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    $('panel-window-button').hidden = !tab?.url?.startsWith(CHZZK_PAGE_PREFIX);
  } catch (error) {
    $('panel-window-button').hidden = true;
  }
}

/** 탭을 바꾸거나 주소가 바뀌면 '띄우기' 버튼을 다시 확인합니다. */
function watchActiveTab() {
  if (isFloatMode() || !chrome.tabs?.onActivated) return;
  chrome.tabs.onActivated.addListener(updateFloatButton);
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) updateFloatButton();
  });
  updateFloatButton();
}

/** '띄우기' 버튼: 지금 보는 치지직 탭 위에 미니 패널을 띄우고, 사이드 패널은 닫습니다. */
async function openFloatPanel() {
  const response = await sendMessage({ type: 'SHOW_FLOAT_PANEL' });
  if (!response.ok) {
    setStatus(response.error || '미니 패널을 못 띄웠어요', 'error');
    return;
  }
  window.close();
}

/** 도구 탭(키워드 알림·시청 리포트) 이벤트를 연결합니다. */
function bindToolEvents() {
  $('keyword-enabled').addEventListener('change', (event) => saveKeywordAlert({ enabled: event.target.checked }));
  $('keyword-notify').addEventListener('change', (event) => saveKeywordAlert({ notify: event.target.checked }));
  $('keyword-form').addEventListener('submit', addKeyword);
  $('report-enabled').addEventListener('change', toggleReport);
  $('vote-enabled').addEventListener('change', toggleVote);
  $('report-reset').addEventListener('click', resetReport);
  const reportBody = $('report-body');
  ['mouseover', 'focusin'].forEach((type) => reportBody.addEventListener(type, showChartTooltip));
  ['mouseleave', 'focusout'].forEach((type) => reportBody.addEventListener(type, () => { $('chart-tooltip').hidden = true; }));
}

/** 다른 곳(content.js/background.js)에서 기록이 바뀌면 목록을 다시 그립니다. */
function watchStorage() {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[STORAGE_KEYS.HISTORY]) {
      const next = changes[STORAGE_KEYS.HISTORY].newValue;
      state.history = Array.isArray(next) ? next : [];
      renderList();
    }
    if (changes[STORAGE_KEYS.HIGHLIGHTS]) {
      const next = changes[STORAGE_KEYS.HIGHLIGHTS].newValue;
      state.highlights = Array.isArray(next) ? next : [];
      renderHighlights();
    }
    if (changes[STORAGE_KEYS.ACHIEVEMENTS]) {
      state.achievements = changes[STORAGE_KEYS.ACHIEVEMENTS].newValue;
      renderAchievementSummary();
    }
    if (changes[STORAGE_KEYS.WATCH_LOG]) {
      const next = changes[STORAGE_KEYS.WATCH_LOG].newValue;
      state.watchLog = next?.days ? next : { days: {} };
      renderReport();
    }
    if (changes[STORAGE_KEYS.SETTINGS]) {
      applyAppConfig();
      refreshLiveStatus(true);
    }
  });
}

/**
 * 백그라운드에 물어 설정 탭을 숨길지(config.js의 SHOW_SETTINGS_TAB), 치지직 키 안내를 띄울지 정합니다.
 * config.js는 백그라운드만 읽습니다. (스토어 버전에는 파일이 없어서, 여기서 직접 불러오면 "파일 없음" 오류가 남음)
 */
async function applyAppConfig() {
  const response = await sendMessage({ type: 'GET_APP_CONFIG' });
  setKeyNoticeVisible(response?.ok && response.hasLiveSource === false);
  if (response?.showSettingsTab !== false) return;
  const settingsTab = document.querySelector('.chzzk-grid-tab[data-tab="settings"]');
  if (!settingsTab) return;
  settingsTab.hidden = true;
}

/**
 * 다른 페이지 안에 끼워진 채(iframe) 열렸다면, 우리 미니 패널이 준 확인표가 있을 때만 내용을 보여 줍니다.
 * (다른 사이트가 이 화면을 몰래 넣어 버튼을 누르게 만드는 것을 막기 위함)
 */
async function isAllowedToShow() {
  if (window.top === window) return true;
  const token = new URLSearchParams(location.search).get('token');
  if (!isFloatMode() || !token) return false;
  const response = await sendMessage({ type: 'CHECK_FLOAT_TOKEN', token });
  return Boolean(response.ok);
}

/** 사이드 패널 초기화 */
async function init() {
  if (!(await isAllowedToShow())) {
    document.body.replaceChildren();
    return;
  }
  await applyAppConfig();
  applyPanelWindowMode();
  watchActiveTab();
  bindEvents();
  watchStorage();
  await Promise.all([loadHistory(), loadHighlights(), loadTools(), loadSettingsForm()]);
  renderList();
  renderHighlights();
  renderTools();
  await refreshLiveStatus(false);
  setInterval(() => refreshLiveStatus(false), LIVE_REFRESH_INTERVAL_MS);
}

init();
