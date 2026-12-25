import Link from "next/link";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoreLink } from "@/features/games/components/game-grid";
import { appPool } from "@/server/db/client";
import { getViewer } from "@/server/viewer";
import { searchPeople } from "../follows";
import { PeopleList } from "./people-list";

/** 검색의 `유저` 탭. 닉네임·핸들로 찾고 바로 팔로우한다. 외부(IGDB) 검색은 하지 않는다. */
export async function PeopleSearch({ q, cursor }: { q: string; cursor: string | null }) {
  const session = await getViewer();
  const { items, nextCursor } = await searchPeople(appPool(), session?.profile.id ?? null, q, cursor);
  const query = new URLSearchParams({ tab: "users", ...(q ? { q } : {}) });

  return (
    <>
      <form action="/search" method="get" role="search" className="mt-6 flex gap-2">
        <input type="hidden" name="tab" value="users" />
        <Input key={q} name="q" type="search" defaultValue={q} aria-label="유저 검색" placeholder="닉네임 또는 핸들" autoComplete="off" />
        <Button type="submit">검색</Button>
        {q ? (
          <Link href="/search?tab=users" className={buttonClasses({ variant: "ghost" })}>
            취소
          </Link>
        ) : null}
      </form>

      <h2 className="type-h2 mt-10 [overflow-wrap:anywhere]">{q ? `‘${q}’ 검색 결과` : "유저"}</h2>

      {items.length > 0 ? (
        <PeopleList items={items} label="유저 목록" signedIn={session !== null} returnTo={`/search?${new URLSearchParams([...query, ...(cursor ? [["cursor", cursor]] : [])])}`} />
      ) : (
        <p className="type-body mt-6">{q ? (cursor ? "더 볼 사람이 없어요." : "검색 결과가 없어요.") : "닉네임이나 핸들로 찾아보세요."}</p>
      )}

      {nextCursor ? <MoreLink href={`/search?${new URLSearchParams({ tab: "users", q, cursor: nextCursor })}`} /> : null}
    </>
  );
}
