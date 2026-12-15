'use strict';

/* =========================================================
 * 치즈한판 dashboard.js (새 탭 대시보드)
 * - 📺 라이브: 내가 본 채널 중 방송 중 · 지금 다 모인 조합 · 인기 라이브 → 골라서 멀티뷰로 열기
 * - 🎬 하이라이트 갤러리 / 📊 시청 리포트(최근 9주) / 🔍 카테고리 탐색
 * - 라이브·카테고리는 background.js가 치지직 Open API로 불러옵니다
 * ========================================================= */

const STORAGE_KEYS = {
  HISTORY: 'history', HIGHLIGHTS: 'highlights', REPORT: 'watchReport', WATCH_LOG: 'watchLog', ALERTS: 'channelAlerts',
  ACHIEVEMENTS: 'achievements',
};
const RECOMMEND_DAYS = 30;
const MAX_RECOMMEND_CHANNELS = 4;
const MAX_BACKUP_FILE_BYTES = 30 * 1024 * 1024;
const TABS = ['live', 'highlights', 'report', 'explore'];
const SELECTION_TABS = ['live', 'explore'];
const MAX_SELECTION = 6;
const TOP_LIVE_PAGE_SIZE = 24;
const LIVE_REFRESH_INTERVAL_MS = 60 * 1000;
const HEATMAP_WEEKS = 9;
const HEAT_LEVELS = [
  { min: 0, label: '기록 없음' },
  { min: 1, label: '30분 미만' },
  { min: 30, label: '30분 ~ 1시간' },
  { min: 60, label: '1 ~ 2시간' },
  { min: 120, label: '2시간 이상' },
];
const POPULAR_CATEGORY_COUNT = 12;
const TOP_RANK_COUNT = 5;
const MAX_COMBO_CARDS = 6;
const CHANNEL_ID_PATTERN = /^[0-9a-f]{32}$/i;
const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];
const DAY_FORMATTER = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const CLOCK_FORMATTER = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit' });
const NUMBER_FORMATTER = new Intl.NumberFormat('ko-KR');

