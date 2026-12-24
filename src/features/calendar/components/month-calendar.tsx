"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { CalendarGrid, CalendarHeader } from "@/components/calendar/calendar-grid";
import { parseDateKey, type DateKey } from "@/lib/calendar";
import type { CalendarEventType, DayEvents } from "@/lib/calendar-events";
import { dayHref, MAX_YEAR, MIN_YEAR, monthHref } from "@/lib/calendar-route";

/**
 * 달마다 주소가 달라(`/calendar/2026/11`) 다른 달로 가면 키보드로 옮기던 위치를 잃는다.
 * 이동하기 직전에 도착할 달과 위치를 적어 두면, 그 달이 화면에 나타날 때 읽어서 같은 칸·같은 버튼에 포커스를 돌려 준다.
 *
 * "새로 만들어질 때"가 아니라 "나타날 때"여야 한다. Next는 떠난 화면을 숨긴 채 DOM에 남겼다가(Activity) 다시 보여 주므로,
 * 이미 가 본 달은 새로 만들어지지 않고 효과만 다시 실행된다. 처음 가는 달은 새로 만들어지며 같은 효과가 실행된다.
 * 모듈 변수에 두는 건 화면이 나타날 때만 쓰는 값이기 때문이다(서버에서는 쓰는 곳이 없어 항상 비어 있다).
 */
type FocusTarget = { kind: "cell"; key: DateKey } | { kind: "control"; label: "이전 달" | "다음 달" | "이번 달" };
type Resume = FocusTarget & { year: number; month: number };
let resume: Resume | null = null;

type MonthCalendarProps = {
  year: number;
  month: number;
  events: Record<DateKey, DayEvents>;
  /** 한국 기준 오늘. 서버가 정해서 넘긴다(브라우저 시간대와 상관없이 같은 날을 가리킨다). */
  today: DateKey;
  /** 지금 걸려 있는 종류 필터. 달·날을 옮겨도 유지한다. */
  types: CalendarEventType[];
};

/** 월 이동·날짜 선택이 모두 주소 이동이다(공유·새로고침·뒤로 가기에 안전하다). */
export function MonthCalendar({ year, month, events, today, types }: MonthCalendarProps) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const current = parseDateKey(today);
  const isThisMonth = current.year === year && current.month === month;

  // 이 달이 만들어질 때와, 숨겨 둔 화면이 다시 나타날 때 모두 실행된다(Activity는 나타날 때 효과를 다시 실행한다).
  useEffect(() => {
    const request = resume;
    // 요청은 어느 달이 나타나든 한 번만 쓴다. 이동이 끊겨 남은 요청이 나중에 엉뚱한 곳에 포커스를 주지 않게 한다.
    resume = null;
    const root = rootRef.current;
    if (!request || !root || request.year !== year || request.month !== month) return;
    if (request.kind === "cell") {
      // 칸에 포커스가 들어가면 달력(roving tabindex)의 기준 위치도 따라온다(그리드의 onFocus).
      root.querySelector<HTMLButtonElement>(`[data-date="${request.key}"]`)?.focus();
      return;
    }
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>("button"));
    const target = buttons.find((button) => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === request.label);
    // `이번 달` 버튼은 이번 달에서는 그려지지 않는다. 그때는 오늘 칸으로 돌아온다.
    // 지원하는 첫·마지막 달에서는 버튼이 꺼져 있다. 그때는 첫 칸으로 간다.
    const fallback = root.querySelector<HTMLButtonElement>(`[data-date="${today}"]`) ?? root.querySelector<HTMLButtonElement>("[data-date]");
    (target && !target.disabled ? target : fallback)?.focus();
  }, [year, month, today]);

  function go(target: { year: number; month: number }, focus: FocusTarget | null) {
    if (target.year < MIN_YEAR || target.year > MAX_YEAR) return; // 그 너머의 달은 없는 화면이다
    resume = focus && { ...focus, year: target.year, month: target.month };
    router.push(monthHref(target.year, target.month, types), { scroll: false });
  }

  return (
    <div ref={rootRef} className="grid gap-3">
      <CalendarHeader
        year={year}
        month={month}
        onMonthChange={(y, m) => go({ year: y, month: m }, { kind: "control", label: y * 12 + m < year * 12 + month ? "이전 달" : "다음 달" })}
        prevDisabled={year === MIN_YEAR && month === 1}
        nextDisabled={year === MAX_YEAR && month === 12}
        onToday={isThisMonth ? undefined : () => go(current, { kind: "control", label: "이번 달" })}
      />
      <CalendarGrid
        year={year}
        month={month}
        events={events}
        today={today}
        onSelect={(key) => router.push(dayHref(key, types))}
        onMonthChange={(y, m, focus) => go({ year: y, month: m }, focus ? { kind: "cell", key: focus } : null)}
      />
    </div>
  );
}
