/**
 * 치즈그리드 chat-vote.js — 🗳️ 채팅 투표 집계
 * 방송인이 "1번 2번 골라 주세요" 하면 채팅에 올라오는 숫자를 세서 화면 위에 막대그래프로 보여 줍니다.
 * - 채팅 감시(content.js의 countChatMutations)가 새 채팅 줄마다 checkChatVote를 부릅니다.
 * - 한 사람은 한 표(마지막에 고른 번호)만. 30초 동안 새 표가 없으면 "투표 끝" → 15초 뒤 사라짐
 * - 멀티뷰: 칸 iframe이 최상위 페이지에 VOTE_HIT로 알려 주고 칸 위에 표시 / 방송 하나 볼 때: 플레이어 위에 표시
 * content.js보다 먼저 불러오며, MESSAGE_SOURCE · CHZZK_ORIGIN · gridState · chatWatchState 등은 content.js 것을 씁니다.
 */

const VOTE_STORAGE_KEY = 'chatVote';
const VOTE_MESSAGE_PATTERN = /^\s*([1-9])\1{0,9}\s*(번|번이요|번요)?\s*[!?.~ㅋㅎ]*\s*$/;
const VOTE_MIN_VOTERS = 6; // 우연히 숫자 하나 친 것과 구분하려고 6명 이상 모이면 표시
const VOTE_IDLE_MS = 30 * 1000;
const VOTE_END_SHOW_MS = 15 * 1000;
const VOTE_TICK_MS = 1000;
const MAX_VOTERS = 5000;

const voteState = { enabled: true, rounds: new Map(), timer: 0 };

/* ---------- 설정 ---------- */

/** 투표 집계 설정(기본 켬)을 불러오고, 사이드 패널에서 바꾸면 바로 반영합니다. */
async function loadVoteSettings() {
  try {
    const data = await chrome.storage.local.get(VOTE_STORAGE_KEY);
    voteState.enabled = data[VOTE_STORAGE_KEY]?.enabled !== false;
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes[VOTE_STORAGE_KEY]) return;
      voteState.enabled = changes[VOTE_STORAGE_KEY].newValue?.enabled !== false;
      if (!voteState.enabled) clearAllVotes();
    });
  } catch (error) {
    console.warn('[치즈그리드] 투표 집계 설정을 불러올 수 없습니다:', error.message);
  }
}

/* ---------- 채팅 줄 읽기 (칸 iframe · 채팅 iframe · 방송 페이지) ---------- */

/** 채팅 줄에서 닉네임과 내용을 나눕니다. 닉네임 버튼을 못 찾으면 줄 전체를 내용으로 봅니다. */
function readChatLine(node) {
  const nicknameButton = node.querySelector('button[class*="nickname"]');
  const full = (node.textContent || '').trim();
  if (!nicknameButton) return { voter: '', message: full };
  const voter = (nicknameButton.textContent || '').trim();
  const parent = nicknameButton.parentElement;
  const message = [...parent.childNodes]
    .filter((child) => child !== nicknameButton && !child.contains?.(nicknameButton))
    .map((child) => child.textContent || '')
    .join('')
    .trim();
  return { voter, message };
}

/** 새 채팅 줄이 "1", "2번", "333" 같은 투표면 집계로 보냅니다. (감시 시작 직후 쌓이는 예전 채팅은 제외) */
function checkChatVote(node) {
  if (!voteState.enabled || Date.now() - chatWatchState.attachedAt < KEYWORD_WARMUP_MS) return;
  const { voter, message } = readChatLine(node);
  const choice = Number(message.match(VOTE_MESSAGE_PATTERN)?.[1]);
  if (!choice) return;
  const voterKey = voter || `익명-${Math.random().toString(36).slice(2)}`;
  if (chatWatchState.kind === 'page') {
    recordVote(chatWatchState.channelId, choice, voterKey);
    return;
  }
  const hit = { source: MESSAGE_SOURCE, type: 'VOTE_HIT', channelId: chatWatchState.channelId, choice, voter: voterKey.slice(0, 40) };
  window.top.postMessage(hit, CHZZK_ORIGIN);
}

/* ---------- 집계 (최상위 페이지) ---------- */

/** 멀티뷰 칸에서 온 투표를 받습니다. */
function handleVoteHit(data) {
  const channelId = typeof data.channelId === 'string' ? data.channelId.toLowerCase() : '';
  const choice = Number(data.choice);
  if (!gridState.cells.has(channelId) || !Number.isInteger(choice) || choice < 1 || choice > 9) return;
  recordVote(channelId, choice, String(data.voter || '').slice(0, 40));
}

function recordVote(channelId, choice, voter) {
  if (!channelId || !voter || !voteState.enabled) return;
  let round = voteState.rounds.get(channelId);
  if (!round || round.endedAt) {
    round?.card?.remove();
    round = { votes: new Map(), lastAt: 0, endedAt: 0, dismissed: false, card: null, inGrid: Boolean(gridState.overlay) };
    voteState.rounds.set(channelId, round);
  }
  if (round.votes.size >= MAX_VOTERS && !round.votes.has(voter)) return;
  round.votes.delete(voter); // 마지막에 고른 번호로 바꿈 (순서도 맨 뒤로)
  round.votes.set(voter, choice);
  round.lastAt = Date.now();
  renderVoteCard(channelId, round);
  if (!voteState.timer) voteState.timer = setInterval(tickVotes, VOTE_TICK_MS);
}

