import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { acquireAuthLock, cleanupTestUsers, newTestUser, signUp } from "./helpers/auth";
import { cleanupCatalogFixtures, createGameFixture, createProfileRecords, createReviewFixtures } from "./helpers/catalog";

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
const section = (page: Page, name: string) => main(page).getByRole("region", { name });
const stats = (page: Page) => main(page).getByRole("list", { name: "활동 통계" }).getByRole("listitem");
// 모바일은 하단, 데스크톱은 좌측 내비다. 화면에 보이는 쪽만 잡힌다.
const profileNavLink = (page: Page) => page.getByRole("navigation").getByRole("link", { name: "프로필", exact: true });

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

test("없는 사람의 주소는 찾을 수 없다 화면을 보여 준다", { annotation: { type: "no-auth-lock" } }, async ({ page }) => {
  for (const path of ["/u/no_such_user_zz", "/u/no_such_user_zz/reviews", "/u/no_such_user_zz.png", `/u/${encodeURIComponent("없는 사람".repeat(20))}`]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page.getByText("This page could not be found"), path).toBeVisible();
  }
});

test("프로필은 본인에게는 전부, 방문자에게는 공개 기록만 보여 준다", async ({ page, browser }) => {
  const user = newTestUser();
  const open = await createGameFixture();
  const hidden = await createGameFixture();
  const token = open.slug.slice(-13, -5);
  const records = {
    open: open.slug,
    hidden: hidden.slug,
    publicBody: `공개 리뷰 본문 ${token}`,
    privateBody: `비공개 리뷰 본문 ${token}`,
    note: `플레이 메모 ${token}`,
  };
  const author = { nickname: `작성자 ${token}`, body: `남의 리뷰 ${token}` };

  await signUp(page, user);
  await expect(page).not.toHaveURL(/\/auth\/sign-up/);
  // 프로필은 세션을 처음 읽는 화면에서 만들어진다. 기록을 넣기 전에 만들어졌는지 확인한다.
  await page.goto("/account");
  await expect(page.getByTestId("account-nickname")).toHaveText(user.nickname);
  const { handle } = await createProfileRecords(user.nickname, records);
  const { handles } = await createReviewFixtures(open.slug, [author]);

  await test.step("내비의 프로필 칸이 내 프로필로 간다", async () => {
    await page.goto("/");
    await expect(profileNavLink(page)).toHaveAttribute("href", `/u/${handle}`);
    await profileNavLink(page).click();
    await expect(page).toHaveURL(new RegExp(`/u/${handle}$`));
  });

  await test.step("본인은 통계·비공개 리뷰·플레이 메모·관리 링크를 본다", async () => {
    await expect(main(page).getByRole("heading", { level: 1 })).toHaveText(user.nickname);
    await expect(main(page).getByText(`@${handle}`)).toBeVisible();
    await expect(stats(page)).toHaveText(["평가 1", "리뷰 2", "엔딩 1", "100% 1"]);
    await expect(section(page, "최근 평가")).toContainText(open.title);
    await expect(section(page, "최근 리뷰")).toContainText(records.publicBody);
    await expect(section(page, "최근 리뷰").getByRole("listitem").filter({ hasText: records.privateBody })).toContainText("비공개");
    await expect(section(page, "최근 플레이 기록")).toContainText(records.note);
    await expect(section(page, "최근 플레이 기록").getByRole("table")).toContainText("플레이 기록 1건");
    await expect(main(page).getByRole("link", { name: "프로필 수정" })).toHaveAttribute("href", "/settings/profile");
    await expect(main(page).getByRole("link", { name: "라이브러리" })).toHaveAttribute("href", "/library");
    await expect(main(page).getByRole("link", { name: "내 계정" })).toHaveAttribute("href", "/account");
    await expectAccessible(page);
  });

  await test.step("전체 보기는 본인이 봐도 공개 리뷰만 보여 준다", async () => {
    await section(page, "최근 리뷰").getByRole("link", { name: "전체 보기" }).click();
    await expect(page).toHaveURL(new RegExp(`/u/${handle}/reviews$`));
    await expect(main(page).getByRole("list", { name: "리뷰 목록" }).getByRole("listitem")).toHaveCount(1);
    await expect(main(page)).toContainText(records.publicBody);
    await expect(main(page)).not.toContainText(records.privateBody);
    await expectAccessible(page);
  });

  await test.step("방문자에게는 비공개 리뷰·플레이 메모·관리 링크가 없다(대소문자를 가리지 않는다)", async () => {
    const context = await browser.newContext();
    try {
      const visitor = await context.newPage();
      await visitor.goto(`/u/${handle.toUpperCase()}`);
      await expect(main(visitor).getByRole("heading", { level: 1 })).toHaveText(user.nickname);
      await expect(stats(visitor)).toHaveText(["평가 1", "리뷰 1", "엔딩 1", "100% 1"]);
      await expect(section(visitor, "최근 리뷰")).toContainText(records.publicBody);
      await expect(visitor.getByText(records.privateBody)).toHaveCount(0);
      await expect(visitor.getByText(records.note)).toHaveCount(0);
      await expect(section(visitor, "최근 플레이 기록").getByRole("table")).not.toContainText("플레이 기록");
      await expect(main(visitor).getByRole("link", { name: "프로필 수정" })).toHaveCount(0);
      await expect(main(visitor).getByRole("link", { name: "내 계정" })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  await test.step("게임 화면 리뷰의 작성자 이름을 누르면 그 사람의 프로필이 열린다", async () => {
    await page.goto(`/games/${open.slug}`);
    await page.getByRole("list", { name: "리뷰 목록" }).getByRole("link", { name: author.nickname }).click();
    await expect(page).toHaveURL(new RegExp(`/u/${handles[0]}$`));
    await expect(main(page).getByRole("heading", { level: 1 })).toHaveText(author.nickname);
    await expect(main(page).getByRole("link", { name: "프로필 수정" })).toHaveCount(0);
  });
});

// 폼은 하이드레이션 전에 누르면 파일 처리(브라우저에서 줄이기)가 돌지 않는다. React가 붙은 뒤에 조작한다.
async function waitForReact(page: Page, selector: string) {
  await page.waitForFunction((target) => {
    const el = document.querySelector(target);
    return el !== null && Object.keys(el).some((key) => key.startsWith("__react"));
  }, selector);
}

const SAVE_FAILED = "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";
// Server Action 요청(POST)만 끊어 전송 실패를 만든다.
const cutPosts = (page: Page) => page.route("**/settings/profile", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));

const avatarImage = (page: Page) => main(page).locator("img");
const saved = (page: Page) => main(page).getByRole("status");

test("비로그인이면 프로필 수정 대신 로그인 화면이 열린다", { annotation: { type: "no-auth-lock" } }, async ({ page }) => {
  await page.goto("/settings/profile");
  await expect(page).toHaveURL(/\/auth\/sign-in\?redirectTo=%2Fsettings%2Fprofile$/);
});

test("프로필을 고치면 새 주소에 반영되고, 아바타를 올리고 지운다", async ({ page }) => {
  const user = newTestUser();
  const game = await createGameFixture();
  const token = game.slug.slice(-13, -5);
  const { handles } = await createReviewFixtures(game.slug, [{ nickname: `선점 ${token}`, body: `선점 리뷰 ${token}` }]);
  const handle = `p_${token}`;
  const nickname = `새 이름 ${token}`;

  await signUp(page, user);
  await expect(page).not.toHaveURL(/\/auth\/sign-up/);
  await page.goto("/account");
  const oldHandle = ((await page.getByTestId("account-handle").textContent()) ?? "").slice(1);

  await page.goto("/settings/profile");
  await waitForReact(page, 'main input[name="handle"]');
  const handleField = main(page).getByLabel("핸들");
  const nicknameField = main(page).getByLabel("닉네임");
  const bioField = main(page).getByLabel("자기소개");

  await test.step("이미 쓰는 핸들은 거절하고 입력을 남긴다", async () => {
    await handleField.fill(handles[0]);
    await nicknameField.fill(nickname);
    await bioField.fill("첫 줄\n둘째 줄");
    await main(page).getByRole("button", { name: "저장" }).click();
    await expect(main(page).getByText("이미 사용 중인 핸들이에요.")).toBeVisible();
    await expect(handleField).toHaveValue(handles[0]);
    await expect(nicknameField).toHaveValue(nickname);
    await expect(bioField).toHaveValue("첫 줄\n둘째 줄");
  });

  await test.step("저장 요청이 끊기면 안내하고 입력을 남긴다", async () => {
    await handleField.fill(handle);
    await cutPosts(page);
    await main(page).getByRole("button", { name: "저장" }).click();
    await expect(main(page).getByRole("alert")).toHaveText(SAVE_FAILED);
    await expect(handleField).toHaveValue(handle);
    await expect(nicknameField).toHaveValue(nickname);
    await expect(bioField).toHaveValue("첫 줄\n둘째 줄");
    await page.unroute("**/settings/profile");
  });

  await test.step("저장하면 새 주소와 내비에 반영되고 예전 주소는 사라진다", async () => {
    await handleField.fill(handle);
    await main(page).getByRole("button", { name: "저장" }).click();
    await expect(saved(page)).toContainText("저장했어요.");
    await expect(profileNavLink(page)).toHaveAttribute("href", `/u/${handle}`);
    await expectAccessible(page);

    await page.goto(`/u/${handle}`);
    await expect(main(page).getByRole("heading", { level: 1 })).toHaveText(nickname);
    await expect(main(page)).toContainText("둘째 줄");
    await page.goto(`/u/${oldHandle}`);
    await expect(page.getByText("This page could not be found")).toBeVisible();
  });

  await page.goto("/settings/profile");
  await waitForReact(page, 'main input[type="file"]');
  const file = main(page).getByLabel("프로필 사진");
  const upload = main(page).getByRole("button", { name: "사진 올리기" });

  await test.step("이미지가 아닌 파일은 안내만 하고 올리지 않는다", async () => {
    await file.setInputFiles({ name: "not-image.png", mimeType: "image/png", buffer: Buffer.from("그림이 아니다") });
    await upload.click();
    await expect(main(page).getByRole("alert")).toHaveText("이 사진은 읽을 수 없어요. JPEG·PNG·WebP를 골라 주세요.");
    await expect(avatarImage(page)).toHaveCount(0);
  });

  await test.step("큰 사진을 올리면 WebP로 저장되고, 지우면 첫 글자로 돌아간다", async () => {
    const big = await sharp({ create: { width: 2000, height: 3000, channels: 3, background: { r: 30, g: 120, b: 90 } } })
      .png()
      .toBuffer();
    await file.setInputFiles({ name: "big.png", mimeType: "image/png", buffer: big });
    await upload.click();
    await expect(avatarImage(page)).toHaveAttribute("src", /\/avatars\/avatars\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/);
    const src = (await avatarImage(page).getAttribute("src")) ?? "";
    const response = await page.request.get(src);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("image/webp");

    await cutPosts(page);
    await main(page).getByRole("button", { name: "아바타 지우기" }).click();
    await expect(main(page).getByRole("alert")).toHaveText(SAVE_FAILED);
    await expect(avatarImage(page)).toHaveCount(1);
    await page.unroute("**/settings/profile");

    await main(page).getByRole("button", { name: "아바타 지우기" }).click();
    await expect(avatarImage(page)).toHaveCount(0);
    await expect(main(page).getByText([...nickname][0], { exact: true })).toBeVisible();
    expect((await page.request.get(src)).status()).toBe(404);
  });
});
