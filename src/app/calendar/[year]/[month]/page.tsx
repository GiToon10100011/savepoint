import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getMonthCalendar } from "@/features/calendar/calendar";
import { CalendarViews } from "@/features/calendar/components/calendar-views";
import { EventFilter } from "@/features/calendar/components/event-filter";
import { MonthCalendar } from "@/features/calendar/components/month-calendar";
import { MonthStats } from "@/features/calendar/components/month-stats";
import { CALENDAR_EVENT_TYPES } from "@/lib/calendar-events";
import { monthHref, parseEventTypes, parseMonthParams, seoulToday } from "@/lib/calendar-route";
import { appPool } from "@/server/db/client";
import { requireViewer } from "@/server/viewer";

export async function generateMetadata({ params }: PageProps<"/calendar/[year]/[month]">): Promise<Metadata> {
  const { year, month } = await params;
  const ym = parseMonthParams(year, month);
  return { title: ym ? `${ym.year}년 ${ym.month}월 달력` : "달력" };
}

export default function MonthPage({ params, searchParams }: PageProps<"/calendar/[year]/[month]">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 lg:px-8">
      <h1 className="type-h1">달력</h1>
      {/* 세션과 기록은 요청 시점 데이터라 Suspense 경계 안에서 읽는다(Cache Components). */}
      <Suspense fallback={null}>
        <MonthContent params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function MonthContent({ params, searchParams }: Pick<PageProps<"/calendar/[year]/[month]">, "params" | "searchParams">) {
  const route = await params;
  const ym = parseMonthParams(route.year, route.month);
  if (!ym) notFound();
  const types = parseEventTypes((await searchParams).types);
  // proxy가 한 번 걸러 주지만 낙관적 검사일 뿐이라 화면에서도 확인한다(로그인하면 이 화면으로 돌아온다).
  const viewer = await requireViewer(monthHref(ym.year, ym.month, types));

  const { days, stats } = await getMonthCalendar(appPool(), { authUserId: viewer.user.id, profileId: viewer.profile.id }, ym.year, ym.month, types);
  const empty = CALENDAR_EVENT_TYPES.every((type) => stats.counts[type] === 0);

  return (
    <div className="mt-6 grid gap-6">
      <CalendarViews current="month" year={ym.year} month={ym.month} types={types} />
      {/* 필터 칩이 글리프 + 이름을 항상 함께 보여 줘서 달력 칸의 모양을 읽는 범례 구실도 한다. */}
      <EventFilter types={types} hrefFor={(next) => monthHref(ym.year, ym.month, next)} />
      <MonthCalendar year={ym.year} month={ym.month} events={days} today={seoulToday()} types={types} />
      {empty ? <p className="type-body">이 달에는 기록이 없어요. 날짜를 눌러 플레이 기록을 남기거나 이 날 시작한 게임을 추가해 보세요.</p> : null}
      <MonthStats stats={stats} month={ym.month} />
    </div>
  );
}
