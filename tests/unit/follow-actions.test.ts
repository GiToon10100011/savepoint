import { beforeEach, describe, expect, it, vi } from "vitest";

// 바깥 경계(세션·DB 풀·새로고침)만 대체하고 액션 자체의 판단을 시험한다.
const mocks = vi.hoisted(() => ({ getViewer: vi.fn(), setFollow: vi.fn(), refresh: vi.fn(), appPool: { name: "app-pool" } }));

vi.mock("next/cache", () => ({ refresh: mocks.refresh }));
vi.mock("@/server/viewer", () => ({ getViewer: mocks.getViewer }));
vi.mock("@/server/db/client", () => ({ appPool: () => mocks.appPool }));
// 데이터 계층은 대체하되 오류 클래스는 진짜를 쓴다(액션이 `instanceof`로 구분한다).
vi.mock("@/features/follows/follows", async (original) => ({
  ...(await original<typeof import("@/features/follows/follows")>()),
  setFollow: mocks.setFollow,
}));

import { toggleFollowAction } from "@/features/follows/actions";
import { FollowTargetNotFoundError, SelfFollowError } from "@/features/follows/follows";

const TARGET = "123e4567-e89b-42d3-a456-426614174000";
const VIEWER = { user: { id: "auth-user-1", name: "팔로워", email: "a@example.com" }, profile: { id: "223e4567-e89b-42d3-a456-426614174000" } };
const USER = { authUserId: "auth-user-1", profileId: "223e4567-e89b-42d3-a456-426614174000" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.getViewer.mockResolvedValue(VIEWER);
  mocks.setFollow.mockImplementation(async (_pool, _user, _id, following: boolean) => ({ following }));
});

describe("toggleFollowAction", () => {
  it("비로그인이면 unauthenticated이고 서비스를 부르지 않는다", async () => {
    mocks.getViewer.mockResolvedValue(null);
    await expect(toggleFollowAction({ targetId: TARGET, following: true })).resolves.toEqual({ ok: false, code: "unauthenticated" });
    expect(mocks.setFollow).not.toHaveBeenCalled();
  });

  it("uuid가 아니거나 following이 boolean이 아니면 invalid", async () => {
    for (const input of [null, {}, { targetId: "x", following: true }, { targetId: TARGET, following: "true" }]) {
      await expect(toggleFollowAction(input), JSON.stringify(input)).resolves.toEqual({ ok: false, code: "invalid" });
    }
    expect(mocks.setFollow).not.toHaveBeenCalled();
  });

  it("세션의 사용자로 저장하고, refresh는 요청할 때만 부른다", async () => {
    await expect(toggleFollowAction({ targetId: TARGET, following: true, followerId: "someone" })).resolves.toEqual({ ok: true, following: true });
    expect(mocks.setFollow).toHaveBeenCalledWith(mocks.appPool, USER, TARGET, true);
    expect(mocks.refresh).not.toHaveBeenCalled();
    await expect(toggleFollowAction({ targetId: TARGET, following: false, refresh: true })).resolves.toEqual({ ok: true, following: false });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("SelfFollowError는 self, FollowTargetNotFoundError는 not_found", async () => {
    mocks.setFollow.mockRejectedValueOnce(new SelfFollowError()).mockRejectedValueOnce(new FollowTargetNotFoundError());
    await expect(toggleFollowAction({ targetId: TARGET, following: true })).resolves.toEqual({ ok: false, code: "self" });
    await expect(toggleFollowAction({ targetId: TARGET, following: true })).resolves.toEqual({ ok: false, code: "not_found" });
  });

  it("그 밖의 오류와 getViewer 실패는 failed(액션이 거부되지 않는다)", async () => {
    mocks.setFollow.mockRejectedValueOnce(new Error("db down"));
    await expect(toggleFollowAction({ targetId: TARGET, following: true })).resolves.toEqual({ ok: false, code: "failed" });
    mocks.getViewer.mockRejectedValue(new Error("auth down"));
    await expect(toggleFollowAction({ targetId: TARGET, following: true })).resolves.toEqual({ ok: false, code: "failed" });
  });
});
