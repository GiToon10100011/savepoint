import type { Pool } from "pg";
import { HANDLE_PATTERN } from "@/features/profiles/handle";
import { isRealTimestamp } from "@/lib/keyset";
import { runAsUser } from "@/server/db/with-user";

/** 팔로우하는 사용자. 세션의 인증 ID와 앱 프로필 ID가 모두 있어야 RLS를 통과한다. */
export type Follower = { authUserId: string; profileId: string };

export class SelfFollowError extends Error {
  constructor() {
    super("cannot follow yourself");
    this.name = "SelfFollowError";
  }
}

export class FollowTargetNotFoundError extends Error {
  constructor() {
    super("follow target not found");
    this.name = "FollowTargetNotFoundError";
  }
}

/** 팔로워·팔로잉 목록과 유저 검색의 한 줄. */
export type PersonItem = { id: string; handle: string; nickname: string; avatarUrl: string | null; followedByMe: boolean; mine: boolean };
export type PeoplePage = { items: PersonItem[]; nextCursor: string | null };
export type FollowKind = "followers" | "following";

export const FOLLOW_PAGE_SIZE = 20;
const QUERY_MAX = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 팔로우하거나(`following = true`) 끊는다. 이미 팔로우한 것을 또 해도, 하지 않은 것을 끊어도 오류가 아니다.
 * 자기 자신은 SelfFollowError, 없는(탈퇴한) 상대는 FollowTargetNotFoundError. CHECK·FK·RLS가 같은 규칙으로 한 번 더 막는다.
 */
export async function setFollow(pool: Pool, user: Follower, targetId: string, following: boolean): Promise<{ following: boolean }> {
  if (targetId.toLowerCase() === user.profileId.toLowerCase()) throw new SelfFollowError();
  return runAsUser(pool, user, async (_tx, client) => {
    if (!following) {
      await client.query("delete from user_follows where follower_id = $1 and followee_id = $2", [user.profileId, targetId]);
      return { following: false };
    }
    try {
      await client.query("insert into user_follows (follower_id, followee_id) values ($1, $2) on conflict do nothing", [user.profileId, targetId]);
    } catch (error) {
      // 23503: 없는 상대(FK). 다른 오류는 그대로 올린다.
      if ((error as { code?: string }).code === "23503") throw new FollowTargetNotFoundError();
      throw error;
    }
    return { following: true };
  });
}

/* 아래 조회는 세션 컨텍스트 없이 읽는다: 프로필과 팔로우 관계는 누구나 읽을 수 있고(RLS), 내 표시는 내 프로필 id로 가려낸다. */

export async function getFollowCounts(pool: Pool, profileId: string): Promise<{ followers: number; following: number }> {
  const { rows } = await pool.query<{ followers: number; following: number }>(
    `select (select count(*)::int from user_follows where followee_id = $1) as followers,
            (select count(*)::int from user_follows where follower_id = $1) as following`,
    [profileId],
  );
  return rows[0];
}

export async function isFollowing(pool: Pool, viewerId: string, targetId: string): Promise<boolean> {
  const { rowCount } = await pool.query("select 1 from user_follows where follower_id = $1 and followee_id = $2", [viewerId, targetId]);
  return (rowCount ?? 0) > 0;
}

type PersonRow = { id: string; handle: string; nickname: string; avatar_url: string | null; followed: boolean; mine: boolean };

/** `$1`은 방문자의 프로필 id(없으면 NULL)다. */
const PERSON_COLUMNS = `p.id, p.handle, p.nickname, p.avatar_url,
  exists (select 1 from user_follows v where v.follower_id = $1::uuid and v.followee_id = p.id) as followed,
  coalesce(p.id = $1::uuid, false) as mine`;

const toPerson = (row: PersonRow): PersonItem => ({
  id: row.id,
  handle: row.handle,
  nickname: row.nickname,
  avatarUrl: row.avatar_url,
  followedByMe: row.followed,
  mine: row.mine,
});