const state = {
  tab: 'live', history: [], highlights: [], watchLog: { days: {} }, reportEnabled: true,
  lives: [], livesFetchedAt: 0, liveError: '', loadingLives: false, liveQuery: '', topLimit: TOP_LIVE_PAGE_SIZE,
  selected: new Map(), galleryFilter: 'all', galleryItems: [], lightboxIndex: -1, channelAlerts: {},
  category: null, categoryResults: [], dragId: '', achievements: null,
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

/** 버튼을 생성합니다. */
function createButton(text, title, onClick, extraClass = '') {
  const button = createElement('button', `chzzk-grid-panel-button ${extraClass}`.trim(), text);
  button.type = 'button';
  button.title = title;
  button.addEventListener('click', onClick);
  return button;
}

/** 필터용 칩 버튼을 생성합니다. */
function createChip(text, active, onClick) {
  const chip = createElement('button', 'chzzk-grid-dash-chip', text);
  chip.type = 'button';
  chip.classList.toggle('chzzk-grid-dash-chip-active', active);
  chip.setAttribute('aria-pressed', String(active));
  chip.addEventListener('click', onClick);
  return chip;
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

/** 상단 상태 메시지를 표시합니다. */
function setMessage(text, type = 'info') {
  const element = $('dash-message');
  element.textContent = text;
  element.dataset.type = type;
}

/** 빈 상태 문구를 보여주거나 숨깁니다. */
function showEmpty(element, text) {
  element.textContent = text;
  element.hidden = !text;
}

/** 분을 '3시간 20분' / '45분' 형태로 바꿉니다. */
function formatMinutes(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}분`;
  return rest ? `${hours}시간 ${rest}분` : `${hours}시간`;
}

/** 날짜를 'YYYY-MM-DD' 키로 바꿉니다. (background.js와 같은 형식) */
function toDayKey(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 채널 정보를 멀티뷰 복원용 형태로 줄입니다. */
function toChannel(channel) {
  return { id: channel.id, name: channel.name || '추가된 채널', image: channel.image || '' };
}

/** 프로필 이미지(없으면 첫 글자) 원형 아바타를 만듭니다. */
function createAvatar(channel) {
  if (channel.image) {
    const image = createElement('img', 'chzzk-grid-dash-avatar');
    image.src = channel.image;
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    return image;
  }
  return createElement('span', 'chzzk-grid-dash-avatar', (channel.name || '?').slice(0, 1));
}

/* ---------------------------------------------------------
 * 데이터 불러오기
 * --------------------------------------------------------- */

/** 히스토리·하이라이트·시청 기록을 chrome.storage.local에서 불러옵니다. */
async function loadLocalData() {
  try {
    const data = await chrome.storage.local.get(Object.values(STORAGE_KEYS));
    state.history = Array.isArray(data[STORAGE_KEYS.HISTORY]) ? data[STORAGE_KEYS.HISTORY] : [];
    state.highlights = Array.isArray(data[STORAGE_KEYS.HIGHLIGHTS]) ? data[STORAGE_KEYS.HIGHLIGHTS] : [];
    state.watchLog = data[STORAGE_KEYS.WATCH_LOG]?.days ? data[STORAGE_KEYS.WATCH_LOG] : { days: {} };
    state.reportEnabled = data[STORAGE_KEYS.REPORT]?.enabled !== false;
    const alerts = data[STORAGE_KEYS.ALERTS];
    state.channelAlerts = alerts && typeof alerts === 'object' ? alerts : {};
    state.achievements = normalizeAchievementRecord(data[STORAGE_KEYS.ACHIEVEMENTS]);
  } catch (error) {
    setMessage('기록을 못 불러왔어요', 'error');
  }
}

/** 지금 방송 중인 라이브 목록을 불러와 라이브·탐색 탭을 다시 그립니다. */
async function loadLives(force = false) {
  if (state.loadingLives) return;
  state.loadingLives = true;
  $('live-refresh').disabled = true;
  if (!state.lives.length) setMessage('라이브 불러오는 중…');
  const response = await sendMessage({ type: 'FETCH_LIVE_LIST', force });
  state.loadingLives = false;
  $('live-refresh').disabled = false;
  if (response.ok) {
    state.lives = Array.isArray(response.lives) ? response.lives : [];
    state.livesFetchedAt = response.fetchedAt || Date.now();
    state.liveError = '';
    setMessage('');
  } else {
    state.liveError = response.error || '라이브 목록을 못 불러왔어요';
    setMessage(response.code === 'NO_KEY' ? '' : state.liveError, 'error');
  }
  $('key-notice').hidden = response.code !== 'NO_KEY';
  renderLiveTab();
  renderExploreTab();
}

/** 히스토리에 나온 채널을 모읍니다. (즐겨찾기 조합 → 최근 본 순) */
function getKnownChannels() {
  const known = new Map();
  [...state.history]
    .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || (b.lastViewedAt || 0) - (a.lastViewedAt || 0))
    .forEach((entry) => (entry.channels || []).forEach((channel) => {
      if (!known.has(channel.id)) known.set(channel.id, { ...channel, favorite: Boolean(entry.favorite) });
    }));
  return known;
}

/* ---------------------------------------------------------
 * 📺 라이브 탭
 * --------------------------------------------------------- */

/** 검색어(채널명·제목·카테고리·태그)에 맞는 방송인지 확인합니다. */
function matchesLiveQuery(live) {
  if (!state.liveQuery) return true;
  const text = [live.name, live.title, live.category, ...(live.tags || [])].join(' ').toLowerCase();
  return text.includes(state.liveQuery);
}

/** 라이브 탭 전체를 그립니다. */
function renderLiveTab() {
  const known = getKnownChannels();
  const liveById = new Map(state.lives.map((live) => [live.id, live]));
  renderCombos(liveById);
  renderSavedCombos(liveById);
  renderRecommendation(liveById);
  renderAlertChannels(liveById);
  const mine = state.lives
    .filter((live) => known.has(live.id) && matchesLiveQuery(live))
    .sort((a, b) => Number(known.get(b.id).favorite) - Number(known.get(a.id).favorite) || b.viewers - a.viewers);
  renderCards($('my-live-grid'), mine);
  $('my-live-count').textContent = state.lives.length ? `${mine.length}명` : '';
  showEmpty($('my-live-empty'), getMyLiveEmptyText(known, mine));
  const top = state.lives.filter(matchesLiveQuery);
  renderCards($('top-live-grid'), top.slice(0, state.topLimit));
  showEmpty($('top-live-empty'), state.lives.length && !top.length ? '검색 결과가 없어요' : '');
  $('top-live-more').hidden = top.length <= state.topLimit;
  $('live-updated').textContent = state.livesFetchedAt
    ? `${CLOCK_FORMATTER.format(state.livesFetchedAt)} 기준 · 방송 ${state.lives.length}개`
    : '';
}

/** '내가 본 채널' 영역이 비었을 때의 안내 문구를 고릅니다. */
function getMyLiveEmptyText(known, mine) {
  if (!state.lives.length || mine.length) return '';
  if (!known.size) return '아직 히스토리가 없어요.';
  if (state.liveQuery) return '검색 결과가 없어요';
  return `본 채널 ${known.size}명 중 지금 켠 사람이 없어요 (인기 ${state.lives.length}개 안에서 찾음)`;
}

/** 라이브 카드 목록을 그립니다. */
function renderCards(container, lives) {
  container.replaceChildren(...lives.map(createLiveCard));
}

/** 라이브 카드: 썸네일 + 채널·제목·카테고리. 누르면 멀티뷰 선택에 담기/빼기 */
function createLiveCard(live) {
  const card = createElement('article', 'chzzk-grid-dash-card');
  const selected = state.selected.has(live.id);
  card.dataset.id = live.id;
  card.tabIndex = 0;
  card.title = '눌러서 멀티뷰에 담기 / 빼기';
  card.setAttribute('role', 'button');
  card.setAttribute('aria-pressed', String(selected));
  card.classList.toggle('chzzk-grid-dash-card-selected', selected);
  card.append(createLiveThumb(live), createLiveInfo(live));
  card.addEventListener('click', (event) => {
    if (!event.target.closest('button')) toggleSelection(live);
  });
  card.addEventListener('keydown', (event) => {
    if (event.target !== card || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    toggleSelection(live);
  });
  return card;
}

/** 카드 윗부분: 방송 썸네일 + LIVE 배지 + 시청자 수 + 선택 표시 */
function createLiveThumb(live) {
  const thumb = createElement('div', 'chzzk-grid-dash-thumb');
  if (live.thumbnail && !live.adult) {
    const image = createElement('img');
    image.src = live.thumbnail;
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => image.remove());
    thumb.append(image);
  } else {
    thumb.append(createElement('span', 'chzzk-grid-dash-thumb-empty', live.adult ? '연령 제한 방송' : '미리보기 없음'));
  }
  // 치지직처럼 왼쪽 위에 "LIVE 8,252명" 한 덩어리
  const liveChip = createElement('span', 'chzzk-grid-dash-live-chip');
  liveChip.append(
    createElement('span', 'chzzk-grid-dash-live-label', 'LIVE'),
    createElement('span', 'chzzk-grid-dash-live-viewers', `${NUMBER_FORMATTER.format(live.viewers || 0)}명`),
  );
  thumb.append(liveChip, createElement('span', 'chzzk-grid-dash-check', '✓'));
  if (live.openedAt) {
    const elapsed = createElement('span', 'chzzk-grid-dash-thumb-elapsed', formatElapsed(live.openedAt));
    elapsed.title = `${formatStartTime(live.openedAt)} 방송 시작`;
    thumb.append(elapsed);
  }
  return thumb;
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

/** 카드 아랫부분 (치지직 방송 목록처럼): 왼쪽 아바타 / 오른쪽 방송 제목 · 채널명 · 카테고리 태그 (+ 마우스 올리면 알림 · 새 탭) */
function createLiveInfo(live) {
  const info = createElement('div', 'chzzk-grid-dash-card-info');
  const text = createElement('div', 'chzzk-grid-dash-card-text');
  const title = createElement('p', 'chzzk-grid-dash-card-title', live.title || '(제목 없음)');
  title.title = live.title || '';
  const tags = createElement('div', 'chzzk-grid-dash-card-tags');
  tags.append(...[live.category, ...(live.tags || []).slice(0, 2)].filter(Boolean)
    .map((tag) => createElement('span', 'chzzk-grid-dash-tag', tag)));
  text.append(title, createElement('strong', 'chzzk-grid-dash-card-name', live.name), tags);
  const actions = createElement('div', 'chzzk-grid-dash-card-actions');
  actions.append(
    createAlertButton(live),
    createButton('새 탭', '이 방송만 새 탭에서 열기', () => sendMessage({ type: 'OPEN_TABS', channelIds: [live.id] }), 'chzzk-grid-dash-icon-button'),
  );
  info.append(createAvatar(live), text, actions);
  return info;
}

/** 히스토리 조합 중 멤버가 모두 방송 중인 조합을 보여줍니다. (저장한 조합은 '저장한 조합'에서 따로 표시) */
function renderCombos(liveById) {
  const combos = state.history
    .filter((entry) => !entry.favorite && (entry.channels || []).length >= 2 && entry.channels.every((channel) => liveById.has(channel.id)))
    .sort((a, b) => (b.lastViewedAt || 0) - (a.lastViewedAt || 0))
    .slice(0, MAX_COMBO_CARDS);
  $('combo-section').hidden = !combos.length;
  $('combo-list').replaceChildren(...combos.map((entry) => createComboCard(entry, liveById)));
}

/** 다 모인 조합 카드: 아바타 묶음 + 이름 + 멀티뷰 버튼 */
function createComboCard(entry, liveById) {
  const channels = entry.channels.map((channel) => toChannel({ ...channel, ...liveById.get(channel.id) }));
  const card = createElement('div', 'chzzk-grid-dash-combo');
  const avatars = createElement('div', 'chzzk-grid-dash-combo-avatars');
  avatars.append(...channels.map(createAvatar));
  const names = createElement('div', 'chzzk-grid-dash-combo-names', `${entry.favorite ? '★ ' : ''}${channels.map((channel) => channel.name).join(' × ')}`);
  names.title = names.textContent;
  card.append(
    avatars,
    names,
    createButton('멀티뷰로 보기', '이 조합으로 멀티뷰를 엽니다', () => openMultiview(channels), 'chzzk-grid-primary'),
  );
  return card;
}

/* ---------------------------------------------------------
 * 멀티뷰 선택 바
 * --------------------------------------------------------- */

/** 카드를 멀티뷰 선택에 담거나 뺍니다. (최대 6개) */
function toggleSelection(live) {
  if (state.selected.has(live.id)) {
    state.selected.delete(live.id);
  } else if (state.selected.size >= MAX_SELECTION) {
    setMessage(`${MAX_SELECTION}개까지만 담을 수 있어요`, 'error');
    return;
  } else {
    state.selected.set(live.id, toChannel(live));
  }
  syncSelection();
}

/** 카드 선택 표시와 아래쪽 선택 바를 현재 선택 상태에 맞춥니다. */
function syncSelection() {
  document.querySelectorAll('.chzzk-grid-dash-card').forEach((card) => {
    const selected = state.selected.has(card.dataset.id);
    card.classList.toggle('chzzk-grid-dash-card-selected', selected);
    card.setAttribute('aria-pressed', String(selected));
  });
  const channels = [...state.selected.values()];
  $('selection-bar').hidden = !channels.length || !SELECTION_TABS.includes(state.tab);
  $('selection-picks').replaceChildren(...channels.map(createSelectionPick));
  $('selection-count').textContent = `${channels.length} / ${MAX_SELECTION}`;
  $('selection-open').textContent = channels.length === 1 ? '방송 보기' : `${channels.length}분할로 보기`;
  $('selection-save').disabled = channels.length < 2;
  $('selection-save').title = channels.length < 2 ? '2개 이상 담으면 조합으로 저장할 수 있어요' : '이름을 붙여 즐겨찾기 조합으로 저장합니다';
}

/** 선택 바의 채널 칩: 번호(멀티뷰 자리) + 아바타 + 이름 + 빼기. 끌어서 순서 변경 */
function createSelectionPick(channel, index) {
  const pick = createElement('span', 'chzzk-grid-dash-pick');
  pick.dataset.id = channel.id;
  pick.draggable = true;
  pick.tabIndex = 0;
  pick.title = `${index + 1}번 자리 · 끌어서 순서 바꾸기 (← → 키로도 가능)`;
  pick.append(
    createElement('span', 'chzzk-grid-dash-pick-no', String(index + 1)),
    createAvatar(channel),
    createElement('span', 'chzzk-grid-dash-pick-name', channel.name),
    createButton('✕', `${channel.name} 빼기`, () => { state.selected.delete(channel.id); syncSelection(); }, 'chzzk-grid-dash-pick-remove'),
  );
  pick.addEventListener('keydown', (event) => {
    if (event.target !== pick) return;
    if (event.key === 'ArrowLeft') moveSelection(channel.id, -1);
    if (event.key === 'ArrowRight') moveSelection(channel.id, 1);
  });
  bindPickDrag(pick);
  return pick;
}

/** 선택 바 칩의 끌어서 놓기(순서 바꾸기)를 연결합니다. */
function bindPickDrag(pick) {
  pick.addEventListener('dragstart', (event) => {
    state.dragId = pick.dataset.id;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', pick.dataset.id);
    pick.classList.add('chzzk-grid-dash-pick-dragging');
  });
  pick.addEventListener('dragend', () => {
    state.dragId = '';
    document.querySelectorAll('.chzzk-grid-dash-pick').forEach((item) => item.classList.remove('chzzk-grid-dash-pick-dragging', 'chzzk-grid-dash-pick-target'));
  });
  pick.addEventListener('dragover', (event) => {
    if (!state.dragId || state.dragId === pick.dataset.id) return;
    event.preventDefault();
    pick.classList.add('chzzk-grid-dash-pick-target');
  });
  pick.addEventListener('dragleave', () => pick.classList.remove('chzzk-grid-dash-pick-target'));
  pick.addEventListener('drop', (event) => {
    event.preventDefault();
    reorderSelection(state.dragId, pick.dataset.id);
  });
}

/** 담은 채널 하나를 다른 채널 자리로 옮깁니다. */
function reorderSelection(fromId, toId) {
  const ids = [...state.selected.keys()];
  const from = ids.indexOf(fromId);
  const to = ids.indexOf(toId);
  if (from < 0 || to < 0 || from === to) return;
  ids.splice(to, 0, ids.splice(from, 1)[0]);
  const channels = new Map(state.selected);
  state.selected = new Map(ids.map((id) => [id, channels.get(id)]));
  syncSelection();
}

/** 키보드(← →)로 담은 채널을 한 칸 옮기고, 옮긴 칩에 포커스를 유지합니다. */
function moveSelection(channelId, step) {
  const ids = [...state.selected.keys()];
  const target = ids[ids.indexOf(channelId) + step];
  if (!target) return;
  reorderSelection(channelId, target);
  document.querySelector(`.chzzk-grid-dash-pick[data-id="${channelId}"]`)?.focus();
}

/** 붙여 넣은 글(주소·ID)에서 32자리 채널 ID를 찾습니다. (없으면 빈 문자열) */
function extractChannelId(text) {
  const match = String(text || '').match(/(?:^|[^0-9a-f])([0-9a-f]{32})(?![0-9a-f])/i);
  return match ? match[1].toLowerCase() : '';
}

/** 채널 주소·ID로 목록에 없는 채널도 선택 바에 담습니다. */
async function addChannelByLink(event) {
  event.preventDefault();
  const input = $('channel-add-input');
  const channelId = extractChannelId(input.value);
  if (!channelId) {
    setMessage('채널 주소나 32자리 ID를 넣어 주세요', 'error');
    return;
  }
  if (event.submitter?.dataset.action === 'alert') {
    const channel = await resolveChannel(channelId);
    if (await setChannelAlert(channel, true)) input.value = '';
    return;
  }
  if (state.selected.has(channelId)) {
    setMessage('이미 담은 채널이에요');
    return;
  }
  if (state.selected.size >= MAX_SELECTION) {
    setMessage(`${MAX_SELECTION}개까지만 담을 수 있어요`, 'error');
    return;
  }
  const channel = await resolveChannel(channelId);
  state.selected.set(channelId, toChannel(channel));
  input.value = '';
  syncSelection();
  const note = channel.status === 'OPEN' ? '' : ' (방송 중은 아닌 것 같아요)';
  setMessage(`${channel.name} 담음${note}`, 'success');
}

/** 채널 ID로 이름·사진·방송 상태를 찾습니다. (라이브 목록 → 채널 정보 API 순) */
async function resolveChannel(channelId) {
  const live = state.lives.find((item) => item.id === channelId);
  if (live) return { ...live, status: 'OPEN' };
  const response = await sendMessage({ type: 'FETCH_LIVE_STATUS', channelIds: [channelId] });
  const status = response.ok ? response.statuses?.[channelId] : null;
  const known = getKnownChannels().get(channelId);
  return {
    id: channelId,
    name: status?.name || known?.name || '추가된 채널',
    image: status?.image || known?.image || '',
    status: status?.status || 'UNKNOWN',
  };
}

/** 채널 순서와 무관한 조합 키 (background.js와 같은 규칙) */
function buildComboKey(channels) {
  return channels.map((channel) => channel.id).sort().join('+');
}

/** 담은 채널을 이름을 붙여 즐겨찾기 조합으로 저장합니다. */
async function saveSelectionCombo() {
  const channels = [...state.selected.values()];
  if (channels.length < 2) {
    setMessage('2개 이상 담아야 저장돼요', 'error');
    return;
  }
  const existing = state.history.find((entry) => entry.comboKey === buildComboKey(channels));
  const title = prompt('조합 이름 (예: 롤 친구들)', existing?.title || '');
  if (title === null) return;
  const response = await sendMessage({ type: 'SAVE_FAVORITE_COMBO', channels, title });
  if (!response.ok) {
    setMessage(response.error || '저장이 안 됐어요', 'error');
    return;
  }
  const label = title.trim() ? `'${title.trim()}'` : '이';
  setMessage(`${label} 조합 저장했어요`, 'success');
}

/** 즐겨찾기(저장한) 조합 목록을 그립니다. */
function renderSavedCombos(liveById) {
  const favorites = state.history
    .filter((entry) => entry.favorite && (entry.channels || []).length)
    .sort((a, b) => (b.lastViewedAt || 0) - (a.lastViewedAt || 0));
  // 멤버가 모두 방송 중인 조합이 맨 앞에 오도록 CSS order 사용 (createSavedCombo)
  $('saved-section').hidden = !favorites.length;
  $('saved-list').replaceChildren(...favorites.map((entry) => createSavedCombo(entry, liveById)));
}

/** 저장한 조합 한 줄: 아바타 + 이름 + 방송 중 인원 + 담기 / 바로 보기 */
function createSavedCombo(entry, liveById) {
  const channels = entry.channels.map((channel) => toChannel({ ...channel, ...liveById.get(channel.id) }));
  const liveCount = channels.filter((channel) => liveById.has(channel.id)).length;
  const item = createElement('div', 'chzzk-grid-dash-combo chzzk-grid-dash-saved');
  item.classList.toggle('chzzk-grid-dash-saved-all', liveCount === channels.length);
  if (liveCount === channels.length) item.style.order = '-1';
  const avatars = createElement('div', 'chzzk-grid-dash-combo-avatars');
  avatars.append(...channels.map(createAvatar));
  const text = createElement('div', 'chzzk-grid-dash-saved-text');
  const name = createElement('strong', 'chzzk-grid-dash-combo-names', entry.title || channels.map((channel) => channel.name).join(' × '));
  name.title = channels.map((channel) => channel.name).join(' × ');
  const allLive = liveCount === channels.length;
  text.append(name, createElement('span', allLive ? 'chzzk-grid-dash-saved-badge' : 'chzzk-grid-dash-muted', allLive ? '전원 방송 중' : `${channels.length}명 중 ${liveCount}명 방송 중`));
  item.append(
    avatars,
    text,
    createButton('담기', '아래 선택 바로 불러옵니다 (순서를 바꾸거나 더 담을 수 있어요)', () => loadComboToSelection(channels)),
    createButton('보기', '이 조합으로 바로 멀티뷰를 엽니다', () => openMultiview(channels), 'chzzk-grid-primary'),
  );
  return item;
}

/** 저장한 조합을 선택 바로 불러옵니다. (지금 담은 것은 비움) */
function loadComboToSelection(channels) {
  state.selected = new Map(channels.slice(0, MAX_SELECTION).map((channel) => [channel.id, channel]));
  syncSelection();
  setMessage('조합을 담았어요', 'success');
}

/** 선택한 채널로 멀티뷰를 엽니다. (1개면 그냥 새 탭) */
async function openSelection() {
  const channels = [...state.selected.values()];
  if (!channels.length) return;
  const opened = channels.length === 1
    ? await sendMessage({ type: 'OPEN_TABS', channelIds: [channels[0].id] })
    : await openMultiview(channels);
  if (!opened?.ok) return;
  state.selected.clear();
  syncSelection();
}

/** 채널 목록으로 새 탭에서 멀티뷰를 엽니다. */
async function openMultiview(channels) {
  if (!channels.length) return { ok: false };
  const response = await sendMessage({ type: 'RESTORE_MULTIVIEW', channels });
  if (!response.ok) {
    setMessage(response.error || '멀티뷰를 못 열었어요', 'error');
    return response;
  }
  setMessage('새 탭에서 여는 중…', 'success');
  return response;
}

/* ---------------------------------------------------------
 * 🔔 채널 방송 알림 · 🎲 오늘의 추천 조합
 * --------------------------------------------------------- */

/** 카드의 '알림' 버튼: 이 채널이 방송을 켜면 알림 받기 (켜고 끄기) */
function createAlertButton(live) {
  const enabled = Boolean(state.channelAlerts[live.id]);
  const button = createButton('알림', enabled ? '방송 알림 끄기' : '이 채널이 방송을 켜면 알림 받기', () => setChannelAlert(live, !enabled), 'chzzk-grid-dash-icon-button chzzk-grid-dash-alert-button');
  button.classList.toggle('chzzk-grid-dash-alert-on', enabled);
  button.setAttribute('aria-pressed', String(enabled));
  return button;
}

/** 채널 방송 알림을 켜거나 끕니다. (저장소가 바뀌면 화면이 다시 그려짐) */
async function setChannelAlert(channel, enabled) {
  const response = await sendMessage({ type: 'SET_CHANNEL_ALERT', channel: toChannel(channel), enabled });
  if (!response.ok) {
    setMessage(response.error || '알림 설정이 안 바뀌었어요', 'error');
    return false;
  }
  setMessage(enabled ? `${channel.name} 알림 켬` : `${channel.name} 알림 끔`, 'success');
  return true;
}

/** 알림 받는 채널 칩 목록: 방송 중이면 빨간 점 */
function renderAlertChannels(liveById) {
  const entries = Object.entries(state.channelAlerts)
    .sort((a, b) => Number(liveById.has(b[0])) - Number(liveById.has(a[0])) || (a[1].addedAt || 0) - (b[1].addedAt || 0));
  $('alert-section').hidden = !entries.length;
  $('alert-list').replaceChildren(...entries.map(([id, alert]) => {
    const isLive = liveById.has(id);
    const chip = createElement('span', 'chzzk-grid-dash-chip chzzk-grid-dash-alert-chip');
    chip.classList.toggle('chzzk-grid-dash-alert-live', isLive);
    chip.append(
      createElement('span', 'chzzk-grid-dash-alert-dot', isLive ? '●' : '○'),
      createElement('span', '', `${alert.name}${isLive ? ' · 방송 중' : ''}`),
      createButton('✕', `${alert.name} 알림 끄기`, () => setChannelAlert({ id, ...alert }, false), 'chzzk-grid-dash-pick-remove'),
    );
    return chip;
  }));
}

/** 최근 30일 시청 기록에서 채널별 시청 시간을 합칩니다. */
function sumRecentChannelMinutes() {
  const totals = {};
  const now = new Date();
  for (let offset = 0; offset < RECOMMEND_DAYS; offset += 1) {
    const day = state.watchLog.days[toDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset))];
    Object.entries(day?.channels || {}).forEach(([id, channel]) => {
      totals[id] = (totals[id] || 0) + (channel?.minutes || 0);
    });
  }
  return totals;
}

/** 자주 본 채널 중 지금 방송 중인 채널(최대 4명)로 추천 조합을 만듭니다. */
function renderRecommendation(liveById) {
  const channels = Object.entries(sumRecentChannelMinutes())
    .filter(([id, minutes]) => minutes > 0 && liveById.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_RECOMMEND_CHANNELS)
    .map(([id]) => toChannel(liveById.get(id)));
  $('recommend-section').hidden = channels.length < 2;
  if (channels.length < 2) {
    $('recommend-list').replaceChildren();
    return;
  }
  const card = createElement('div', 'chzzk-grid-dash-combo chzzk-grid-dash-recommend');
  const avatars = createElement('div', 'chzzk-grid-dash-combo-avatars');
  avatars.append(...channels.map(createAvatar));
  const text = createElement('div', 'chzzk-grid-dash-saved-text');
  text.append(
    createElement('strong', 'chzzk-grid-dash-combo-names', channels.map((channel) => channel.name).join(' × ')),
    createElement('span', 'chzzk-grid-dash-muted', `자주 보는 ${channels.length}명이 켰어요`),
  );
  card.append(
    avatars,
    text,
    createButton('담기', '아래 선택 바로 불러옵니다', () => loadComboToSelection(channels)),
    createButton('보기', '이 조합으로 바로 멀티뷰를 엽니다', () => openMultiview(channels), 'chzzk-grid-primary'),
  );
  $('recommend-list').replaceChildren(card);
}

/* ---------------------------------------------------------
 * 💾 기록 백업 / 불러오기
 * --------------------------------------------------------- */

/** 백업 창 안의 상태 메시지 */
function setBackupMessage(text, type = 'info') {
  $('backup-message').textContent = text;
  $('backup-message').dataset.type = type;
}

/** 백업 창을 엽니다. */
function openBackupDialog() {
  setBackupMessage('');
  if (!$('backup-dialog').open) $('backup-dialog').showModal();
}

/** 바이트 수를 '1.2MB' / '340KB' 형태로 바꿉니다. */
function formatBytes(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

/** 기록을 JSON 파일로 내려받습니다. */
async function exportBackupFile() {
  setBackupMessage('백업 만드는 중…');
  const response = await sendMessage({ type: 'EXPORT_BACKUP', includeHighlights: $('backup-include-highlights').checked });
  if (!response.ok) {
    setBackupMessage(response.error || '백업 파일을 못 만들었어요', 'error');
    return;
  }
  const blob = new Blob([JSON.stringify(response.backup)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = createElement('a');
  link.href = url;
  link.download = `치즈한판_백업_${toDayKey(new Date()).replaceAll('-', '')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setBackupMessage(`백업 저장했어요 (${formatBytes(blob.size)})`, 'success');
}

/** 고른 백업 파일을 읽어 불러옵니다. (합치기 / 바꾸기) */
async function importBackupFile(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  if (file.size > MAX_BACKUP_FILE_BYTES) {
    setBackupMessage('파일이 너무 커요 (최대 30MB)', 'error');
    return;
  }
  let backup;
  try {
    backup = JSON.parse(await file.text());
  } catch (error) {
    setBackupMessage('백업 파일(JSON)을 읽을 수 없어요', 'error');
    return;
  }
  const mode = document.querySelector('input[name="backup-mode"]:checked')?.value === 'replace' ? 'replace' : 'merge';
  if (mode === 'replace' && !confirm('지금 기록을 백업 파일 내용으로 바꿀까요? 되돌릴 수 없어요')) return;
  setBackupMessage('불러오는 중…');
  const response = await sendMessage({ type: 'IMPORT_BACKUP', backup, mode });
  if (!response.ok) {
    setBackupMessage(response.error || '못 불러왔어요', 'error');
    return;
  }
  const counts = response.counts || {};
  setBackupMessage(`불러왔어요 · 히스토리 ${counts.history || 0}개 · 하이라이트 ${counts.highlights || 0}개 · 시청 기록 ${counts.days || 0}일`, 'success');
}

/** 백업 창 이벤트를 연결합니다. */
function bindBackupEvents() {
  $('backup-open').addEventListener('click', openBackupDialog);
  $('backup-close').addEventListener('click', () => $('backup-dialog').close());
  $('backup-export').addEventListener('click', exportBackupFile);
  $('backup-import').addEventListener('click', () => $('backup-file').click());
  $('backup-file').addEventListener('change', importBackupFile);
}

/** 주소의 #탭 이름을 읽어 탭을 엽니다. (#backup이면 라이브 탭 + 백업 창) */
function handleHash() {
  const tab = location.hash.slice(1);
  if (tab !== 'backup') {
    switchTab(tab);
    return;
  }
  switchTab('live');
  openBackupDialog();
}

/* ---------------------------------------------------------
 * 🎬 하이라이트 갤러리
 * --------------------------------------------------------- */

/** 하이라이트 이미지가 안전한 형식인지 확인합니다. */
function isValidImage(image) {
  return typeof image === 'string' && image.startsWith('data:image/jpeg;base64,');
}

/** '반응 폭발' / '채팅 폭발' 이유 문구 */
function getReasonText(item) {
  return item.reason === 'reaction' ? '반응 폭발' : '채팅 폭발';
}

/** 갤러리(채널 필터 + 사진 격자)를 그립니다. */
function renderGallery() {
  const all = [...state.highlights].sort((a, b) => b.at - a.at);
  if (state.galleryFilter !== 'all' && !all.some((item) => item.channelId === state.galleryFilter)) state.galleryFilter = 'all';
  renderGalleryFilters(all);
  state.galleryItems = state.galleryFilter === 'all' ? all : all.filter((item) => item.channelId === state.galleryFilter);
  $('gallery-grid').replaceChildren(...state.galleryItems.map(createGalleryCard));
  $('gallery-empty').hidden = all.length > 0;
  if ($('lightbox').open) {
    state.lightboxIndex = Math.min(state.lightboxIndex, state.galleryItems.length - 1);
    renderLightbox();
  }
}

/** 채널별 필터 칩: 전체 + 하이라이트가 많은 채널 순 */
function renderGalleryFilters(all) {
  if (!all.length) {
    $('gallery-filters').replaceChildren();
    return;
  }
  const counts = new Map();
  all.forEach((item) => {
    const current = counts.get(item.channelId) || { name: item.channelName, count: 0 };
    counts.set(item.channelId, { ...current, count: current.count + 1 });
  });
  const chips = [createChip(`전체 ${all.length}`, state.galleryFilter === 'all', () => setGalleryFilter('all'))];
  [...counts.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .forEach(([id, info]) => chips.push(createChip(`${info.name} ${info.count}`, state.galleryFilter === id, () => setGalleryFilter(id))));
  $('gallery-filters').replaceChildren(...chips);
}

/** 갤러리 필터를 바꿉니다. */
function setGalleryFilter(channelId) {
  state.galleryFilter = channelId;
  renderGallery();
}

/** 갤러리 사진 카드: 누르면 크게 보기 */
function createGalleryCard(item, index) {
  const card = createElement('button', 'chzzk-grid-dash-shot');
  card.type = 'button';
  card.title = '크게 보기';
  if (isValidImage(item.image)) {
    const image = createElement('img');
    image.src = item.image;
    image.alt = `${item.channelName} 하이라이트`;
    image.loading = 'lazy';
    card.append(image);
  }
  const caption = createElement('span', 'chzzk-grid-dash-shot-caption');
  caption.append(
    createElement('strong', '', item.channelName),
    createElement('span', '', `${getReasonText(item)} · ${DATE_TIME_FORMATTER.format(item.at)}`),
  );
  card.append(caption);
  card.addEventListener('click', () => openLightbox(index));
  return card;
}

/** 하이라이트를 크게 보는 창을 엽니다. */
function openLightbox(index) {
  state.lightboxIndex = index;
  renderLightbox();
  if (!$('lightbox').open) $('lightbox').showModal();
}

/** 크게 보기 창의 사진·정보·이전/다음 버튼을 갱신합니다. */
function renderLightbox() {
  const items = state.galleryItems;
  const item = items[state.lightboxIndex];
  if (!item) {
    closeLightbox();
    return;
  }
  $('lightbox-image').src = isValidImage(item.image) ? item.image : '';
  $('lightbox-image').alt = `${item.channelName} 하이라이트`;
  $('lightbox-info').replaceChildren(
    createElement('strong', '', item.channelName),
    createElement('span', '', `${getReasonText(item)} · ${DATE_TIME_FORMATTER.format(item.at)} · ${state.lightboxIndex + 1} / ${items.length}`),
  );
  $('lightbox-prev').disabled = state.lightboxIndex <= 0;
  $('lightbox-next').disabled = state.lightboxIndex >= items.length - 1;
}

/** 이전(-1) / 다음(+1) 하이라이트로 이동합니다. */
function moveLightbox(step) {
  const next = state.lightboxIndex + step;
  if (next < 0 || next >= state.galleryItems.length) return;
  state.lightboxIndex = next;
  renderLightbox();
}

/** 크게 보기 창을 닫습니다. */
function closeLightbox() {
  if ($('lightbox').open) $('lightbox').close();
  state.lightboxIndex = -1;
}

/** 크게 보기 창 키보드: ← → 로 넘기기 (Esc 닫기는 dialog 기본 동작) */
function handleLightboxKey(event) {
  if (event.key === 'ArrowLeft') moveLightbox(-1);
  if (event.key === 'ArrowRight') moveLightbox(1);
}

/** 지금 보고 있는 하이라이트를 jpg 파일로 저장합니다. */
function downloadHighlight() {
  const item = state.galleryItems[state.lightboxIndex];
  if (!item || !isValidImage(item.image)) return;
  const date = new Date(item.at);
  const pad = (value) => String(value).padStart(2, '0');
  const stamp = `${toDayKey(date).replaceAll('-', '')}_${pad(date.getHours())}${pad(date.getMinutes())}`;
  const safeName = String(item.channelName || '채널').replace(/[\\/:*?"<>|]/g, '_');
  const link = createElement('a');
  link.href = item.image;
  link.download = `치즈한판_하이라이트_${safeName}_${stamp}.jpg`;
  link.click();
}

/** 지금 보고 있는 하이라이트를 삭제합니다. (저장소가 바뀌면 갤러리가 다시 그려짐) */
async function deleteCurrentHighlight() {
  const item = state.galleryItems[state.lightboxIndex];
  if (!item || !confirm('이 하이라이트를 삭제할까요?')) return;
  const data = await chrome.storage.local.get(STORAGE_KEYS.HIGHLIGHTS);
  const list = Array.isArray(data[STORAGE_KEYS.HIGHLIGHTS]) ? data[STORAGE_KEYS.HIGHLIGHTS] : [];
  await chrome.storage.local.set({ [STORAGE_KEYS.HIGHLIGHTS]: list.filter((highlight) => highlight.id !== item.id) });
}

/** 크게 보기 창에서 보고 있는 채널의 방송을 새 탭으로 엽니다. */
function openLightboxChannel() {
  const item = state.galleryItems[state.lightboxIndex];
  if (item) sendMessage({ type: 'OPEN_TABS', channelIds: [item.channelId] });
}

/* ---------------------------------------------------------
 * 📊 시청 리포트 (최근 9주)
 * --------------------------------------------------------- */

/** 히트맵에 쓸 날짜 목록: 이번 주 토요일까지 9주(63일), 일요일부터 시작 */
function getHeatmapDays() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const totalDays = HEATMAP_WEEKS * 7;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (6 - today.getDay()) - totalDays + 1);
  return Array.from({ length: totalDays }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    const key = toDayKey(date);
    return { date, key, future: date > today, today: date.getTime() === today.getTime(), minutes: state.watchLog.days[key]?.minutes || 0 };
  });
}

/** 9주 기록을 합산합니다: 총 시간, 시청한 날, 최장 연속, 요일별, 채널·조합 순위 */
function computeLongReport(days) {
  const channels = {};
  const combos = {};
  const weekdays = Array(7).fill(0);
  let total = 0;
  let activeDays = 0;
  let streak = 0;
  let bestStreak = 0;
  days.filter((day) => !day.future).forEach((day) => {
    total += day.minutes;
    weekdays[day.date.getDay()] += day.minutes;
    streak = day.minutes ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
    if (day.minutes) activeDays += 1;
    const record = state.watchLog.days[day.key];
    addMinutes(channels, record?.channels, 'name');
    addMinutes(combos, record?.combos, 'names');
  });
  return { total, activeDays, bestStreak, weekdays, channels: rankTop(channels), combos: rankTop(combos) };
}

/** 하루 기록(채널별·조합별 분)을 합계에 더합니다. */
function addMinutes(target, source, nameKey) {
  Object.entries(source || {}).forEach(([key, value]) => {
    target[key] = { label: value?.[nameKey] || target[key]?.label || '알 수 없음', minutes: (target[key]?.minutes || 0) + (value?.minutes || 0) };
  });
}

/** 합계를 많이 본 순으로 상위 5개만 남깁니다. */
function rankTop(totals) {
  return Object.entries(totals)
    .map(([id, value]) => ({ id, ...value }))
    .filter((item) => item.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, TOP_RANK_COUNT);
}

/** 리포트 탭을 그립니다. */
function renderReport() {
  const body = $('dash-report-body');
  if (!state.reportEnabled) {
    body.replaceChildren(createEmptyBlock('시청 기록이 꺼져 있어요', '사이드 패널 도구 탭에서 켤 수 있어요.'));
    return;
  }
  const days = getHeatmapDays();
  const report = computeLongReport(days);
  if (!report.total) {
    body.replaceChildren(createEmptyBlock('아직 시청 기록이 없어요', '멀티뷰를 1분 넘게 보면 쌓여요.'));
    return;
  }
  const columns = createElement('div', 'chzzk-grid-dash-report-columns');
  columns.append(
    createHeatmap(days),
    createRankList('가장 많이 본 채널', report.channels, false),
    createRankList('가장 많이 본 조합', report.combos, true),
  );
  body.replaceChildren(createLongStats(report), columns);
}

/* ---------- 🏆 업적 배지 (목록은 achievements.js, 숫자는 background.js가 쌓음) ---------- */

/** 업적 숫자 + 지금 기록에서 바로 셀 수 있는 숫자(조합 · 즐겨찾기 · 하이라이트) 중 큰 값 */
function getAchievementStats() {
  const stats = { ...(state.achievements?.stats || {}) };
  const raise = (name, value) => { stats[name] = Math.max(Number(stats[name]) || 0, value); };
  raise('comboCount', state.history.length);
  raise('favoriteCount', state.history.filter((entry) => entry.favorite).length);
  raise('highlightCount', state.highlights.length);
  return stats;
}

function renderAchievements() {
  const grid = $('achievement-grid');
  if (!grid || typeof ACHIEVEMENTS === 'undefined') return;
  const stats = getAchievementStats();
  const unlocked = state.achievements?.unlocked || {};
  const sorted = [...ACHIEVEMENTS].sort((a, b) => (unlocked[b.id] ? 1 : 0) - (unlocked[a.id] ? 1 : 0));
  grid.replaceChildren(...sorted.map((achievement) => createBadgeCard(achievement, stats, unlocked[achievement.id])));
  const count = ACHIEVEMENTS.filter((achievement) => unlocked[achievement.id]).length;
  $('achievement-count').textContent = `${count} / ${ACHIEVEMENTS.length}개 달성`;
}

function createBadgeCard(achievement, stats, unlockedAt) {
  const card = createElement('article', `chzzk-grid-dash-badge${unlockedAt ? ' chzzk-grid-dash-badge-done' : ''}`);
  const medal = createElement('span', 'chzzk-grid-dash-badge-medal', achievement.glyph);
  medal.dataset.length = String(Math.min(achievement.glyph.length, 4));
  const info = createElement('div', 'chzzk-grid-dash-badge-info');
  info.append(createElement('strong', '', achievement.name), createElement('span', 'chzzk-grid-dash-muted', achievement.desc));
  if (unlockedAt) {
    info.append(createElement('span', 'chzzk-grid-dash-badge-date', `${DAY_FORMATTER.format(new Date(unlockedAt))} 달성`));
  } else {
    const value = getAchievementValue(stats, achievement);
    const track = createElement('span', 'chzzk-grid-dash-badge-track');
    const bar = createElement('span', 'chzzk-grid-dash-badge-bar');
    bar.style.width = `${Math.min(100, Math.round((value / achievement.goal) * 100))}%`;
    track.append(bar);
    info.append(track, createElement('span', 'chzzk-grid-dash-badge-progress', formatAchievementProgress(achievement, value)));
  }
  card.append(medal, info);
  card.title = unlockedAt ? `${achievement.name} — 달성!` : `${achievement.name} — ${achievement.desc}`;
  return card;
}

/** 제목 + 설명으로 된 빈 상태 블록 */
function createEmptyBlock(title, text) {
  const block = createElement('div', 'chzzk-grid-dash-empty');
  block.append(createElement('p', 'chzzk-grid-empty-title', title), createElement('p', '', text));
  return block;
}

/** 요약 숫자 4개 */
function createLongStats(report) {
  const peakWeekday = report.weekdays.indexOf(Math.max(...report.weekdays));
  const stats = createElement('div', 'chzzk-grid-report-stats chzzk-grid-dash-stats');
  [
    ['최근 9주 총 시청', formatMinutes(report.total), `시청한 날 하루 평균 ${formatMinutes(Math.round(report.total / Math.max(1, report.activeDays)))}`],
    ['멀티뷰 본 날', `${report.activeDays}일`, `최근 ${HEATMAP_WEEKS * 7}일 중`],
    ['최장 연속 시청', `${report.bestStreak}일`, '하루도 안 빠지고'],
    ['가장 많이 보는 요일', `${WEEKDAY_NAMES[peakWeekday]}요일`, formatMinutes(report.weekdays[peakWeekday])],
  ].forEach(([label, value, detail]) => {
    const item = createElement('div', 'chzzk-grid-report-stat');
    item.append(createElement('span', 'chzzk-grid-report-label', label), createElement('strong', '', value), createElement('span', 'chzzk-grid-report-detail', detail));
    stats.append(item);
  });
  return stats;
}

/** 시청 시간(분)을 히트맵 단계(0~4)로 바꿉니다. */
function getHeatLevel(minutes) {
  for (let level = HEAT_LEVELS.length - 1; level > 0; level -= 1) {
    if (minutes >= HEAT_LEVELS[level].min) return level;
  }
  return 0;
}

/** 달력 히트맵: 세로 = 요일, 가로 = 주, 칸 색이 진할수록 오래 봄 */
function createHeatmap(days) {
  const figure = createElement('figure', 'chzzk-grid-dash-heatmap');
  figure.append(createElement('figcaption', '', '날짜별 시청 시간'));
  const months = createElement('div', 'chzzk-grid-dash-heatmap-months');
  for (let week = 0; week < HEATMAP_WEEKS; week += 1) {
    const weekDays = days.slice(week * 7, week * 7 + 7);
    const first = weekDays.find((day) => day.date.getDate() === 1) || (week === 0 ? weekDays[0] : null);
    months.append(createElement('span', '', first ? `${first.date.getMonth() + 1}월` : ''));
  }
  const weekdays = createElement('div', 'chzzk-grid-dash-heatmap-weekdays');
  WEEKDAY_NAMES.forEach((name, index) => weekdays.append(createElement('span', '', index % 2 ? name : '')));
  const grid = createElement('div', 'chzzk-grid-dash-heatmap-grid');
  grid.append(...days.map(createHeatCell));
  const body = createElement('div', 'chzzk-grid-dash-heatmap-body');
  body.append(weekdays, grid);
  figure.append(months, body, createHeatLegend());
  return figure;
}

/** 히트맵 칸 하나 (마우스를 올리면 날짜·시간 말풍선) */
function createHeatCell(day) {
  const cell = createElement('span', `chzzk-grid-dash-heat chzzk-grid-dash-heat-${getHeatLevel(day.minutes)}`);
  if (day.future) {
    cell.classList.add('chzzk-grid-dash-heat-future');
    return cell;
  }
  const tip = `${DAY_FORMATTER.format(day.date)} · ${day.minutes ? formatMinutes(day.minutes) : '기록 없음'}`;
  cell.dataset.tip = day.today ? `오늘 · ${tip}` : tip;
  cell.setAttribute('aria-label', cell.dataset.tip);
  cell.classList.toggle('chzzk-grid-dash-heat-today', day.today);
  if (day.minutes) cell.tabIndex = 0;
  return cell;
}

/** 히트맵 범례: 적음 □□□□□ 많음 */
function createHeatLegend() {
  const legend = createElement('div', 'chzzk-grid-dash-heat-legend');
  legend.append(createElement('span', '', '적음'));
  HEAT_LEVELS.forEach((level, index) => {
    const cell = createElement('span', `chzzk-grid-dash-heat chzzk-grid-dash-heat-${index}`);
    cell.dataset.tip = level.label;
    cell.setAttribute('aria-label', level.label);
    legend.append(cell);
  });
  legend.append(createElement('span', '', '많음'));
  return legend;
}

/** 순위 목록(가로 막대): 채널 또는 조합 */
function createRankList(title, items, isCombo) {
  const section = createElement('section', 'chzzk-grid-dash-rank');
  section.append(createElement('h3', '', title));
  const list = createElement('ol', 'chzzk-grid-dash-rank-list');
  const max = Math.max(1, ...items.map((item) => item.minutes));
  items.forEach((item, index) => list.append(createRankItem(item, index, max, isCombo)));
  if (!items.length) list.append(createElement('li', 'chzzk-grid-dash-muted', '기록 없음'));
  section.append(list);
  return section;
}

/** 순위 한 줄: 순위·이름·시간 + 막대 + (채널) 새 탭 / (조합) 다시 보기 버튼 */
function createRankItem(item, index, max, isCombo) {
  const row = createElement('li', 'chzzk-grid-dash-rank-item');
  const head = createElement('div', 'chzzk-grid-dash-rank-head');
  const name = createElement('span', 'chzzk-grid-dash-rank-name', item.label);
  name.title = item.label;
  head.append(createElement('span', 'chzzk-grid-dash-rank-no', String(index + 1)), name, createElement('span', 'chzzk-grid-dash-rank-value', formatMinutes(item.minutes)));
  head.append(isCombo
    ? createButton('보기', '이 조합으로 멀티뷰를 다시 엽니다', () => openMultiview(getComboChannels(item.id)), 'chzzk-grid-dash-icon-button')
    : createButton('새 탭', '이 채널을 새 탭에서 엽니다', () => sendMessage({ type: 'OPEN_TABS', channelIds: [item.id] }), 'chzzk-grid-dash-icon-button'));
  const track = createElement('div', 'chzzk-grid-dash-rank-track');
  const fill = createElement('div', 'chzzk-grid-dash-rank-fill');
  fill.style.width = `${(item.minutes / max) * 100}%`;
  track.append(fill);
  row.append(head, track);
  return row;
}

/** 조합 키(채널ID+채널ID)로 멀티뷰에 넣을 채널 목록을 만듭니다. */
function getComboChannels(comboKey) {
  const entry = state.history.find((item) => item.comboKey === comboKey);
  if (entry?.channels?.length) return entry.channels.map(toChannel);
  const known = getKnownChannels();
  return comboKey.split('+')
    .filter((id) => CHANNEL_ID_PATTERN.test(id))
    .map((id) => toChannel(known.get(id) || { id }));
}

/* ---------------------------------------------------------
 * 🔍 카테고리 탐색
 * --------------------------------------------------------- */

/** 탐색 탭 전체를 그립니다. */
function renderExploreTab() {
  renderPopularCategories();
  renderCategoryResults();
  renderCategoryLives();
}

/** 카테고리별 방송 수를 셉니다. */
function countLivesByCategory() {
  const groups = new Map();
  state.lives.forEach((live) => {
    if (!live.categoryId) return;
    const group = groups.get(live.categoryId) || { id: live.categoryId, name: live.category || live.categoryId, count: 0, viewers: 0 };
    groups.set(live.categoryId, { ...group, count: group.count + 1, viewers: group.viewers + (live.viewers || 0) });
  });
  return groups;
}

/** 지금 방송이 많은 카테고리 칩 (인기 라이브 기준) */
function renderPopularCategories() {
  const container = $('popular-categories');
  const popular = [...countLivesByCategory().values()]
    .sort((a, b) => b.count - a.count || b.viewers - a.viewers)
    .slice(0, POPULAR_CATEGORY_COUNT);
  container.replaceChildren(...popular.map((group) => createChip(`${group.name} · ${group.count}`, state.category?.id === group.id, () => selectCategory(group))));
  if (!popular.length) container.append(createElement('span', 'chzzk-grid-dash-muted', state.liveError || '라이브 목록을 불러오면 여기에 보여요'));
}

/** 카테고리를 검색합니다. (치지직 Open API: 카테고리 검색) */
async function searchCategory(event) {
  event.preventDefault();
  const query = $('category-input').value.trim();
  if (!query) return;
  setMessage(`'${query}' 찾는 중…`);
  const response = await sendMessage({ type: 'SEARCH_CATEGORIES', query });
  if (!response.ok) {
    setMessage(response.error || '검색이 안 됐어요', 'error');
    return;
  }
  state.categoryResults = Array.isArray(response.categories) ? response.categories : [];
  if (state.categoryResults.length) setMessage('');
  else setMessage(`'${query}' 카테고리가 없어요`, 'error');
  renderCategoryResults();
}

/** 검색 결과 카테고리 카드들을 그립니다. */
function renderCategoryResults() {
  const counts = countLivesByCategory();
  $('category-results').replaceChildren(...state.categoryResults.map((category) => createCategoryCard(category, counts.get(category.id)?.count || 0)));
}

/** 카테고리 카드: 포스터 + 이름 + 지금 방송 수 */
function createCategoryCard(category, count) {
  const card = createElement('button', 'chzzk-grid-dash-category');
  card.type = 'button';
  card.classList.toggle('chzzk-grid-dash-category-active', state.category?.id === category.id);
  if (category.poster) {
    const poster = createElement('img');
    poster.src = category.poster;
    poster.alt = '';
    poster.loading = 'lazy';
    poster.referrerPolicy = 'no-referrer';
    card.append(poster);
  } else {
    card.append(createElement('span', 'chzzk-grid-dash-category-poster', ''));
  }
  const text = createElement('span', 'chzzk-grid-dash-category-text');
  text.append(createElement('strong', '', category.name), createElement('span', 'chzzk-grid-dash-muted', count ? `지금 방송 ${count}개` : '인기 목록엔 없음'));
  card.append(text);
  card.addEventListener('click', () => selectCategory(category));
  return card;
}

/** 카테고리를 골라 그 카테고리의 방송을 보여줍니다. */
function selectCategory(category) {
  state.category = { id: category.id, name: category.name };
  renderExploreTab();
  $('explore-title').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** 고른 카테고리의 방송 카드 목록 */
function renderCategoryLives() {
  const category = state.category;
  $('explore-title').hidden = !category;
  if (!category) {
    $('explore-grid').replaceChildren();
    showEmpty($('explore-empty'), '');
    return;
  }
  const lives = state.lives.filter((live) => live.categoryId === category.id);
  $('explore-title').textContent = `${category.name} 방송 ${lives.length}개`;
  renderCards($('explore-grid'), lives);
  showEmpty($('explore-empty'), lives.length ? '' : `인기 ${state.lives.length}개 중엔 '${category.name}' 방송이 없어요`);
}

/* ---------------------------------------------------------
 * 탭 · 말풍선 · 이벤트 · 초기화
 * --------------------------------------------------------- */

/** 탭을 전환합니다. (주소 #live / #highlights / #report / #explore 와 연동) */
function switchTab(tab) {
  state.tab = TABS.includes(tab) ? tab : 'live';
  document.querySelectorAll('.chzzk-grid-tab').forEach((button) => {
    button.classList.toggle('chzzk-grid-tab-active', button.dataset.tab === state.tab);
  });
  TABS.forEach((name) => { $(`${name}-view`).hidden = name !== state.tab; });
  if (location.hash !== `#${state.tab}`) history.replaceState(null, '', `#${state.tab}`);
  $('chart-tooltip').hidden = true;
  syncSelection();
}

/** data-tip이 있는 요소에 마우스를 올리거나 키보드로 고르면 말풍선을 보여줍니다. */
function showTooltip(event) {
  const target = event.target.closest?.('[data-tip]');
  const tooltip = $('chart-tooltip');
  if (!target) {
    tooltip.hidden = true;
    return;
  }
  tooltip.textContent = target.dataset.tip;
  tooltip.hidden = false;
  const rect = target.getBoundingClientRect();
  const left = Math.min(window.innerWidth - tooltip.offsetWidth - 8, Math.max(8, rect.left + rect.width / 2 - tooltip.offsetWidth / 2));
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${rect.top - tooltip.offsetHeight - 6 + window.scrollY}px`;
}

/** 라이브 검색어를 적용합니다. */
function applyLiveSearch(event) {
  state.liveQuery = event.target.value.trim().toLowerCase();
  state.topLimit = TOP_LIVE_PAGE_SIZE;
  renderLiveTab();
}

/** 버튼·입력 이벤트를 연결합니다. */
function bindEvents() {
  document.querySelectorAll('.chzzk-grid-tab').forEach((button) => {
    button.addEventListener('click', () => switchTab(button.dataset.tab));
  });
  window.addEventListener('hashchange', handleHash);
  bindBackupEvents();
  $('live-search').addEventListener('input', applyLiveSearch);
  $('live-refresh').addEventListener('click', () => loadLives(true));
  $('top-live-more').addEventListener('click', () => {
    state.topLimit += TOP_LIVE_PAGE_SIZE;
    renderLiveTab();
  });
  $('selection-open').addEventListener('click', openSelection);
  $('selection-clear').addEventListener('click', () => { state.selected.clear(); syncSelection(); });
  $('selection-save').addEventListener('click', saveSelectionCombo);
  $('channel-add-form').addEventListener('submit', addChannelByLink);
  $('category-form').addEventListener('submit', searchCategory);
  bindLightboxEvents();
  const main = document.querySelector('.chzzk-grid-dash-main');
  ['mouseover', 'focusin'].forEach((type) => main.addEventListener(type, showTooltip));
  ['mouseleave', 'focusout'].forEach((type) => main.addEventListener(type, () => { $('chart-tooltip').hidden = true; }));
}

/** 크게 보기 창 이벤트를 연결합니다. */
function bindLightboxEvents() {
  const lightbox = $('lightbox');
  lightbox.addEventListener('keydown', handleLightboxKey);
  lightbox.addEventListener('click', (event) => {
    if (event.target === lightbox) closeLightbox();
  });
  lightbox.addEventListener('close', () => { state.lightboxIndex = -1; });
  $('lightbox-prev').addEventListener('click', () => moveLightbox(-1));
  $('lightbox-next').addEventListener('click', () => moveLightbox(1));
  $('lightbox-close').addEventListener('click', closeLightbox);
  $('lightbox-download').addEventListener('click', downloadHighlight);
  $('lightbox-delete').addEventListener('click', deleteCurrentHighlight);
  $('lightbox-open').addEventListener('click', openLightboxChannel);
}

/** 다른 곳(멀티뷰·사이드 패널)에서 기록이 바뀌면 해당 탭을 다시 그립니다. */
function watchStorage() {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[STORAGE_KEYS.ALERTS]) {
      const next = changes[STORAGE_KEYS.ALERTS].newValue;
      state.channelAlerts = next && typeof next === 'object' ? next : {};
      renderLiveTab();
      renderCategoryLives();
    }
    if (changes[STORAGE_KEYS.HISTORY]) {
      const next = changes[STORAGE_KEYS.HISTORY].newValue;
      state.history = Array.isArray(next) ? next : [];
      renderLiveTab();
      renderAchievements();
    }
    if (changes[STORAGE_KEYS.HIGHLIGHTS]) {
      const next = changes[STORAGE_KEYS.HIGHLIGHTS].newValue;
      state.highlights = Array.isArray(next) ? next : [];
      renderGallery();
      renderAchievements();
    }
    if (changes[STORAGE_KEYS.ACHIEVEMENTS]) {
      state.achievements = normalizeAchievementRecord(changes[STORAGE_KEYS.ACHIEVEMENTS].newValue);
      renderAchievements();
    }
    if (changes[STORAGE_KEYS.WATCH_LOG] || changes[STORAGE_KEYS.REPORT]) {
      loadLocalData().then(renderReport);
    }
  });
}

/** 대시보드 초기화 */
async function init() {
  bindEvents();
  watchStorage();
  handleHash();
  await loadLocalData();
  renderGallery();
  renderReport();
  renderAchievements();
  renderLiveTab();
  renderExploreTab();
  await loadLives(false);
  setInterval(() => {
    if (document.visibilityState === 'visible') loadLives(false);
  }, LIVE_REFRESH_INTERVAL_MS);
}

init();
