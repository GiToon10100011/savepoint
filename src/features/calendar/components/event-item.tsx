import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { CalendarEventMark } from "@/components/calendar/calendar-event";
import { formatMinutes } from "@/lib/calendar-format";
import type { DayEvent } from "../calendar";

type EventItemProps = {
  /** 행을 그리는 데 쓰는 값만 받는다(프로필의 최근 기록처럼 지울 수 없는 목록도 쓴다). */
  event: Pick<DayEvent, "type" | "minutes" | "note" | "game">;
  /** 기록 옆에 보여 줄 날짜(엔딩 모아보기처럼 여러 날의 기록을 한 목록에 담을 때). */
  dateLabel?: ReactNode;
  /** 행 오른쪽의 동작(지우기 등). 링크 밖에 두어 버튼이 링크 안에 들어가지 않는다. */
  action?: ReactNode;
};

/**
 * 달력 기록 한 행: 표지 · 게임 이름 · 글리프 + 종류 이름 · (플레이 시간 · 메모). 게임 이름 쪽이 그 게임의 상세로 가는 링크다.
 * 표지는 장식이라 대체 텍스트를 비운다(이름이 링크 이름이다).
 */
export function EventItem({ event, dateLabel, action }: EventItemProps) {
  const { game } = event;
  const hasCover = game.coverUrl && game.coverWidth && game.coverHeight;

  return (
    <li className="flex items-center gap-3 border-b border-line py-3">
      <Link href={`/games/${game.slug}`} className="flex min-w-0 flex-1 items-center gap-3">
        {hasCover ? (
          <Image src={game.coverUrl as string} alt="" width={game.coverWidth as number} height={game.coverHeight as number} sizes="48px" className="h-auto w-12 shrink-0 border border-line" />
        ) : (
          <div aria-hidden="true" className="aspect-[3/4] w-12 shrink-0 border border-line bg-line-subtle" />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{game.title}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <CalendarEventMark type={event.type} />
            {event.minutes !== null ? <span className="type-body-sm text-muted">{formatMinutes(event.minutes)}</span> : null}
            {dateLabel ? <span className="type-body-sm text-muted">{dateLabel}</span> : null}
          </div>
          {event.note ? <p className="type-body-sm mt-1 text-muted [overflow-wrap:anywhere]">{event.note}</p> : null}
        </div>
      </Link>
      {action}
    </li>
  );
}
