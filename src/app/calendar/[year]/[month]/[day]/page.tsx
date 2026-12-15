import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { buttonClasses } from "@/components/ui/button";
import { getDayEvents, listLibraryGameChoices } from "@/features/calendar/calendar";
import { DeleteSessionButton } from "@/features/calendar/components/delete-session-button";
import { EventFilter } from "@/features/calendar/components/event-filter";
import { EventItem } from "@/features/calendar/components/event-item";
import { SessionForm } from "@/features/calendar/components/session-form";
import { StartGamePanel } from "@/features/calendar/components/start-game-panel";
import { parseDateKey } from "@/lib/calendar";
import { formatDayTitle } from "@/lib/calendar-format";
import { dayHref, monthHref, parseDayParams, parseEventTypes, seoulToday } from "@/lib/calendar-route";
import { appPool } from "@/server/db/client";
import { requireViewer } from "@/server/viewer";

type DayPageProps = PageProps<"/calendar/[year]/[month]/[day]">;

export async function generateMetadata({ params }: DayPageProps): Promise<Metadata> {
  const { year, month, day } = await params;
  const date = parseDayParams(year, month, day);
  return { title: date ? `${formatDayTitle(date)} 달력` : "달력" };
}

export default function DayPage({ params, searchParams }: DayPageProps) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 lg:px-8">
      {/* 날짜는 주소에서 오고 세션과 기록은 요청 시점 데이터라 제목도 Suspense 경계 안에서 그린다(Cache Components). */}
      <Suspense fallback={null}>
        <DayContent params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function DayContent({ params, searchParams }: Pick<DayPageProps, "params" | "searchParams">) {
  const route = await params;
  const date = parseDayParams(route.year, route.month, route.day);
  if (!date) notFound();
  const query = await searchParams;
  const types = parseEventTypes(query.types);
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const viewer = await requireViewer(dayHref(date, types));
  const user = { authUserId: viewer.user.id, profileId: viewer.profile.id };

  const { year, month } = parseDateKey(date);
  // 세션을 읽은 뒤라 현재 시각을 읽어도 된다. 앞으로의 날짜에는 기록을 남길 수 없다(서버도 막는다).
  const future = date > seoulToday();
  const pool = appPool();
  const [events, games] = await Promise.all([getDayEvents(pool, user, date, types), future ? [] : listLibraryGameChoices(pool, user)]);

  return (
    <div className="grid gap-8">
      <header className="grid gap-3">
        <Link href={monthHref(year, month, types)} className={buttonClasses({ variant: "ghost", size: "sm", className: "justify-self-start" })}>
          ← {month}월 달력
        </Link>
        <h1 className="type-h1">{formatDayTitle(date)}</h1>
      </header>

      <section aria-labelledby="day-events-title" className="grid gap-4">
        <h2 id="day-events-title" className="type-h3">
          이 날의 기록
        </h2>
        <EventFilter types={types} hrefFor={(next) => dayHref(date, next)} />
        {events.length > 0 ? (
          <ul aria-label="이 날의 기록" className="border-t border-line">
            {events.map((event) => (
              <EventItem key={event.id} event={event} action={event.deletable ? <DeleteSessionButton eventId={event.id} gameTitle={event.game.title} /> : undefined} />
            ))}
          </ul>
        ) : (
          <p className="type-body">{types.length > 0 ? "고른 종류의 기록이 없어요." : "이 날에는 기록이 없어요."}</p>
        )}
      </section>

      {future ? (
        <p className="type-body">앞으로의 날짜에는 아직 기록을 남길 수 없어요. 그날이 되면 플레이 기록을 남기거나 시작한 게임을 추가해 보세요.</p>
      ) : (
        <>
          <section aria-labelledby="session-title" className="grid gap-3">
            <h2 id="session-title" className="type-h3">
              플레이 기록 남기기
            </h2>
            <SessionForm date={date} games={games} />
          </section>
          <StartGamePanel date={date} types={types} q={q} />
        </>
      )}
    </div>
  );
}