const encodeCursor = (keys: string[]) => Buffer.from(JSON.stringify(keys)).toString("base64url");

/** 형식이 틀린 커서는 첫 페이지로 취급한다. 키는 쿼리에서 캐스트되므로 DB가 거절할 값을 여기서 거른다. */
function decodeCursor(value: string | null | undefined, valid: ((key: string) => boolean)[]): string[] | null {
  if (!value || value.length > 400) return null;
  try {
    const keys = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as unknown;
    if (!Array.isArray(keys) || keys.length !== valid.length) return null;
    return keys.every((key, i) => typeof key === "string" && valid[i](key)) ? (keys as string[]) : null;
  } catch {
    return null;
  }
}

function toPage<Row extends PersonRow>(rows: Row[], keys: (last: Row) => string[]): PeoplePage {
  const page = rows.slice(0, FOLLOW_PAGE_SIZE);
  const last = page[page.length - 1];
  return { items: page.map(toPerson), nextCursor: rows.length > FOLLOW_PAGE_SIZE && last ? encodeCursor(keys(last)) : null };
}

/** 목록의 주인 쪽 컬럼과, 보여 줄 상대 쪽 컬럼. SQL에 들어가는 것은 이 상수뿐이다. */
const SIDES: Record<FollowKind, { owner: string; other: string }> = {
  followers: { owner: "followee_id", other: "follower_id" },
  following: { owner: "follower_id", other: "followee_id" },
};

/** 팔로워 또는 팔로잉 목록(최근 팔로우 순). 시각이 같으면 상대 id 순이다(인덱스와 같은 방향). */
export async function listFollows(
  pool: Pool,
  viewerId: string | null,
  profileId: string,
  kind: FollowKind,
  cursor?: string | null,
): Promise<PeoplePage> {
  const { owner, other } = SIDES[kind];
  const params: unknown[] = [viewerId, profileId];
  let after = "";
  const keys = decodeCursor(cursor, [isRealTimestamp, (id) => UUID.test(id)]);
  if (keys) {
    params.push(...keys);
    after = `and (f.created_at < $3::timestamptz or (f.created_at = $3::timestamptz and f.${other} > $4::uuid))`;
  }
  const { rows } = await pool.query<PersonRow & { followed_at: string }>(
    `select ${PERSON_COLUMNS}, f.created_at::text as followed_at
     from user_follows f join profiles p on p.id = f.${other}
     where f.${owner} = $2 ${after}
     order by f.created_at desc, f.${other} asc
     limit ${FOLLOW_PAGE_SIZE + 1}`,
    params,
  );
  return toPage(rows, (last) => [last.followed_at, last.id]);
}

/** 닉네임·핸들 부분 일치(대소문자 무시), 핸들 순. 검색어가 없으면 아무도 나열하지 않는다. */
export async function searchPeople(pool: Pool, viewerId: string | null, query: string, cursor?: string | null): Promise<PeoplePage> {
  // NUL은 PostgreSQL 문자열에 들어갈 수 없다. 앞의 @는 핸들 표기라 뗀다.
  const term = query.replaceAll("\u0000", "").trim().replace(/^@+/, "").slice(0, QUERY_MAX);
  if (!term) return { items: [], nextCursor: null };

  const params: unknown[] = [viewerId, `%${term.replace(/[\\%_]/g, "\\$&")}%`];
  let after = "";
  const keys = decodeCursor(cursor, [(handle) => HANDLE_PATTERN.test(handle)]);
  if (keys) {
    params.push(keys[0]);
    after = "and p.handle > $3";
  }
  const { rows } = await pool.query<PersonRow>(
    `select ${PERSON_COLUMNS}
     from profiles p
     where (p.nickname ilike $2 or p.handle::text ilike $2) ${after}
     order by p.handle
     limit ${FOLLOW_PAGE_SIZE + 1}`,
    params,
  );
  return toPage(rows, (last) => [last.handle]);
}
