import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listMilestones, MILESTONE_TYPES, type MilestoneType } from "@/features/calendar/calendar";
import { CalendarViews } from "@/features/calendar/components/calendar-views";
import { EventFilter } from "@/features/calendar/components/event-filter";
import { EventItem } from "@/features/calendar/components/event-item";
import { parseDateKey } from "@/lib/calendar";
import { formatDayTitle } from "@/lib/calendar-format";
import { dayHref, endingsHref, MAX_YEAR, MIN_YEAR, parseDateParam, parseEventTypes, seoulToday } from "@/lib/calendar-route";
import { appPool } from "@/server/db/client";
import { requireViewer } from "@/server/viewer";

export const metadata: Metadata = { title: "엔딩 모아보기" };

const isMilestone = (type: string): type is MilestoneType => (MILESTONE_TYPES as readonly string[]).includes(type);

export default function EndingsPage({ searchParams }: PageProps<"/calendar/endings">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 lg:px-8">
      <h1 className="type-h1">달력</h1>
      {/* 세션과 기록은 요청 시점 데이터라 Suspense 경계 안에서 읽는다(Cache Components). */}
      <Suspense fallback={null}>
        <EndingsContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function EndingsContent({ searchParams }: Pick<PageProps<"/calendar/endings">, "searchParams">) {
  const params = await searchParams;
  // 엔딩·100% 종류만 보여 준다. 다른 종류가 주소에 섞여 와도 걸러 낸다.
  const types = parseEventTypes(params.types).filter(isMilestone);
  const cursor = typeof params.cursor === "string" ? params.cursor : null;
  const givenFrom = parseDateParam(params.from);
  const givenTo = parseDateParam(params.to);

  // 세션을 먼저 읽는다: 로그인 뒤 같은 기간으로 돌아오고, 요청 시점이 정해져 현재 시각도 읽을 수 있다.
  const viewer = await requireViewer(givenFrom && givenTo ? endingsHref({ from: givenFrom, to: givenTo, types }) : "/calendar/endings");
  const today = parseDateKey(seoulToday());
  // 기간을 정하지 않았으면 올해 1월 1일부터 12월 31일까지다.
  const from = givenFrom ?? `${today.year}-01-01`;
  const to = givenTo ?? `${today.year}-12-31`;

  const { items, nextCursor } = await listMilestones(appPool(), { authUserId: viewer.user.id, profileId: viewer.profile.id }, { types, from, to, cursor });

  return (
    <div className="mt-6 grid gap-6">
      <CalendarViews current="endings" year={today.year} month={today.month} types={types} />

      <section aria-labelledby="endings-title" className="grid gap-4">
        <h2 id="endings-title" className="type-h3">
          엔딩 모아보기
        </h2>

        {/* 기간은 주소에 담기는 GET 폼이다. 기간이 바뀌면 이어 보기 커서는 버리고 처음부터 읽는다. */}
        <form key={`${from}/${to}`} action="/calendar/endings" method="get" className="flex flex-wrap items-end gap-3">
          <div className="min-w-36 flex-1">
            <label htmlFor="endings-from" className="mb-2 block text-sm font-semibold">
              시작일
            </label>
            <Input id="endings-from" name="from" type="date" defaultValue={from} min={`${MIN_YEAR}-01-01`} max={`${MAX_YEAR}-12-31`} required />
          </div>
          <div className="min-w-36 flex-1">
            <label htmlFor="endings-to" className="mb-2 block text-sm font-semibold">
              종료일
            </label>
            <Input id="endings-to" name="to" type="date" defaultValue={to} min={`${MIN_YEAR}-01-01`} max={`${MAX_YEAR}-12-31`} required />
          </div>
          {types.length > 0 ? <input type="hidden" name="types" value={types.join(",")} /> : null}
          <Button type="submit" variant="secondary">
            조회
          </Button>
        </form>

        <EventFilter types={types} options={MILESTONE_TYPES} hrefFor={(next) => endingsHref({ from, to, types: next })} />

        {from > to ? (
          <p className="type-body">시작일이 종료일보다 늦어요. 기간을 다시 골라 주세요.</p>
        ) : items.length > 0 ? (
          <>
            <ul aria-label={`${formatDayTitle(from)}부터 ${formatDayTitle(to)}까지의 엔딩`} className="border-t border-line">
              {items.map((item) => (
                <EventItem
                  key={item.id}
                  event={item}
                  dateLabel={formatDayTitle(item.on)}
                  action={
                    <Link href={dayHref(item.on)} aria-label={`그날 보기, ${item.game.title}, ${formatDayTitle(item.on)}`} className={buttonClasses({ variant: "ghost", size: "sm", className: "shrink-0" })}>
                      그날 보기
                    </Link>
                  }
                />
              ))}
            </ul>
            {nextCursor ? (
              <Link href={endingsHref({ from, to, types, cursor: nextCursor })} className={buttonClasses({ variant: "secondary", className: "justify-self-center" })}>
                더 보기
              </Link>
            ) : null}
          </>
        ) : (
          <p className="type-body">이 기간에는 엔딩을 본 기록이 없어요. 날짜를 눌러 게임을 추가하거나 라이브러리에서 상태를 바꿔 보세요.</p>
        )}
      </section>
    </div>
  );
}
