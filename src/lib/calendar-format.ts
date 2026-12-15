import { parseDateKey, weekdayOf, type DateKey } from "./calendar";

const WEEKDAY_NAMES = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

/** 플레이 시간(분)을 `45분`·`1시간`·`1시간 30분`으로. 1,000시간이 넘으면 자리 구분을 넣는다. */
export function formatMinutes(minutes: number): string {
  const total = Math.max(0, Math.floor(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest}분`;
  const hoursText = `${hours.toLocaleString("en-US")}시간`;
  return rest === 0 ? hoursText : `${hoursText} ${rest}분`;
}

/** `2026-11-08` → `2026년 11월 8일 일요일`. 요일은 날짜 계산(UTC)이라 서버·브라우저 시간대와 상관없다. */
export function formatDayTitle(key: DateKey): string {
  const { year, month, day } = parseDateKey(key);
  return `${year}년 ${month}월 ${day}일 ${WEEKDAY_NAMES[weekdayOf(key)]}`;
}
