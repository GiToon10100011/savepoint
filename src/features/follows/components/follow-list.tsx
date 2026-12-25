import Link from "next/link";
import { notFound } from "next/navigation";
import { loadProfile } from "@/app/u/[handle]/load-profile";
import { MoreLink } from "@/features/games/components/game-grid";
import { appPool } from "@/server/db/client";
import { getViewer } from "@/server/viewer";
import { listFollows, type FollowKind } from "../follows";
import { PeopleList } from "./people-list";

const COPY: Record<FollowKind, { title: string; empty: string }> = {
  followers: { title: "팔로워", empty: "아직 팔로워가 없어요." },
  following: { title: "팔로잉", empty: "아직 팔로우한 사람이 없어요." },
};

type Props = {
  params: Promise<{ handle: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  kind: FollowKind;
};

/** 한 사람의 팔로워 또는 팔로잉 목록. */
export async function FollowList({ params, searchParams, kind }: Props) {
  const [{ handle }, query, session] = await Promise.all([params, searchParams, getViewer()]);
  const profile = await loadProfile(handle);
  if (!profile) notFound();

  const cursor = typeof query.cursor === "string" ? query.cursor : undefined;
  const { items, nextCursor } = await listFollows(appPool(), session?.profile.id ?? null, profile.id, kind, cursor);
  const { title, empty } = COPY[kind];
  const path = `/u/${profile.handle}/${kind}`;

  return (
    <>
      <p>
        <Link href={`/u/${profile.handle}`} className="inline-block py-0.5 text-sm underline underline-offset-4">
          @{profile.handle} 프로필
        </Link>
      </p>
      <h1 className="type-h1 mt-2 [overflow-wrap:anywhere]">
        {profile.nickname}의 {title}
      </h1>
      {items.length > 0 ? (
        <PeopleList items={items} label={`${title} 목록`} signedIn={session !== null} returnTo={cursor ? `${path}?${new URLSearchParams({ cursor })}` : path} />
      ) : (
        <p className="type-body mt-4">{cursor ? "더 볼 사람이 없어요." : empty}</p>
      )}
      <MoreLink href={nextCursor ? `${path}?${new URLSearchParams({ cursor: nextCursor })}` : null} />
    </>
  );
}
