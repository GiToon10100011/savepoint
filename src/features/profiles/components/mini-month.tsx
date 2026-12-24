import { CalendarLegend, EventGlyph } from "@/components/calendar/calendar-event";
import { buildMonthGrid, type DateKey } from "@/lib/calendar";
import { describeDayEvents, presentEventTypes, type DayEvents } from "@/lib/calendar-events";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** 이번 달 기록이 있는 날을 글리프로 보여 주는 작은 달력. 링크·조작이 없는 읽기 전용 표다. */
export function MiniMonth({ year, month, days }: { year: number; month: number; days: Record<DateKey, DayEvents> }) {
  return (
    <div className="mt-3">
      <table className="w-full table-fixed border-collapse">
        <caption className="type-body-sm pb-2 text-left">
          {year}년 {month}월
        </caption>
        <thead>
          <tr>
            {WEEKDAYS.map((weekday) => (
              <th key={weekday} scope="col" className="type-body-sm border border-line py-1 text-muted">
                {weekday}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {buildMonthGrid(year, month).map((week, index) => (
            <tr key={index}>
              {week.map((cell, weekday) => (
                <td key={weekday} className="h-12 border border-line p-1 align-top">
                  {cell ? (
                    <>
                      <span className="type-mono text-xs">{cell.day}</span>
                      {presentEventTypes(days[cell.key]).length > 0 ? (
                        <>
                          <span className="mt-1 flex flex-wrap gap-0.5">
                            {presentEventTypes(days[cell.key]).map((type) => (
                              <EventGlyph key={type} type={type} />
                            ))}
                          </span>
                          <span className="sr-only">{describeDayEvents(days[cell.key])}</span>
                        </>
                      ) : null}
                    </>
                  ) : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2">
        <CalendarLegend />
      </div>
    </div>
  );
}
