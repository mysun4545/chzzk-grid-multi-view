/**
 * 치즈한판 dashboard-decor.js
 * 대시보드 꾸미기: ① 배경 색(테마) 바꾸기  ② 눈 오는 날 화면에 눈 내리기
 * 날씨는 background.js가 Open-Meteo(무료 · 키 없음)에서 가져오고, 지역 목록은 regions.js에 있습니다.
 */

const DECOR_STORAGE_KEY = 'dashDecor';
const WEATHER_CACHE_KEY = 'weatherCache';
const WEATHER_CACHE_MS = 30 * 60 * 1000;
const WEATHER_REFRESH_MS = 30 * 60 * 1000;
const LOCATION_TIMEOUT_MS = 8000;
const DEFAULT_BG = '#141517'; // 치지직 배경색
// 위치는 사용자가 "내 위치 자동으로"를 직접 골라야만 씀 (기본은 고른 지역)
const DEFAULT_DECOR = { bg: '', snowMode: 'auto', locationMode: 'region', sido: '서울', sigun: '서울' };
const SNOW_MODES = ['auto', 'on', 'off'];
const HEX_PATTERN = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
const MAX_FLAKES = 180;
const FLAKE_AREA = 9000; // 화면 넓이(px²) 9000마다 눈송이 1개
const THEME_PRESETS = [
  ['기본', DEFAULT_BG], ['밤하늘', '#0f1a2e'], ['보라', '#1b1530'], ['숲', '#0f1f19'], ['초콜릿', '#231915'],
  ['회색', '#2a2d33'], ['하늘', '#e6f0fa'], ['밝게', '#f5f6f8'], ['크림', '#f7f1e3'], ['벚꽃', '#fbeef2'],
];
const WEATHER_NAMES = [
  [[0], '맑음'], [[1, 2], '구름 조금'], [[3], '흐림'], [[45, 48], '안개'], [[51, 53, 55, 56, 57], '이슬비'],
  [[61, 63, 65, 66, 67], '비'], [[71, 73, 75, 77], '눈'], [[80, 81, 82], '소나기'], [[85, 86], '소낙눈'], [[95, 96, 99], '뇌우'],
];

const decorState = { settings: { ...DEFAULT_DECOR }, weather: null, place: null };
const snowState = { canvas: null, context: null, flakes: [], frame: 0, lastTime: 0, color: '255, 255, 255' };

function decorElement(id) {
  return document.getElementById(id);
}

/* ---------- 저장 ---------- */

async function loadDecorSettings() {
  try {
    const stored = (await chrome.storage.local.get(DECOR_STORAGE_KEY))[DECOR_STORAGE_KEY] || {};
    decorState.settings = { ...DEFAULT_DECOR, ...stored };
  } catch (error) {
    decorState.settings = { ...DEFAULT_DECOR };
  }
  if (!SNOW_MODES.includes(decorState.settings.snowMode)) decorState.settings.snowMode = 'auto';
}

async function saveDecorSettings(patch) {
  decorState.settings = { ...decorState.settings, ...patch };
  try {
    await chrome.storage.local.set({ [DECOR_STORAGE_KEY]: decorState.settings });
  } catch (error) {
    setWeatherStatus('설정을 저장하지 못했어요');
  }
}

/* ---------- ① 배경 색 (테마) ---------- */

/** '#abc', 'abc', '#aabbcc' → '#aabbcc' (틀리면 빈 문자열) */
function normalizeHex(text) {
  const match = String(text || '').trim().match(HEX_PATTERN);
  if (!match) return '';
  const hex = match[1].length === 3 ? [...match[1]].map((ch) => ch + ch).join('') : match[1];
  return `#${hex.toLowerCase()}`;
}

/** 색이 밝은지 판단합니다. (밝으면 글자를 진하게 바꿈) */
function isLightColor(hex) {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);
  const linear = channels.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  return luminance > 0.179; // 검은 글자 대비가 흰 글자 대비보다 커지는 지점
}

