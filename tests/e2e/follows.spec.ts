import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { acquireAuthLock, cleanupTestUsers, newTestUser, signUp } from "./helpers/auth";
import { cleanupCatalogFixtures, createFollow, createGameFixture, createReviewFixtures, deleteProfileByHandle } from "./helpers/catalog";

// 실제 Neon Auth·DB(dev 브랜치)를 쓴다. 이 파일이 만든 계정·게임·기록은 끝난 뒤 지운다.
test.afterAll(async () => {
  await cleanupTestUsers();
  await cleanupCatalogFixtures();
});

// 가입이 들어 있어 인증 E2E와 같은 이유로(Neon Auth 429) 모바일·데스크톱 워커가 번갈아 돌게 줄 세운다.
let release: (() => Promise<void>) | undefined;
test.beforeEach(async ({}, testInfo) => {
  test.setTimeout(240_000);
  if (testInfo.annotations.some((annotation) => annotation.type === "no-auth-lock")) return;
  release = await acquireAuthLock();
});
test.afterEach(async () => {
  await release?.();
  release = undefined;
});

const main = (page: Page) => page.locator("main:visible");
const people = (page: Page, name: string) => main(page).getByRole("list", { name }).getByRole("listitem");

async function expectAccessible(page: Page) {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    // 색 전환(transition) 중간 값이 검사되지 않게 처음부터 그 색으로 다시 그린다.
    await page.reload();
    await expect(main(page).getByRole("heading", { level: 1 })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

/** 상대 프로필 하나. 프로필은 리뷰 시험용 도우미가 만든다. */
async function createTarget() {
  const game = await createGameFixture();
  const token = game.slug.slice(-13, -5);
  const nickname = `상대 ${token}`;
  const { handles } = await createReviewFixtures(game.slug, [{ nickname, body: `상대 리뷰 ${token}` }]);
  return { game, token, nickname, handle: handles[0] };
}

test("없는 핸들의 목록은 404", { annotation: { type: "no-auth-lock" } }, async ({ page }) => {
  for (const path of ["/u/no_such_user_zz/followers", "/u/no_such_user_zz/following"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
  }
});

test("비로그인도 수와 목록을 보고, 팔로우는 로그인으로 간다", { annotation: { type: "no-auth-lock" } }, async ({ page }) => {
  const target = await createTarget();
  await page.goto(`/u/${target.handle}`);
  await expect(main(page).getByRole("link", { name: "팔로워 0" })).toHaveAttribute("href", `/u/${target.handle}/followers`);
  await expect(main(page).getByRole("link", { name: "팔로잉 0" })).toHaveAttribute("href", `/u/${target.handle}/following`);
  await expect(main(page).getByRole("link", { name: `${target.nickname} 팔로우` })).toHaveAttribute("href", `/auth/sign-in?redirectTo=%2Fu%2F${target.handle}`);
  await expectAccessible(page);

  await main(page).getByRole("link", { name: "팔로워 0" }).click();
  await expect(main(page).getByRole("heading", { level: 1 })).toHaveText(`${target.nickname}의 팔로워`);
  await expect(main(page)).toContainText("아직 팔로워가 없어요.");
  await page.goto(`/u/${target.handle}/following`);
  await expect(main(page)).toContainText("아직 팔로우한 사람이 없어요.");
  // 커서가 붙은 주소에서 뒤가 비면 리뷰 목록과 같은 문구다(깨진 커서도 오류가 아니다).
  await page.goto(`/u/${target.handle}/following?cursor=not-a-cursor`);
  await expect(main(page)).toContainText("더 볼 사람이 없어요.");
});

test("팔로우 → 수·목록 → 언팔로우", async ({ page }) => {
  const user = newTestUser();
  const target = await createTarget();

  await signUp(page, user);
  await expect(page).not.toHaveURL(/\/auth\/sign-up/);
  await page.goto("/account");
  const handle = ((await page.getByTestId("account-handle").textContent()) ?? "").slice(1);

  await test.step("프로필에서 팔로우하면 수가 바뀌고 초점이 버튼에 남는다", async () => {
    await page.goto(`/u/${target.handle}`);
    await main(page).getByRole("button", { name: `${target.nickname} 팔로우` }).click();
    const button = main(page).getByRole("button", { name: `${target.nickname} 팔로잉` });
    await expect(main(page).getByRole("link", { name: "팔로워 1" })).toBeVisible();
    await expect(button).toBeFocused();
    await expectAccessible(page);
  });

  await test.step("상대의 팔로워에 내가, 내 팔로잉에 상대가 있다", async () => {
    await page.goto(`/u/${target.handle}/followers`);
    await expect(people(page, "팔로워 목록")).toHaveCount(1);
    await expect(people(page, "팔로워 목록").getByRole("link", { name: user.nickname })).toHaveAttribute("href", `/u/${handle}`);
    await expect(people(page, "팔로워 목록").getByRole("button")).toHaveCount(0);

    await page.goto(`/u/${handle}`);
    await expect(main(page).getByRole("link", { name: "팔로잉 1" })).toBeVisible();
    await expect(main(page).getByRole("button", { name: /팔로우|팔로잉/ })).toHaveCount(0);
    await page.goto(`/u/${handle}/following`);
    await expect(people(page, "팔로잉 목록")).toContainText(`@${target.handle}`);
    await expectAccessible(page);
  });

  await test.step("게임 리뷰를 팔로잉으로 거르고, 정렬을 바꿔도 필터가 남는다", async () => {
    await createReviewFixtures(target.game.slug, [{ nickname: `남 ${target.token}`, body: `남의 리뷰 ${target.token}` }]);
    await page.goto(`/games/${target.game.slug}`);
    const filter = main(page).getByRole("navigation", { name: "리뷰 필터" });
    const reviews = main(page).getByRole("list", { name: "리뷰 목록" }).getByRole("listitem");
    await expect(reviews).toHaveCount(2);

    await filter.getByRole("link", { name: "팔로잉" }).click();
    await expect(page).toHaveURL(/reviewFilter=following/);
    await expect(reviews).toHaveCount(1);
    await expect(reviews).toContainText(target.nickname);
    await main(page).getByRole("navigation", { name: "리뷰 정렬" }).getByRole("link", { name: "최신순" }).click();
    await expect(page).toHaveURL(/reviewFilter=following&reviewSort=recent/);
    await expect(reviews).toHaveCount(1);
    await expect(filter.getByRole("link", { name: "전체" })).toHaveAttribute("href", `/games/${target.game.slug}?reviewSort=recent#reviews`);
    await page.goto(`/u/${handle}/following`);
  });

  await test.step("내 팔로잉에서 끊어도 행은 남고, 새로 고치면 빈 목록이다", async () => {
    await people(page, "팔로잉 목록").getByRole("button", { name: `${target.nickname} 팔로잉` }).click();
    await expect(people(page, "팔로잉 목록").getByRole("button", { name: `${target.nickname} 팔로우` })).toBeVisible();
    await expect(people(page, "팔로잉 목록")).toHaveCount(1);
    // 서버에 저장된 뒤에 새로 고친다.
    await expect(people(page, "팔로잉 목록").getByRole("button")).toHaveAttribute("aria-busy", "false");
    await page.reload();
    await expect(main(page)).toContainText("아직 팔로우한 사람이 없어요.");
  });

  await test.step("좁은 화면에서 팔로우가 실패해도 목록과 프로필의 배치가 유지된다", async () => {
    await page.setViewportSize({ width: 360, height: 780 });
    const listed = await createTarget();
    await page.goto(`/search?tab=users&q=${listed.handle}`);
    const row = people(page, "유저 목록");
    const follow = row.getByRole("button", { name: `${listed.nickname} 팔로우` });
    await expect(follow).toBeEnabled();
    await deleteProfileByHandle(listed.handle);
    await follow.click();
    await expect(row.getByRole("alert")).toContainText("없는 사용자예요");
    const name = await row.getByRole("link", { name: listed.nickname, exact: true }).locator("..").boundingBox();
    expect(name!.width).toBeGreaterThanOrEqual(100);
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(160);

    const viewed = await createTarget();
    await page.goto(`/u/${viewed.handle}`);
    const button = main(page).getByRole("button", { name: `${viewed.nickname} 팔로우` });
    const before = (await button.boundingBox())!;
    await deleteProfileByHandle(viewed.handle);
    await button.click();
    await expect(main(page).getByRole("alert")).toContainText("없는 사용자예요");
    expect((await button.boundingBox())!.x).toBeCloseTo(before.x, 0);
  });
});

test("비로그인이 뒤 페이지에서 팔로우를 누르면 로그인 뒤 그 페이지로 돌아온다", { annotation: { type: "no-auth-lock" } }, async ({ page }) => {
  const target = await createTarget();
  const follower = await createTarget();
  await createFollow(follower.handle, target.handle);
  const signIn = (path: string) => `/auth/sign-in?redirectTo=${encodeURIComponent(path)}`;
  const link = main(page).getByRole("link", { name: `${follower.nickname} 팔로우` });

  await page.goto(`/u/${target.handle}/followers?cursor=abc`);
  await expect(link).toHaveAttribute("href", signIn(`/u/${target.handle}/followers?cursor=abc`));
  await page.goto(`/search?tab=users&q=${follower.handle}&cursor=abc`);
  await expect(link).toHaveAttribute("href", signIn(`/search?tab=users&q=${follower.handle}&cursor=abc`));
});

test("검색의 유저 탭에서 사람을 찾는다", { annotation: { type: "no-auth-lock" } }, async ({ page }) => {
  const target = await createTarget();
  await page.goto("/search?tab=users");
  await expect(main(page)).toContainText("닉네임이나 핸들로 찾아보세요.");
  await expect(main(page).getByRole("list", { name: "유저 목록" })).toHaveCount(0);

  const box = main(page).getByRole("searchbox", { name: "유저 검색" });
  await box.fill(target.nickname);
  await main(page).getByRole("button", { name: "검색" }).click();
  await expect(page).toHaveURL(/\/search\?tab=users&q=/);
  await expect(people(page, "유저 목록")).toHaveCount(1);
  await expect(people(page, "유저 목록").getByRole("link", { name: target.nickname, exact: true })).toHaveAttribute("href", `/u/${target.handle}`);
  await expect(main(page)).not.toContainText("IGDB");

  const tabs = main(page).getByRole("navigation", { name: "검색 대상" });
  await expect(tabs.getByRole("link", { name: "유저" })).toHaveAttribute("aria-current", "page");
  await expect(tabs.getByRole("link", { name: "게임" })).toHaveAttribute("href", `/search?${new URLSearchParams({ q: target.nickname })}`);
  await expectAccessible(page);

  await page.goto(`/search?tab=users&q=nobody_${target.token}`);
  await expect(main(page)).toContainText("검색 결과가 없어요.");
});

test("비로그인의 팔로잉 필터는 로그인으로 안내한다", { annotation: { type: "no-auth-lock" } }, async ({ page }) => {
  const target = await createTarget();
  await page.goto(`/games/${target.game.slug}?reviewFilter=following`);
  await expect(main(page)).toContainText("로그인하면 팔로우한 사람의 리뷰를 볼 수 있어요.");
  await expect(main(page).getByRole("list", { name: "리뷰 목록" })).toHaveCount(0);
  await expect(main(page).getByRole("link", { name: "로그인하기" })).toHaveAttribute(
    "href",
    `/auth/sign-in?redirectTo=${encodeURIComponent(`/games/${target.game.slug}?reviewFilter=following`)}`,
  );
});

test("공개 리뷰가 없는 게임의 팔로잉 필터도 로그인으로 안내하고 정렬을 지킨다", { annotation: { type: "no-auth-lock" } }, async ({ page }) => {
  const game = await createGameFixture();
  await page.goto(`/games/${game.slug}?reviewFilter=following&reviewSort=recent`);
  await expect(main(page)).toContainText("로그인하면 팔로우한 사람의 리뷰를 볼 수 있어요.");
  await expect(main(page).getByRole("link", { name: "로그인하기" })).toHaveAttribute(
    "href",
    `/auth/sign-in?redirectTo=${encodeURIComponent(`/games/${game.slug}?reviewFilter=following&reviewSort=recent`)}`,
  );
});