/** 1초마다: 30초 조용하면 "투표 끝", 그 뒤 15초 지나면 지웁니다. */
function tickVotes() {
  const now = Date.now();
  voteState.rounds.forEach((round, channelId) => {
    if (!round.endedAt && now - round.lastAt > VOTE_IDLE_MS) round.endedAt = now;
    if (round.endedAt && now - round.endedAt > VOTE_END_SHOW_MS) {
      round.card?.remove();
      voteState.rounds.delete(channelId);
      return;
    }
    renderVoteCard(channelId, round);
  });
  if (!voteState.rounds.size) {
    clearInterval(voteState.timer);
    voteState.timer = 0;
  }
}

function clearAllVotes() {
  voteState.rounds.forEach((round) => round.card?.remove());
  voteState.rounds.clear();
}

/** 번호별 표 수를 셉니다. → [{ choice, count }] (번호 순) */
function countVotes(round) {
  const counts = new Map();
  round.votes.forEach((choice) => counts.set(choice, (counts.get(choice) || 0) + 1));
  return [...counts.entries()].map(([choice, count]) => ({ choice, count })).sort((a, b) => a.choice - b.choice);
}

/* ---------- 화면 표시 ---------- */

function createVoteCard(channelId, round) {
  const card = document.createElement('div');
  card.className = 'chzzk-grid-vote';
  card.setAttribute('role', 'status');
  const head = document.createElement('div');
  head.className = 'chzzk-grid-vote-head';
  const title = document.createElement('strong');
  title.className = 'chzzk-grid-vote-title';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'chzzk-grid-vote-close';
  close.textContent = '✕';
  close.title = '이번 투표 숨기기';
  close.addEventListener('click', () => {
    round.dismissed = true;
    card.remove();
  });
  const rows = document.createElement('div');
  rows.className = 'chzzk-grid-vote-rows';
  head.append(title, close);
  card.append(head, rows);
  return card;
}

/** 투표 카드를 붙일 곳: 멀티뷰면 그 칸, 방송 하나면 화면(body)에 띄워 플레이어 위로 맞춤 */
function placeVoteCard(channelId, card, inGrid) {
  if (inGrid !== Boolean(gridState.overlay)) return false; // 멀티뷰를 닫거나 열면 그 투표는 정리
  const cellVideo = gridState.cells.get(channelId)?.querySelector('.chzzk-grid-video');
  if (gridState.overlay && cellVideo) {
    if (card.parentElement !== cellVideo) cellVideo.append(card);
    card.classList.remove('chzzk-grid-vote-floating');
    return true;
  }
  const rect = findMainVideo()?.getBoundingClientRect();
  if (gridState.overlay || !rect || rect.width < 200) return false;
  if (card.parentElement !== document.body) document.body.append(card);
  card.classList.add('chzzk-grid-vote-floating');
  card.style.left = `${Math.round(rect.left + 12)}px`;
  card.style.top = `${Math.round(rect.top + 12)}px`;
  return true;
}

function renderVoteRow(choice, count, total, leader) {
  const row = document.createElement('div');
  row.className = `chzzk-grid-vote-row${leader ? ' chzzk-grid-vote-leader' : ''}`;
  const percent = Math.round((count / total) * 100);
  const label = document.createElement('span');
  label.className = 'chzzk-grid-vote-choice';
  label.textContent = `${choice}번`;
  const track = document.createElement('span');
  track.className = 'chzzk-grid-vote-track';
  const bar = document.createElement('span');
  bar.className = 'chzzk-grid-vote-bar';
  bar.style.width = `${percent}%`;
  track.append(bar);
  const value = document.createElement('span');
  value.className = 'chzzk-grid-vote-value';
  value.textContent = `${percent}% · ${count}`;
  row.append(label, track, value);
  return row;
}

function renderVoteCard(channelId, round) {
  if (round.dismissed || round.votes.size < VOTE_MIN_VOTERS) return;
  round.card ||= createVoteCard(channelId, round);
  if (!placeVoteCard(channelId, round.card, round.inGrid)) {
    round.card.remove();
    return;
  }
  const counts = countVotes(round);
  const total = round.votes.size;
  const top = Math.max(...counts.map((item) => item.count));
  round.card.classList.toggle('chzzk-grid-vote-ended', Boolean(round.endedAt));
  round.card.querySelector('.chzzk-grid-vote-title').textContent = `${round.endedAt ? '투표 끝' : '채팅 투표'} · ${total}명`;
  round.card.querySelector('.chzzk-grid-vote-rows')
    .replaceChildren(...counts.map(({ choice, count }) => renderVoteRow(choice, count, total, count === top)));
}