function applyTheme(bg) {
  const hex = normalizeHex(bg);
  const body = document.body;
  const themed = Boolean(hex) && hex !== DEFAULT_BG;
  body.classList.toggle('chzzk-grid-dash-themed', themed);
  body.classList.toggle('chzzk-grid-dash-light', themed && isLightColor(hex));
  if (themed) body.style.setProperty('--chzzk-grid-dash-bg', hex);
  else body.style.removeProperty('--chzzk-grid-dash-bg');
  snowState.color = themed && isLightColor(hex) ? '150, 172, 204' : '255, 255, 255';
  syncThemeControls(hex || DEFAULT_BG);
}

function syncThemeControls(hex) {
  const picker = decorElement('theme-color');
  const input = decorElement('theme-hex');
  if (picker) picker.value = hex;
  if (input && document.activeElement !== input) input.value = hex;
  document.querySelectorAll('.chzzk-grid-dash-swatch').forEach((swatch) => {
    swatch.classList.toggle('chzzk-grid-dash-swatch-active', swatch.dataset.color === hex);
  });
}

function setThemeColor(color) {
  const hex = normalizeHex(color);
  if (!hex) return;
  applyTheme(hex);
  saveDecorSettings({ bg: hex === DEFAULT_BG ? '' : hex });
}

function renderThemePresets() {
  const box = decorElement('theme-presets');
  if (!box) return;
  box.replaceChildren(...THEME_PRESETS.map(([name, color]) => {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'chzzk-grid-dash-swatch';
    swatch.dataset.color = color;
    swatch.title = `${name} (${color})`;
    swatch.style.setProperty('--chzzk-grid-swatch', color);
    swatch.append(Object.assign(document.createElement('span'), { textContent: name }));
    swatch.addEventListener('click', () => setThemeColor(color));
    return swatch;
  }));
}

function handleHexInput(event) {
  const hex = normalizeHex(event.target.value);
  event.target.classList.toggle('chzzk-grid-input-invalid', Boolean(event.target.value) && !hex);
  if (hex) setThemeColor(hex);
}

/* ---------- ② 눈 내리기 (캔버스) ---------- */

function createFlake(width, height, anywhere) {
  const radius = 1 + Math.random() * 2.6;
  return {
    x: Math.random() * width,
    y: anywhere ? Math.random() * height : -radius * 2,
    radius,
    speed: 18 + radius * 14 + Math.random() * 12, // 1초에 떨어지는 거리(px): 큰 눈송이일수록 빠르게
    sway: 10 + Math.random() * 22,
    phase: Math.random() * Math.PI * 2,
    alpha: 0.45 + Math.random() * 0.5,
  };
}

function resizeSnow() {
  const { canvas } = snowState;
  if (!canvas) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * ratio);
  canvas.height = Math.round(window.innerHeight * ratio);
  snowState.context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const count = Math.min(MAX_FLAKES, Math.round((window.innerWidth * window.innerHeight) / FLAKE_AREA));
  while (snowState.flakes.length < count) snowState.flakes.push(createFlake(window.innerWidth, window.innerHeight, true));
  snowState.flakes.length = count;
}

function drawSnow(time) {
  const { context, flakes } = snowState;
  const seconds = Math.min(0.05, (time - (snowState.lastTime || time)) / 1000);
  snowState.lastTime = time;
  const width = window.innerWidth;
  const height = window.innerHeight;
  context.clearRect(0, 0, width, height);
  flakes.forEach((flake, index) => {
    flake.y += flake.speed * seconds;
    flake.phase += seconds * 0.9;
    if (flake.y > height + 6) flakes[index] = createFlake(width, height, false);
    const x = flake.x + Math.sin(flake.phase) * flake.sway;
    context.beginPath();
    context.fillStyle = `rgba(${snowState.color}, ${flake.alpha})`;
    context.arc(x, flake.y, flake.radius, 0, Math.PI * 2);
    context.fill();
  });
}

function snowLoop(time) {
  drawSnow(time);
  snowState.frame = requestAnimationFrame(snowLoop);
}

function startSnow() {
  if (snowState.canvas) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'chzzk-grid-dash-snow';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);
  snowState.canvas = canvas;
  snowState.context = canvas.getContext('2d');
  snowState.flakes = [];
  resizeSnow();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    drawSnow(0); // 움직임 줄이기 설정이면 멈춘 눈만 그려 둠
    return;
  }
  snowState.lastTime = 0;
  snowState.frame = requestAnimationFrame(snowLoop);
}

