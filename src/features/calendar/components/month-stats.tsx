import { EventGlyph } from "@/components/calendar/calendar-event";
import { CALENDAR_EVENT_META, CALENDAR_EVENT_TYPES } from "@/lib/calendar-events";
import { formatMinutes } from "@/lib/calendar-format";
import type { MonthStats as Stats } from "../calendar";

/**
 * 그 달의 종류별 건수와 플레이 기록 시간. 종류 필터와 상관없이 그 달 전체를 센다(필터는 달력 칸만 줄인다).
 * 건수는 글리프 + 이름 + 숫자라 색을 몰라도 읽히고, 목록(`dl`)이라 스크린리더가 이름과 값을 짝으로 읽는다.
 */
export function MonthStats({ stats, month }: { stats: Stats; month: number }) {
  return (
    <section aria-labelledby="month-stats-title">
      <h2 id="month-stats-title" className="type-h3">
        {month}월의 기록
      </h2>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        {CALENDAR_EVENT_TYPES.map((type) => (
          <div key={type} className="flex items-baseline justify-between gap-2 border-b border-line pb-2">
            <dt className="inline-flex items-center gap-1.5 text-sm">
              <EventGlyph type={type} />
              {CALENDAR_EVENT_META[type].label}
            </dt>
            <dd className="type-mono text-right">
              {stats.counts[type].toLocaleString("en-US")}
              {type === "play_session" && stats.playMinutes > 0 ? <span className="ml-1 text-muted">· {formatMinutes(stats.playMinutes)}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
