'use strict';

/* =========================================================
 * 치즈그리드 - 팔로잉 목록 영상 미리보기 (치지직 페이지 전용)
 * - 왼쪽 팔로잉 채널에 마우스를 올리면 옆에 카드가 뜨고, 썸네일 → 실제 방송 영상(소리 끔)으로 바뀝니다.
 * - [고정]을 누르면 화면에 남는 작은 플레이어가 됩니다. (끌어서 옮기기 · 소리 · 크게 · 멀티뷰에 추가)
 * - 영상은 멀티뷰 칸과 같은 방식(치지직 방송 페이지 iframe + content.js 플레이어만 남기기)이라 외부 라이브러리가 없습니다.
 * ========================================================= */

// 최상위 페이지에서 처음 들어왔을 때만 (멀티뷰 칸 · 미리보기 iframe 안에서는 실행하지 않음)
if (!globalThis.chzzkGridLivePreview && window.top === window) {
  const CHZZK_LIVE_ORIGIN = 'https://chzzk.naver.com';
  const PREVIEW_FRAME = 'chzzk-grid-preview'; // content.js PREVIEW_FRAME_NAME과 같아야 함
  const SHOW_DELAY_MS = 350;
  const HIDE_DELAY_MS = 220;
  const INFO_CACHE_MS = 60 * 1000;
  const VIDEO_POLL_MS = 300;
  const VIDEO_WAIT_MS = 15000;
  const THUMB_REFRESH_MS = 3000; // 치지직 실시간 화면 사진은 몇 초마다 새로 찍힘 (측정: 15초 간격 매번 다른 사진)
  const MAX_PINNED = 3;
  const CARD_WIDTHS = [320, 480];
  const SIDEBAR_MAX_RIGHT = 360;
  const LIVE_LINK_SELECTOR = 'a[href*="/live/"]';
  const LIVE_LINK_PATTERN = /\/live\/([0-9a-f]{32})(?:[/?#]|$)/i;
  const SIDEBAR_SELECTOR = 'aside, nav, [class*="navigator"], [class*="Navigator"], [class*="sidebar"]';
  const CARD_SELECTOR = '.chzzk-grid-hover-preview';
  const VOLUME_STORAGE_KEY = 'previewVolume';
  const hover = { link: null, showTimer: 0, hideTimer: 0, seq: 0, card: null, cache: new Map(), pinned: [], volume: 0.5 };

  /* ---------- 마우스 따라 띄우기 · 닫기 ---------- */

  /** 링크 주소에서 채널 ID를 꺼냅니다. (방송 링크가 아니면 null) */
  function getLiveChannelId(link) {
    const match = (link?.getAttribute('href') || '').match(LIVE_LINK_PATTERN);
    return match ? match[1].toLowerCase() : null;
  }

  /** 왼쪽 팔로잉 목록 안의 방송 링크인지 확인합니다. (멀티뷰 화면 · 미니 패널 · 카드 안 링크 제외) */
  function isSidebarLiveLink(link) {
    if (!link || link.closest(`.chzzk-grid-overlay, .chzzk-grid-float, ${CARD_SELECTOR}`)) return false;
    if (!getLiveChannelId(link)) return false;
    if (link.closest(SIDEBAR_SELECTOR)) return true;
    return link.getBoundingClientRect().right <= SIDEBAR_MAX_RIGHT;
  }

  /** 마우스가 다른 요소로 넘어갈 때: 새 링크면 띄우고, 카드 위면 유지, 그 밖이면 잠깐 뒤 닫습니다. */
  function handleHoverMove(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (target && hover.card?.contains(target)) {
      clearTimeout(hover.hideTimer);
      return;
    }
    const link = target?.closest(LIVE_LINK_SELECTOR) || null;
    if (link && link === hover.link) {
      clearTimeout(hover.hideTimer);
      return;
    }
    if (isSidebarLiveLink(link)) {
      hideHoverPreview();
      hover.link = link;
      hover.showTimer = setTimeout(() => showHoverPreview(link), SHOW_DELAY_MS);
      return;
    }
    if (!hover.card) hideHoverPreview();
    else if (hover.link) scheduleHoverHide();
  }

  /** 링크와 카드 사이 빈틈을 지나갈 시간을 준 뒤 닫습니다. */
  function scheduleHoverHide() {
    clearTimeout(hover.hideTimer);
    hover.hideTimer = setTimeout(hideHoverPreview, HIDE_DELAY_MS);
  }

  /** 마우스를 올린 카드(고정 안 한 것)를 닫고 영상도 함께 멈춥니다. */
  function hideHoverPreview() {
    clearTimeout(hover.showTimer);
    clearTimeout(hover.hideTimer);
    hover.seq += 1;
    hover.link = null;
    stopCardMedia(hover.card);
    hover.card?.remove();
    hover.card = null;
  }

  /** 카드 밖을 누르면 닫습니다. (카드 안 버튼 · 고정 플레이어는 그대로) */
  function handlePointerDown(event) {
    if (event.target instanceof Element && event.target.closest(CARD_SELECTOR)) return;
    hideHoverPreview();
  }

  /* ---------- 카드 만들기 ---------- */

  /** 목록 한 줄에서 채널 이름(첫 줄)과 프로필 사진을 읽습니다. (링크 밖에 있을 수 있어 목록 줄 전체에서 찾음) */
  function readLinkChannel(link) {
    const row = findLinkRow(link);
    const text = (row.innerText || row.textContent || '').trim();
    const image = link.querySelector('img')?.src || row.querySelector('img')?.src || '';
    return { id: getLiveChannelId(link), name: text.split('\n')[0].trim().slice(0, 40), image };
  }

  /** 이 채널 링크 하나만 들어 있는 가장 큰 칸(목록 한 줄)을 찾습니다. (다른 채널 링크가 섞이면 멈춤) */
  function findLinkRow(link) {
    let row = link;
    for (let depth = 0; depth < 4; depth += 1) {
      const parent = row.parentElement;
      if (!parent || parent === document.body) break;
      const links = [...parent.querySelectorAll(LIVE_LINK_SELECTOR)];
      if (links.some((item) => getLiveChannelId(item) !== getLiveChannelId(link))) break;
      row = parent;
    }
    return row;
  }

  /** 목록에서 못 읽은 이름 · 프로필을 방송 정보로 채웁니다. */
  function completeChannel(card, channel, info) {
    if (info.name) channel.name = info.name;
    if (info.profile) channel.image = info.profile;
    const avatar = card.querySelector('.chzzk-grid-preview-avatar');
    if (!avatar) return;
    avatar.textContent = channel.image ? '' : (channel.name || '?').slice(0, 1);
    if (channel.image) avatar.style.backgroundImage = `url("${channel.image.replace(/"/g, '')}")`;
  }

  /** 클래스와 글자가 들어간 요소를 만듭니다. */
  function createNode(tag, className, text = '') {
    const element = document.createElement(tag);
    element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  /** 카드 아래쪽 글자 버튼을 만듭니다. */
  function createCardButton(text, title, onClick, extraClass = '') {
    const button = createNode('button', `chzzk-grid-preview-button ${extraClass}`.trim(), text);
    button.type = 'button';
    button.title = title;
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick(button);
    });
    return button;
  }

  /** 카드 뼈대(화면 · 채널 줄 · 버튼 줄)를 만듭니다. */
  function createPreviewCard(channel) {
    const card = createNode('div', 'chzzk-grid-preview chzzk-grid-hover-preview');
    card.dataset.channelId = channel.id;
    card.dataset.width = String(CARD_WIDTHS[0]);
    const screen = createNode('div', 'chzzk-grid-preview-screen');
    screen.append(createNode('span', 'chzzk-grid-preview-note', '불러오는 중…'), createNode('span', 'chzzk-grid-preview-live', 'LIVE'));
    screen.append(createNode('span', 'chzzk-grid-preview-progress'));
    card.append(screen, createChannelLine(channel), createNode('div', 'chzzk-grid-preview-actions'));
    renderHoverActions(card, channel);
    document.body.append(card);
    return card;
  }

  /** 프로필 · 제목 · 이름 줄을 만듭니다. */
  function createChannelLine(channel) {
    const line = createNode('div', 'chzzk-grid-preview-body');
    const avatar = createNode('span', 'chzzk-grid-preview-avatar', channel.image ? '' : (channel.name || '?').slice(0, 1));
    if (channel.image) avatar.style.backgroundImage = `url("${channel.image.replace(/"/g, '')}")`;
    const text = createNode('div', 'chzzk-grid-preview-text');
    text.append(createNode('div', 'chzzk-grid-preview-title', channel.name || ''), createNode('div', 'chzzk-grid-preview-extra'));
    line.append(avatar, text);
    return line;
  }

  /** 받아온 방송 정보(썸네일 · 제목 · 시청자 수)를 카드에 채웁니다. */
  function fillCardInfo(card, channel, info) {
    const screen = card.querySelector('.chzzk-grid-preview-screen');
    const note = screen.querySelector('.chzzk-grid-preview-note');
    if (info.image) {
      const image = createNode('img', 'chzzk-grid-preview-thumb');
      image.src = info.image;
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      note.replaceWith(image);
    } else {
      note.textContent = getPreviewNote(info);
    }
    const viewers = info.viewers ? ` ${info.viewers.toLocaleString('ko-KR')}명` : '';
    screen.querySelector('.chzzk-grid-preview-live').textContent = `LIVE${viewers}`;
    card.querySelector('.chzzk-grid-preview-title').textContent = info.title || channel.name || '';
    const extra = [info.title ? channel.name : '', info.category].filter(Boolean).join(' · ');
    card.querySelector('.chzzk-grid-preview-extra').textContent = extra;
  }

  /** 썸네일이 없을 때 보여 줄 문구를 고릅니다. */
  function getPreviewNote(info) {
    if (info.ok === false) return info.error || '미리보기를 못 불러왔어요';
    if (info.live === false) return '지금은 방송을 안 해요';
    return info.adult ? '연령 제한 방송이라 미리보기가 없어요' : '방송 화면을 불러오는 중…';
  }

  /* ---------- 띄우기 · 영상 ---------- */

  /** 방송 정보를 가져옵니다. (1분 동안은 다시 묻지 않음) */
  async function getPreviewInfo(channelId) {
    const cached = hover.cache.get(channelId);
    if (cached && Date.now() - cached.at < INFO_CACHE_MS) return cached.data;
    try {
      const data = await chrome.runtime.sendMessage({ type: 'FETCH_LIVE_PREVIEW', channelId });
      if (data?.ok) hover.cache.set(channelId, { at: Date.now(), data });
      return data || { ok: false };
    } catch (error) {
      return { ok: false, error: '확장 프로그램이 새로고침됐어요. 페이지를 새로고침해 주세요' };
    }
  }

  /** 카드를 띄우고, 방송 정보와 영상을 불러옵니다. */
  async function showHoverPreview(link) {
    const seq = ++hover.seq;
    const channel = readLinkChannel(link);
    hover.card = createPreviewCard(channel);
    const card = hover.card;
    placeNextToLink(card, link);
    const info = await getPreviewInfo(channel.id);
    if (seq !== hover.seq || !card.isConnected) return;
    completeChannel(card, channel, info);
    fillCardInfo(card, channel, info);
    card.dataset.canPlay = String(info.ok !== false && info.live !== false && !info.adult);
    if (info.image) startThumbRefresh(card, info.image);
    if (info.stream && canPlayStream()) startStreamVideo(card, info.stream);
  }

  /** 크롬이 방송 영상(HLS)을 라이브러리 없이 바로 틀 수 있는지 (최근 크롬은 가능) */
  function canPlayStream() {
    return document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '';
  }

  /**
   * 방송 영상 주소(360p)를 카드 안 <video>로 바로 틉니다. (소리 끔으로 시작)
   * 치지직 플레이어를 거치지 않아 광고 없이 바로 나오고, 재생이 시작되면 사진 위로 부드럽게 바뀝니다.
   */
  function startStreamVideo(card, streamUrl) {
    const video = createNode('video', 'chzzk-grid-preview-frame chzzk-grid-preview-stream');
    Object.assign(video, { muted: true, autoplay: true, playsInline: true });
    video.addEventListener('playing', () => {
      card.classList.remove('chzzk-grid-preview-loading');
      card.classList.add('chzzk-grid-preview-playing');
    });
    video.addEventListener('error', () => {
      video.remove();
      card.classList.remove('chzzk-grid-preview-loading');
    });
    video.src = streamUrl;
    video.volume = hover.volume;
    card.querySelector('.chzzk-grid-preview-screen').append(video, createVolumeControl(card));
    card.classList.add('chzzk-grid-preview-loading');
  }

  /* ---------- 소리 조절 (화면 왼쪽 아래 세로: 크기 막대 + 소리 켜기/끄기) ---------- */

  /** 세로 소리 크기 막대(위)와 소리 켜기 버튼(아래)을 만듭니다. (처음엔 소리 끔: 크롬이 소리 나는 자동 재생을 막음) */
  function createVolumeControl(card) {
    const wrap = createNode('div', 'chzzk-grid-preview-volume');
    const toggle = createCardButton('소리 켜기', '소리를 켜고 끕니다', () => toggleCardSound(card), 'chzzk-grid-preview-mute');
    const slider = createNode('input', 'chzzk-grid-preview-slider');
    Object.assign(slider, { type: 'range', min: '0', max: '100', step: '1', title: '소리 크기' });
    slider.value = String(Math.round(hover.volume * 100));
    slider.setAttribute('aria-label', '소리 크기');
    slider.addEventListener('input', () => setCardVolume(card, Number(slider.value)));
    ['pointerdown', 'mousedown', 'click'].forEach((type) => slider.addEventListener(type, (event) => event.stopPropagation()));
    wrap.append(slider, toggle);
    return wrap;
  }

  /** 막대를 움직이면 소리 크기를 바꾸고, 0이면 소리 끔 · 0보다 크면 소리 켬. 크기는 다음에도 기억합니다. */
  function setCardVolume(card, value) {
    const stream = card.querySelector('.chzzk-grid-preview-stream');
    if (!stream) return;
    if (value > 0) hover.volume = value / 100;
    stream.volume = value / 100;
    chrome.storage.local.set({ [VOLUME_STORAGE_KEY]: hover.volume }).catch(() => {});
    const soundOn = card.classList.contains('chzzk-grid-preview-sound');
    if (value === 0 && soundOn) postCardMuted(card, true);
    if (value > 0 && !soundOn) turnOnCardSound(card);
  }

  /** 저장해 둔 소리 크기를 불러옵니다. */
  async function loadPreviewVolume() {
    try {
      const data = await chrome.storage.local.get(VOLUME_STORAGE_KEY);
      const volume = Number(data[VOLUME_STORAGE_KEY]);
      if (volume > 0 && volume <= 1) hover.volume = volume;
    } catch (error) {
      // 확장이 새로고침된 직후 등: 기본값(50%) 사용
    }
  }

  /** 카드 안 영상을 완전히 멈춥니다. (카드를 지워도 영상 다운로드가 남지 않게) */
  function stopCardMedia(card) {
    card?.querySelectorAll('video').forEach((video) => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    });
  }

  /**
   * 마우스만 올렸을 때는 영상 대신 실시간 화면 사진을 3초마다 바꿔 보여 줍니다.
   * 영상을 불러오지 않으니 광고도 나오지 않고 가볍습니다. (영상은 [고정]을 눌렀을 때만)
   */
  function startThumbRefresh(card, url) {
    const timer = setInterval(() => {
      if (!card.isConnected || card.classList.contains('chzzk-grid-preview-playing')) return clearInterval(timer);
      const next = new Image();
      next.referrerPolicy = 'no-referrer';
      next.onload = () => {
        const image = card.querySelector('.chzzk-grid-preview-thumb');
        if (image) image.src = next.src;
      };
      next.src = `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`;
      return undefined;
    }, THUMB_REFRESH_MS);
  }

  /** 방송 페이지를 플레이어만 남긴 채 카드 화면에 넣습니다. (소리 끔으로 시작) */
  function startPreviewVideo(card, channelId) {
    const frame = createNode('iframe', 'chzzk-grid-preview-frame');
    frame.name = PREVIEW_FRAME;
    frame.src = `${CHZZK_LIVE_ORIGIN}/live/${channelId}`;
    frame.allow = 'autoplay; encrypted-media';
    frame.tabIndex = -1;
    frame.title = '방송 미리보기';
    card.querySelector('.chzzk-grid-preview-screen').append(frame);
    card.classList.add('chzzk-grid-preview-loading');
    waitForPreviewVideo(card, frame);
  }

  /** 영상이 실제로 재생되기 시작하면 썸네일 위로 부드럽게 보여 줍니다. (카드가 떠 있는 동안 계속 확인) */
  function waitForPreviewVideo(card, frame) {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (!card.isConnected) return clearInterval(timer);
      if (isFramePlaying(frame)) {
        card.classList.remove('chzzk-grid-preview-loading', 'chzzk-grid-preview-waiting');
        card.classList.add('chzzk-grid-preview-playing');
        return clearInterval(timer);
      }
      // 오래 걸리면 초록 줄만 멈추고(썸네일 유지) 계속 기다림 → 늦게라도 재생되면 바로 영상으로 바뀜
      if (Date.now() - startedAt >= VIDEO_WAIT_MS && card.classList.contains('chzzk-grid-preview-loading')) {
        card.classList.remove('chzzk-grid-preview-loading');
        card.classList.add('chzzk-grid-preview-waiting');
      }
      return undefined;
    }, VIDEO_POLL_MS);
  }

  /**
   * 미리보기 iframe 안 영상이 재생 중인지 확인합니다. (같은 치지직 주소라 안을 볼 수 있음)
   * 방송 페이지에는 빈 <video>가 여러 개 있어서 첫 번째만 보면 안 되고, 하나라도 재생 중인지 봅니다.
   */
  function isFramePlaying(frame) {
    try {
      const videos = [...(frame.contentDocument?.querySelectorAll('video') || [])];
      return videos.some((video) => video.readyState >= 2 && !video.paused);
    } catch (error) {
      return false;
    }
  }

  /** 링크 오른쪽에 카드를 놓습니다. (화면 밖으로 나가지 않게) */
  function placeNextToLink(card, link) {
    const rect = link.getBoundingClientRect();
    const width = Number(card.dataset.width);
    card.style.width = `${width}px`;
    const right = rect.right + 8;
    card.style.left = `${right + width <= window.innerWidth - 8 ? right : Math.max(8, rect.left - width - 8)}px`;
    card.style.top = `${Math.max(8, Math.min(rect.top - 12, window.innerHeight - card.offsetHeight - 8))}px`;
  }

  /* ---------- 버튼: 고정 · 소리 · 크게 · 멀티뷰에 추가 · 닫기 ---------- */

  /** 마우스를 올렸을 때의 버튼 줄 */
  function renderHoverActions(card, channel) {
    card.querySelector('.chzzk-grid-preview-actions').replaceChildren(
      createCardButton('고정', '작은 플레이어로 화면에 남겨 둡니다', () => pinCard(card, channel)),
      createCardButton('멀티뷰에 추가', '이 방송을 멀티뷰 칸에 넣습니다', () => addCardToGrid(card, channel), 'chzzk-grid-preview-button-primary'),
    );
  }

  /** 고정한 플레이어의 버튼 줄 */
  function renderPinnedActions(card, channel) {
    const buttons = [
      createCardButton('크게', '플레이어 크기를 바꿉니다', (button) => toggleCardSize(card, button)),
      createCardButton('멀티뷰에 추가', '이 방송을 멀티뷰 칸에 넣습니다', () => addCardToGrid(card, channel), 'chzzk-grid-preview-button-primary'),
      createCardButton('닫기', '플레이어를 닫습니다', () => closePinnedCard(card), 'chzzk-grid-preview-button-close'),
    ];
    // 바로 튼 영상은 화면 위 소리 조절을 쓰고, 치지직 플레이어로 대신 튼 경우만 소리 버튼을 둠
    if (!card.querySelector('.chzzk-grid-preview-stream')) {
      buttons.unshift(createCardButton('소리 켜기', '이 플레이어의 소리를 켜고 끕니다', () => toggleCardSound(card), 'chzzk-grid-preview-mute'));
    }
    card.querySelector('.chzzk-grid-preview-actions').replaceChildren(...buttons);
  }

  /** 마우스를 올린 카드를 화면에 남는 플레이어로 바꿉니다. (영상은 끊기지 않음) */
  function pinCard(card, channel) {
    if (hover.card !== card) return;
    hover.card = null;
    hideHoverPreview();
    card.classList.add('chzzk-grid-preview-pinned');
    card.prepend(createNode('div', 'chzzk-grid-preview-grip', '고정됨 · 끌어서 옮기기'));
    renderPinnedActions(card, channel);
    bindCardDrag(card);
    // 바로 튼 영상이 없을 때만(크롬이 못 트는 경우) 치지직 플레이어로 대신 (광고가 먼저 나올 수 있음)
    if (card.dataset.canPlay === 'true' && !card.querySelector('.chzzk-grid-preview-stream')) startPreviewVideo(card, channel.id);
    hover.pinned.push(card);
    if (hover.pinned.length > MAX_PINNED) closePinnedCard(hover.pinned[0]);
    clampCard(card);
  }

  /** 고정 플레이어를 닫습니다. */
  function closePinnedCard(card) {
    hover.pinned = hover.pinned.filter((item) => item !== card);
    stopCardMedia(card);
    card.remove();
  }

  /** 미리보기 영상에 소리 켜기/끄기 신호를 보냅니다. (content.js 셀 모드가 받음) */
  function postCardMuted(card, muted) {
    const stream = card.querySelector('.chzzk-grid-preview-stream');
    if (stream) stream.muted = muted; // 바로 튼 영상은 직접 (버튼을 누른 순간이라 소리 켜기 허용)
    const frame = card.querySelector('iframe.chzzk-grid-preview-frame');
    frame?.contentWindow?.postMessage({ source: 'chzzk-grid', type: 'SET_MUTED', muted, ducked: false }, CHZZK_LIVE_ORIGIN);
    card.classList.toggle('chzzk-grid-preview-sound', !muted);
    card.querySelectorAll('.chzzk-grid-preview-mute').forEach((button) => {
      button.textContent = muted ? '소리 켜기' : '소리 끄기';
    });
  }

  /** 소리 켜기/끄기를 바꿉니다. */
  function toggleCardSound(card) {
    if (card.classList.contains('chzzk-grid-preview-sound')) postCardMuted(card, true);
    else turnOnCardSound(card);
  }

  /** 이 카드 소리를 켜고 다른 미리보기 · 고정 플레이어 소리는 끕니다. (한 번에 하나만 들리게) */
  function turnOnCardSound(card) {
    [hover.card, ...hover.pinned].filter((item) => item && item !== card).forEach((item) => postCardMuted(item, true));
    const stream = card.querySelector('.chzzk-grid-preview-stream');
    const slider = card.querySelector('.chzzk-grid-preview-slider');
    if (stream && stream.volume === 0) stream.volume = hover.volume;
    if (slider && Number(slider.value) === 0) slider.value = String(Math.round(hover.volume * 100));
    postCardMuted(card, false);
  }

  /** 플레이어 크기를 작게(320) ↔ 크게(480) 바꿉니다. */
  function toggleCardSize(card, button) {
    const big = card.dataset.width === String(CARD_WIDTHS[0]);
    card.dataset.width = String(big ? CARD_WIDTHS[1] : CARD_WIDTHS[0]);
    card.style.width = `${card.dataset.width}px`;
    button.textContent = big ? '작게' : '크게';
    clampCard(card);
  }

  /** 이 방송을 멀티뷰에 넣고 카드는 닫습니다. (content.js addChannelToGrid 사용) */
  function addCardToGrid(card, channel) {
    if (typeof addChannelToGrid !== 'function') return;
    addChannelToGrid({ id: channel.id, name: channel.name || '추가된 채널', image: channel.image || '' });
    if (hover.card === card) hideHoverPreview();
    else closePinnedCard(card);
  }

  /* ---------- 고정 플레이어 옮기기 ---------- */

  /** 카드를 화면 안으로 되돌려 놓습니다. */
  function clampCard(card) {
    const maxLeft = Math.max(8, window.innerWidth - card.offsetWidth - 8);
    const maxTop = Math.max(8, window.innerHeight - card.offsetHeight - 8);
    card.style.left = `${Math.min(Math.max(8, card.offsetLeft), maxLeft)}px`;
    card.style.top = `${Math.min(Math.max(8, card.offsetTop), maxTop)}px`;
  }

  /** 버튼이 아닌 곳을 잡고 끌면 플레이어가 따라옵니다. */
  function bindCardDrag(card) {
    card.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button, input')) return;
      event.preventDefault();
      const offsetX = event.clientX - card.offsetLeft;
      const offsetY = event.clientY - card.offsetTop;
      card.setPointerCapture(event.pointerId);
      card.classList.add('chzzk-grid-preview-dragging');
      const move = (moveEvent) => {
        card.style.left = `${moveEvent.clientX - offsetX}px`;
        card.style.top = `${moveEvent.clientY - offsetY}px`;
        clampCard(card);
      };
      card.addEventListener('pointermove', move);
      card.addEventListener('lostpointercapture', () => {
        card.removeEventListener('pointermove', move);
        card.classList.remove('chzzk-grid-preview-dragging');
      }, { once: true });
    });
  }

  document.addEventListener('mouseover', handleHoverMove, true);
  document.addEventListener('mousedown', handlePointerDown, true);
  document.addEventListener('dragstart', hideHoverPreview, true);
  window.addEventListener('scroll', (event) => {
    if (!(event.target instanceof Element && event.target.closest(CARD_SELECTOR))) hideHoverPreview();
  }, true);
  window.addEventListener('blur', hideHoverPreview);
  window.addEventListener('resize', () => hover.pinned.forEach(clampCard));

  loadPreviewVolume();
  globalThis.chzzkGridLivePreview = { hide: hideHoverPreview };
}
