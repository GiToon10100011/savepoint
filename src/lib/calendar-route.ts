import { daysInMonth, toDateKey, type DateKey } from "./calendar";
import { CALENDAR_EVENT_TYPES, type CalendarEventType } from "./calendar-events";
import { isRealDate } from "./keyset";

/**
 * 달력 주소(`/calendar/{YYYY}/{MM}/{DD}?types=…`)를 읽고 만드는 도우미. 주소의 값은 믿지 않는다: 4자리 연도와 2자리 월·일만 받아
 * 같은 화면에 주소가 여러 개 생기지 않게 하고, 알 수 없는 값은 `null`(없는 화면)이나 빈 목록(필터 없음)으로 읽는다.
 */

/** DB가 받는 날짜 범위(`game_play_events_date_range`)와 같다. */
export const MIN_YEAR = 1970;
export const MAX_YEAR = 2100;

/** 오늘의 한국 날짜. 서비스의 기준 시간대는 Asia/Seoul이라 서버·브라우저의 시간대와 상관없이 같은 날짜가 나온다. */
export function seoulToday(now: Date = new Date()): DateKey {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** `/calendar/{year}` */
export function parseYearParam(year: string): number | null {
  if (!/^\d{4}$/.test(year)) return null;
  const value = Number(year);
  return value >= MIN_YEAR && value <= MAX_YEAR ? value : null;
}

/** `/calendar/{year}/{month}`: 4자리 연도, 01–12월. */
export function parseMonthParams(year: string, month: string): { year: number; month: number } | null {
  const y = parseYearParam(year);
  if (y === null || !/^\d{2}$/.test(month)) return null;
  const m = Number(month);
  return m >= 1 && m <= 12 ? { year: y, month: m } : null;
}

/** `/calendar/{year}/{month}/{day}`: 그 달에 실제로 있는 날짜만(2월 30일은 없는 화면이다). */
export function parseDayParams(year: string, month: string, day: string): DateKey | null {
  const ym = parseMonthParams(year, month);
  if (!ym || !/^\d{2}$/.test(day)) return null;
  const d = Number(day);
  return d >= 1 && d <= daysInMonth(ym.year, ym.month) ? toDateKey(ym.year, ym.month, d) : null;
}

/**
 * `?types=ending_reached,rated`. 쉼표로 나눠 알려진 종류만 남기고, 중복을 없애고, 항상 같은 순서(`CALENDAR_EVENT_TYPES`)로 돌려준다.
 * 빈 목록은 "필터 없음(전체)"이다. 같은 필터가 주소 하나로만 나타나게 순서를 고정한다.
 */
export function parseEventTypes(value: string | string[] | undefined): CalendarEventType[] {
  const text = Array.isArray(value) ? value[0] : value;
  if (!text) return [];
  // 알 수 없는 값은 마지막에 `CALENDAR_EVENT_TYPES`로 걸러 내므로 여기서 따로 거르지 않는다(중복도 Set이 없앤다).
  const chosen = new Set(text.split(",").map((part) => part.trim()));
  return CALENDAR_EVENT_TYPES.filter((type) => chosen.has(type));
}

/** 칩을 눌렀을 때의 새 필터: 있으면 빼고 없으면 더한다. */
export function toggleEventType(current: CalendarEventType[], type: CalendarEventType): CalendarEventType[] {
  const next = new Set(current);
  if (!next.delete(type)) next.add(type);
  return CALENDAR_EVENT_TYPES.filter((candidate) => next.has(candidate));
}

const pad = (n: number) => String(n).padStart(2, "0");
const query = (types: CalendarEventType[]) => (types.length > 0 ? `?types=${types.join(",")}` : "");

export const yearHref = (year: number, types: CalendarEventType[] = []) => `/calendar/${year}${query(types)}`;
export const monthHref = (year: number, month: number, types: CalendarEventType[] = []) => `/calendar/${year}/${pad(month)}${query(types)}`;
export const dayHref = (key: DateKey, types: CalendarEventType[] = []) => `/calendar/${key.replaceAll("-", "/")}${query(types)}`;

/** `?from=2026-01-01`처럼 주소에 담긴 날짜. 실제 있는 날짜(1970–2100)만 받고, 아니면 `null`이다. */
export function parseDateParam(value: string | string[] | undefined): DateKey | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text && isRealDate(text) ? text : null;
}

/** 기간별 엔딩 목록(`/calendar/endings`)의 화면 상태. 모두 주소에 담는다. */
export type EndingsView = { from?: DateKey | null; to?: DateKey | null; types: CalendarEventType[]; cursor?: string | null };

export function endingsHref({ from, to, types, cursor }: EndingsView): string {
  const parts: string[] = [];
  if (from) parts.push(`from=${from}`);
  if (to) parts.push(`to=${to}`);
  if (types.length > 0) parts.push(`types=${types.join(",")}`);
  if (cursor) parts.push(`cursor=${encodeURIComponent(cursor)}`);
  return parts.length > 0 ? `/calendar/endings?${parts.join("&")}` : "/calendar/endings";
}