function stopSnow() {
  cancelAnimationFrame(snowState.frame);
  snowState.canvas?.remove();
  snowState.canvas = null;
  snowState.flakes = [];
}

/** 설정(자동 · 항상 · 끄기)과 날씨를 보고 눈을 켜거나 끕니다. */
function applySnow() {
  const { snowMode } = decorState.settings;
  const shouldSnow = snowMode === 'on' || (snowMode === 'auto' && Boolean(decorState.weather?.snowing));
  if (shouldSnow) startSnow();
  else stopSnow();
}

function handleSnowVisibility() {
  if (!snowState.canvas || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  cancelAnimationFrame(snowState.frame);
  if (document.visibilityState === 'visible') {
    snowState.lastTime = 0;
    snowState.frame = requestAnimationFrame(snowLoop);
  }
}

/* ---------- 위치 · 날씨 ---------- */

function findRegion(sido, sigun) {
  const list = KOREA_REGIONS[sido] || KOREA_REGIONS['서울'];
  const found = list.find((item) => item[0] === sigun) || list[0];
  return { name: found[0] === sido ? sido : `${sido} ${found[0]}`, latitude: found[1], longitude: found[2] };
}

/** 크롬 위치 기능(무료)으로 현재 위치를 가져옵니다. 실패하면 null. */
function getBrowserLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ name: '내 위치', latitude: position.coords.latitude, longitude: position.coords.longitude }),
      () => resolve(null),
      { timeout: LOCATION_TIMEOUT_MS, maximumAge: WEATHER_CACHE_MS },
    );
  });
}

async function resolvePlace() {
  const { locationMode, sido, sigun } = decorState.settings;
  const region = findRegion(sido, sigun);
  if (locationMode !== 'auto') return { ...region, fallback: false };
  const located = await getBrowserLocation();
  return located ? { ...located, fallback: false } : { ...region, fallback: true };
}

async function readWeatherCache(key) {
  try {
    const cache = (await chrome.storage.local.get(WEATHER_CACHE_KEY))[WEATHER_CACHE_KEY];
    if (cache?.key === key && Date.now() - cache.savedAt < WEATHER_CACHE_MS) return cache.weather;
  } catch (error) {
    return null;
  }
  return null;
}

async function fetchPlaceWeather(place, force) {
  const key = `${place.latitude.toFixed(2)},${place.longitude.toFixed(2)}`;
  const cached = force ? null : await readWeatherCache(key);
  if (cached) return cached;
  try {
    const weather = await chrome.runtime.sendMessage({ type: 'FETCH_WEATHER', latitude: place.latitude, longitude: place.longitude });
    if (weather?.ok) await chrome.storage.local.set({ [WEATHER_CACHE_KEY]: { key, savedAt: Date.now(), weather } });
    return weather || { ok: false, error: '응답이 없어요' };
  } catch (error) {
    return { ok: false, error: '날씨 정보를 불러올 수 없어요' };
  }
}

function getWeatherName(code) {
  return WEATHER_NAMES.find(([codes]) => codes.includes(code))?.[1] || '알 수 없음';
}

/** 날씨를 확인합니다. "날씨 따라"일 때만 (또는 다시 확인 버튼을 눌렀을 때만) 날씨 서비스에 물어봅니다. */
async function refreshWeather(force = false) {
  if (decorState.settings.snowMode !== 'auto' && !force) {
    decorState.weather = null;
    const chip = decorElement('weather-chip');
    if (chip) chip.hidden = true;
    setWeatherStatus('날씨는 "날씨 따라"를 골랐을 때만 확인해요.');
    applySnow();
    return;
  }
  setWeatherStatus('날씨 확인 중…');
  const place = await resolvePlace();
  const weather = await fetchPlaceWeather(place, force);
  decorState.place = place;
  decorState.weather = weather.ok ? weather : null;
  renderWeather(weather);
  applySnow();
}

/* ---------- 화면 표시 ---------- */

function setWeatherStatus(text) {
  const status = decorElement('weather-status');
  if (status) status.textContent = text;
}

