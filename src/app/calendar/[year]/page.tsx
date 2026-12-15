import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { buttonClasses } from "@/components/ui/button";
import { getYearOverview } from "@/features/calendar/calendar";
import { CalendarViews } from "@/features/calendar/components/calendar-views";
import { EventFilter } from "@/features/calendar/components/event-filter";
import { parseDateKey } from "@/lib/calendar";
import { MAX_YEAR, MIN_YEAR, monthHref, parseEventTypes, parseYearParam, seoulToday, yearHref } from "@/lib/calendar-route";
import { cn } from "@/lib/cn";
import { appPool } from "@/server/db/client";
import { requireViewer } from "@/server/viewer";

export async function generateMetadata({ params }: PageProps<"/calendar/[year]">): Promise<Metadata> {
  const { year } = await params;
  const value = parseYearParam(year);
  return { title: value ? `${value}년 달력` : "달력" };
}

export default function YearPage({ params, searchParams }: PageProps<"/calendar/[year]">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 lg:px-8">
      <h1 className="type-h1">달력</h1>
      {/* 세션과 기록은 요청 시점 데이터라 Suspense 경계 안에서 읽는다(Cache Components). */}
      <Suspense fallback={null}>
        <YearContent params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function YearContent({ params, searchParams }: Pick<PageProps<"/calendar/[year]">, "params" | "searchParams">) {
  const route = await params;
  const year = parseYearParam(route.year);
  if (year === null) notFound();
  const types = parseEventTypes((await searchParams).types);
  const viewer = await requireViewer(yearHref(year, types));

  const counts = await getYearOverview(appPool(), { authUserId: viewer.user.id, profileId: viewer.profile.id }, year, types);
  const today = parseDateKey(seoulToday());
  const isThisYear = today.year === year;
  const total = counts.reduce((sum, n) => sum + n, 0);

  return (
    <div className="mt-6 grid gap-6">
      {/* `월간`은 올해면 이번 달, 다른 해면 1월로 간다. */}
      <CalendarViews current="year" year={year} month={isThisYear ? today.month : 1} types={types} />
      <EventFilter types={types} hrefFor={(next) => yearHref(year, next)} />

      <div className="flex items-center justify-between gap-2">
        {year > MIN_YEAR ? (
          <Link href={yearHref(year - 1, types)} className={buttonClasses({ variant: "ghost", size: "sm" })} aria-label={`${year - 1}년`}>
            ← {year - 1}
          </Link>
        ) : (
          <span aria-hidden="true" />
        )}
        <h2 className="type-h3">{year}년</h2>
        {year < MAX_YEAR ? (
          <Link href={yearHref(year + 1, types)} className={buttonClasses({ variant: "ghost", size: "sm" })} aria-label={`${year + 1}년`}>
            {year + 1} →
          </Link>
        ) : (
          <span aria-hidden="true" />
        )}
      </div>

      {total === 0 ? <p className="type-body">{types.length > 0 ? "이 해에는 고른 종류의 기록이 없어요." : "이 해에는 기록이 없어요."}</p> : null}

      <ol aria-label={`${year}년 월별 기록`} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {counts.map((count, index) => {
          const month = index + 1;
          const current = isThisYear && today.month === month;
          return (
            <li key={month}>
              <Link
                href={monthHref(year, month, types)}
                aria-current={current ? "date" : undefined}
                className={cn("flex min-h-20 flex-col justify-between border p-3 hover:bg-ink hover:text-on-inverse", current ? "border-2 border-ink" : "border-line")}
              >
                <span className="text-sm font-semibold">{month}월</span>
                <span className="type-mono">{count > 0 ? `${count.toLocaleString("en-US")}건` : "기록 없음"}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
