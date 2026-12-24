"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { appPool } from "@/server/db/client";
import { getViewer } from "@/server/viewer";
import { FollowTargetNotFoundError, SelfFollowError, setFollow, type Follower } from "./follows";

export type FollowResult =
  | { ok: true; following: boolean }
  | { ok: false; code: "invalid" | "unauthenticated" | "self" | "not_found" | "failed" };

// 클라이언트가 보낸 값은 믿지 않는다. `refresh`는 수가 함께 바뀌는 화면(프로필)에서만 켠다.
const followInput = z.object({ targetId: z.uuid(), following: z.boolean(), refresh: z.boolean().optional() });

/** 원인은 서버 로그에만 남기고(입력값은 남기지 않는다) 사용자에게는 일반 문구를 보여 준다. */
function log(error: unknown) {
  console.error("[follows] 처리 실패:", error instanceof Error ? error.message : "알 수 없는 오류");
}

/** 팔로우하거나 끊는다. 세션 확인이 실패해도 액션이 거부되지 않고 결과로 알린다. */
export async function toggleFollowAction(input: unknown): Promise<FollowResult> {
  let user: Follower;
  try {
    const viewer = await getViewer();
    if (!viewer) return { ok: false, code: "unauthenticated" };
    user = { authUserId: viewer.user.id, profileId: viewer.profile.id };
  } catch (error) {
    log(error);
    return { ok: false, code: "failed" };
  }
  const parsed = followInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid" };

  try {
    const state = await setFollow(appPool(), user, parsed.data.targetId, parsed.data.following);
    if (parsed.data.refresh) refresh();
    return { ok: true, ...state };
  } catch (error) {
    if (error instanceof SelfFollowError) return { ok: false, code: "self" };
    if (error instanceof FollowTargetNotFoundError) return { ok: false, code: "not_found" };
    log(error);
    return { ok: false, code: "failed" };
  }
}
