import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { searchGames } from "@/features/games/search";
import type { DateKey } from "@/lib/calendar";
import type { CalendarEventType } from "@/lib/calendar-events";
import { dayHref } from "@/lib/calendar-route";
import { appPool } from "@/server/db/client";
import { StartGameButton } from "./start-game-button";

const RESULT_LIMIT = 8;

type StartGamePanelProps = {
  /** 시작일로 남길 날짜(그 화면의 날짜). */
  date: DateKey;
  /** 지금 걸려 있는 종류 필터. 검색해도 유지한다. */
  types: CalendarEventType[];
  /** 검색어. 비어 있으면 결과 없이 안내만 보여 준다. */
  q: string;
};

/**
 * `게임 추가하기`: 이 날 시작한 게임을 우리 서비스의 게임 중에서 찾아 라이브러리에 담고 시작일을 이 날로 남긴다.
 * 검색은 주소(`?q=`)에 담기는 GET 폼이라 JS 없이도 동작하고 새로고침에 안전하다. 서비스에 아직 없는 게임은 `게임 검색`에서 IGDB로
 * 가져온 뒤 다시 찾는다(여기서는 외부 API를 부르지 않는다).
 */
export async function StartGamePanel({ date, types, q }: StartGamePanelProps) {
  const hits = q ? (await searchGames(appPool(), q, { limit: RESULT_LIMIT })).items : null;

  return (
    <section aria-labelledby="start-game-title" className="grid gap-3">
      <div>
        <h2 id="start-game-title" className="type-h3">
          게임 추가하기
        </h2>
        <p className="type-body-sm mt-1 text-muted">이 날 플레이를 시작한 게임을 찾아 담아요. 라이브러리에 없으면 함께 추가되고, 이미 시작일이 있는 게임은 그대로 둬요.</p>
      </div>

      {/* 검색어가 바뀌면 입력칸이 주소의 값을 따라가도록 key를 건다(defaultValue는 처음 그릴 때만 반영된다). */}
      <form key={q} action={dayHref(date)} method="get" className="flex gap-2">
        <Input name="q" type="search" defaultValue={q} aria-label="추가할 게임 검색" placeholder="게임 이름" autoComplete="off" maxLength={100} />
        {types.length > 0 ? <input type="hidden" name="types" value={types.join(",")} /> : null}
        <Button type="submit" variant="secondary">
          검색
        </Button>
      </form>

      {hits === null ? null : hits.length > 0 ? (
        <ul aria-label="검색 결과" className="border-t border-line">
          {hits.map((hit) => {
            const title = hit.titleKo ?? hit.title;
            const hasCover = hit.coverUrl && hit.coverWidth && hit.coverHeight;
            return (
              <li key={hit.id} className="flex items-center gap-3 border-b border-line py-3">
                {hasCover ? (
                  <Image src={hit.coverUrl as string} alt="" width={hit.coverWidth as number} height={hit.coverHeight as number} sizes="40px" className="h-auto w-10 shrink-0 border border-line" />
                ) : (
                  <div aria-hidden="true" className="aspect-[3/4] w-10 shrink-0 border border-line bg-line-subtle" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{title}</p>
                  {hit.releaseDate ? <p className="type-body-sm text-muted">{hit.releaseDate.slice(0, 4)}년 출시</p> : null}
                </div>
                <StartGameButton gameId={hit.id} gameTitle={title} date={date} />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="type-body-sm">
          ‘{q}’에 맞는 게임이 없어요.{" "}
          <Link href={`/search?${new URLSearchParams({ q })}`} className="font-semibold underline underline-offset-4">
            게임 검색에서 찾아 가져오기
          </Link>
        </p>
      )}
    </section>
  );
}
