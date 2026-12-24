import type { Pool } from "pg";
import { runAsUser } from "@/server/db/with-user";
import type { ProfileInput } from "./profile-form";

export class HandleTakenError extends Error {
  constructor() {
    super("handle taken");
    this.name = "HandleTakenError";
  }
}

/** 세션의 사용자. 대상 행은 항상 이 값이며 입력에서 받지 않는다. */
export type ProfileOwner = { authUserId: string; profileId: string };

export async function updateProfile(pool: Pool, user: ProfileOwner, input: ProfileInput): Promise<void> {
  try {
    await runAsUser(pool, user, (_tx, client) =>
      client.query("update profiles set handle = $1, nickname = $2, bio = $3 where id = $4", [input.handle.toLowerCase(), input.nickname, input.bio, user.profileId]),
    );
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    if (code === "23505" && constraint === "profiles_handle_unique") throw new HandleTakenError();
    throw error;
  }
}

/**
 * 아바타 URL을 바꾸고 **이전 URL**을 돌려준다(그 객체를 지우려고). 행을 잠그고 읽으므로 저장이 겹쳐도
 * 각 URL은 한 번씩만 돌아온다.
 */
export function replaceAvatarUrl(pool: Pool, user: ProfileOwner, url: string | null): Promise<string | null> {
  return runAsUser(pool, user, async (_tx, client) => {
    const { rows } = await client.query<{ previous: string | null }>(
      `update profiles p set avatar_url = $1
         from (select id, avatar_url from profiles where id = $2 for update) old
        where p.id = old.id
        returning old.avatar_url as previous`,
      [url, user.profileId],
    );
    if (rows.length === 0) throw new Error("profile not found");
    return rows[0].previous;
  });
}

/** 저장 결과를 알 수 없을 때 행이 실제로 가리키는 URL을 확인한다. 진행 중인 저장이 있으면 끝날 때까지 기다린다. */
export function currentAvatarUrl(pool: Pool, user: ProfileOwner): Promise<string | null> {
  return runAsUser(pool, user, async (_tx, client) => {
    const { rows } = await client.query<{ url: string | null }>("select avatar_url as url from profiles where id = $1 for update", [user.profileId]);
    return rows[0]?.url ?? null;
  });
}