function renderWeather(weather) {
  const chip = decorElement('weather-chip');
  const place = decorState.place;
  if (!weather.ok) {
    setWeatherStatus(weather.error || '날씨 정보를 불러올 수 없어요');
    if (chip) chip.hidden = true;
    return;
  }
  const summary = `${place.name} · ${getWeatherName(weather.code)} ${Math.round(weather.temperature)}°`;
  if (chip) {
    chip.hidden = false;
    chip.textContent = summary;
    chip.classList.toggle('chzzk-grid-dash-weather-snow', weather.snowing);
  }
  const fallback = place.fallback ? '\n위치를 못 받아서 고른 지역으로 봤어요.' : '';
  setWeatherStatus(`${summary} — ${weather.snowing ? '지금 눈이 와요!' : '지금은 눈이 안 와요.'}${fallback}`);
}

function fillSigunOptions(sido, selected) {
  const select = decorElement('region-sigun');
  if (!select) return;
  const list = KOREA_REGIONS[sido] || [];
  select.replaceChildren(...list.map(([name]) => new Option(name, name, false, name === selected)));
}

function syncDecorControls() {
  const { snowMode, locationMode, sido, sigun } = decorState.settings;
  document.querySelectorAll('input[name="snow-mode"]').forEach((radio) => { radio.checked = radio.value === snowMode; });
  document.querySelectorAll('input[name="location-mode"]').forEach((radio) => { radio.checked = radio.value === locationMode; });
  const sidoSelect = decorElement('region-sido');
  if (sidoSelect) {
    sidoSelect.replaceChildren(...Object.keys(KOREA_REGIONS).map((name) => new Option(name, name, false, name === sido)));
  }
  fillSigunOptions(sido, sigun);
  const regionRow = decorElement('region-row');
  if (regionRow) regionRow.dataset.mode = locationMode;
}

/* ---------- 이벤트 ---------- */

async function handleRegionChange(event) {
  if (event.target.id === 'region-sido') {
    const sido = event.target.value;
    const first = (KOREA_REGIONS[sido] || [[sido]])[0][0];
    fillSigunOptions(sido, first);
    await saveDecorSettings({ sido, sigun: first });
  } else {
    await saveDecorSettings({ sigun: event.target.value });
  }
  if (decorState.settings.locationMode !== 'auto') refreshWeather(false);
}

async function handleDecorRadio(event) {
  const { name, value } = event.target;
  if (name === 'snow-mode') {
    await saveDecorSettings({ snowMode: value });
    refreshWeather(false);
  }
  if (name === 'location-mode') {
    await saveDecorSettings({ locationMode: value });
    syncDecorControls();
    refreshWeather(false);
  }
}

function bindDecorEvents() {
  const dialog = decorElement('decor-dialog');
  if (!dialog) return;
  const open = () => { syncDecorControls(); dialog.showModal(); };
  decorElement('decor-open')?.addEventListener('click', open);
  decorElement('weather-chip')?.addEventListener('click', open);
  decorElement('decor-close')?.addEventListener('click', () => dialog.close());
  decorElement('theme-color')?.addEventListener('input', (event) => setThemeColor(event.target.value));
  decorElement('theme-hex')?.addEventListener('input', handleHexInput);
  decorElement('theme-reset')?.addEventListener('click', () => setThemeColor(DEFAULT_BG));
  decorElement('weather-refresh')?.addEventListener('click', () => refreshWeather(true));
  dialog.addEventListener('change', (event) => {
    if (event.target.type === 'radio') handleDecorRadio(event);
    if (event.target.tagName === 'SELECT') handleRegionChange(event);
  });
  window.addEventListener('resize', resizeSnow);
  document.addEventListener('visibilitychange', handleSnowVisibility);
}

async function initDecor() {
  await loadDecorSettings();
  applyTheme(decorState.settings.bg);
  renderThemePresets();
  syncThemeControls(normalizeHex(decorState.settings.bg) || DEFAULT_BG);
  syncDecorControls();
  bindDecorEvents();
  await refreshWeather(false);
  setInterval(() => {
    if (document.visibilityState === 'visible') refreshWeather(false);
  }, WEATHER_REFRESH_MS);
}

initDecor();
