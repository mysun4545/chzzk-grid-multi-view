/**
 * 치즈그리드 achievements.js — 🏆 시청 업적 배지 (목록 · 계산 공용 파일)
 * background.js(importScripts) · dashboard.html · sidepanel.html에서 같이 씁니다.
 * - 진행 숫자(stats)는 background.js가 chrome.storage.local 'achievements'에 쌓습니다.
 *   (시청 기록은 60일 지나면 지워지지만 업적용 누적 숫자는 계속 남김)
 * - goal 이상이 되면 달성. 한 번 달성한 업적은 기록을 지워도 그대로 남습니다.
 */

const ACHIEVEMENT_STORAGE_KEY = 'achievements';

// glyph: 배지 동그라미 안 글자 / metric: stats 이름 / unit: 진행 표시 단위 ('시간'은 분을 시간으로 바꿔 보여 줌)
const ACHIEVEMENTS = [
  { id: 'first-minute', glyph: '1', name: '첫 멀티뷰', desc: '멀티뷰로 1분 보기', metric: 'totalMinutes', goal: 1, unit: '분' },
  { id: 'hours-10', glyph: '10h', name: '멀티뷰 새싹', desc: '멀티뷰 모두 합쳐 10시간', metric: 'totalMinutes', goal: 600, unit: '시간' },
  { id: 'hours-50', glyph: '50h', name: '멀티뷰 단골', desc: '멀티뷰 모두 합쳐 50시간', metric: 'totalMinutes', goal: 3000, unit: '시간' },
  { id: 'hours-100', glyph: '100h', name: '멀티뷰 장인', desc: '멀티뷰 모두 합쳐 100시간', metric: 'totalMinutes', goal: 6000, unit: '시간' },
  { id: 'split-3', glyph: '3', name: '삼각 편대', desc: '3분할 이상으로 보기', metric: 'maxSplit', goal: 3, unit: '분할' },
  { id: 'split-6', glyph: '6', name: '꽉 찬 화면', desc: '6분할을 꽉 채워 보기', metric: 'maxSplit', goal: 6, unit: '분할' },
  { id: 'night', glyph: '밤', name: '올빼미', desc: '새벽 2~5시에 30분 보기', metric: 'nightMinutes', goal: 30, unit: '분' },
  { id: 'morning', glyph: '아침', name: '아침형 시청자', desc: '아침 6~9시에 30분 보기', metric: 'morningMinutes', goal: 30, unit: '분' },
  { id: 'marathon', glyph: '5h', name: '마라톤', desc: '하루에 5시간 보기', metric: 'bestDayMinutes', goal: 300, unit: '시간' },
  { id: 'streak-3', glyph: '3일', name: '꾸준함', desc: '3일 연속 보기', metric: 'bestStreak', goal: 3, unit: '일' },
  { id: 'streak-7', glyph: '7일', name: '개근상', desc: '7일 연속 보기', metric: 'bestStreak', goal: 7, unit: '일' },
  { id: 'channels-20', glyph: '20', name: '채널 수집가', desc: '서로 다른 채널 20개 보기', metric: 'channelCount', goal: 20, unit: '개' },
  { id: 'fan', glyph: '최애', name: '최애 채널', desc: '한 채널을 10시간 보기 (최근 60일)', metric: 'bestChannelMinutes', goal: 600, unit: '시간' },
  { id: 'combos-10', glyph: '10', name: '조합 연구가', desc: '서로 다른 조합 10개 보기', metric: 'comboCount', goal: 10, unit: '개' },
  { id: 'favorites-3', glyph: '★3', name: '즐겨찾기 부자', desc: '즐겨찾기 조합 3개 만들기', metric: 'favoriteCount', goal: 3, unit: '개' },
  { id: 'highlights-10', glyph: '찰칵', name: '하이라이트 수집가', desc: '하이라이트 10장 모으기', metric: 'highlightCount', goal: 10, unit: '장' },
];

/** 저장된 업적 기록을 안전한 모양으로 맞춥니다. */
function normalizeAchievementRecord(raw) {
  const record = raw && typeof raw === 'object' ? raw : {};
  return {
    stats: record.stats && typeof record.stats === 'object' ? { ...record.stats } : {},
    unlocked: record.unlocked && typeof record.unlocked === 'object' ? { ...record.unlocked } : {},
    channelIds: Array.isArray(record.channelIds) ? record.channelIds.slice(0, 500) : [],
  };
}

function getAchievementValue(stats, achievement) {
  const value = Number(stats?.[achievement.metric]);
  return Number.isFinite(value) ? value : 0;
}

/** 진행 정도를 글자로: "3/10시간", "12/30분", "2/3개" */
function formatAchievementProgress(achievement, value) {
  const done = Math.min(value, achievement.goal);
  if (achievement.unit === '시간') return `${Math.floor(done / 60)}/${achievement.goal / 60}시간`;
  return `${done}/${achievement.goal}${achievement.unit}`;
}

/** 새로 달성한 업적 목록 (아직 기록에 없는 것만) */
function findNewAchievements(record) {
  return ACHIEVEMENTS.filter((achievement) => !record.unlocked[achievement.id]
    && getAchievementValue(record.stats, achievement) >= achievement.goal);
}
