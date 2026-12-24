import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { acquireAuthLock, cleanupTestUsers, newTestUser, signUp } from "./helpers/auth";
import { cleanupCatalogFixtures, createGameFixture } from "./helpers/catalog";

// 실제 Neon Auth·DB(dev 브랜치)를 쓴다. 이 파일이 만든 계정·게임·달력 기록은 끝난 뒤 지운다(기록은 계정·게임과 함께 지워진다).
test.afterAll(async () => {
  await cleanupTestUsers();
  await cleanupCatalogFixtures();
});

/** 한국 기준 오늘(`2026-12-15`). 서버의 `seoulToday()`와 같은 기준이다. */
const seoulToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());

/** 클라이언트 컴포넌트가 React에 연결(hydration)된 뒤에야 클릭이 동작한다. */
async function waitForReact(page: Page, selector: string) {
  await page.waitForFunction((css) => {
    const el = document.querySelector(css);
    return el !== null && Object.keys(el).some((key) => key.startsWith("__reactProps"));
  }, selector);
}

const RECORD = 'section[aria-labelledby="my-record"]';
const dayUrl = (date: string, query = "") => `/calendar/${date.replaceAll("-", "/")}${query}`;
const monthUrl = (date: string, query = "") => `/calendar/${date.slice(0, 4)}/${date.slice(5, 7)}${query}`;
const records = (page: Page) => page.getByRole("list", { name: "이 날의 기록" }).getByRole("listitem");
const cell = (page: Page, date: string) => page.locator(`button[data-date="${date}"]`);

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations).toEqual([]);
}

/** 라이트·다크 두 모드에서 접근성 위반이 없는지 본다. 끝나면 라이트로 돌려 둔다. */
async function expectNoViolationsInBothSchemes(page: Page) {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    // 색 구성표를 바꾼 직후에는 링크·버튼의 색 전환(transition) 중간 값이 검사돼 가짜 대비 위반이 나온다.
    // 처음부터 그 색으로 다시 그린다(다른 E2E와 같은 방식). 검사하는 화면은 모두 주소로 다시 열 수 있고 서버에서 그려진다.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoViolations(page);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("방문자는 로그인 화면으로 보내진다(돌아올 주소를 담는다)", async ({ page }) => {
  for (const path of ["/calendar", "/calendar/2026/11", "/calendar/2026", "/calendar/endings"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/auth\/sign-in\?redirectTo=/);
  }
});

test.describe("로그인한 사용자", () => {
  // 가입이 들어 있어 인증 E2E와 같은 이유로(Neon Auth 429) 모바일·데스크톱 워커가 번갈아 돌게 줄 세운다.
  let release: (() => Promise<void>) | undefined;
  test.beforeEach(async () => {
    test.setTimeout(240_000);
    release = await acquireAuthLock();
  });
  test.afterEach(async () => {
    await release?.();
    release = undefined;
  });

  test("게임을 시작일로 추가하고 플레이 기록을 남기고 지운다(월간·연간·필터에 반영된다)", async ({ page }) => {
    const user = newTestUser();
    const game = await createGameFixture();
    const today = seoulToday();
    const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];

    await test.step("가입한 뒤 /calendar는 이번 달로 가고, 기록이 없으면 안내한다", async () => {
      await signUp(page, user);
      await expect(page).not.toHaveURL(/\/auth\/sign-up/);
      await page.goto("/calendar");
      await expect(page).toHaveURL(new RegExp(`/calendar/${year}/${String(month).padStart(2, "0")}$`));
      await expect(page.getByRole("grid", { name: `${year}년 ${month}월 달력` })).toBeVisible();
      await expect(page.getByText("이 달에는 기록이 없어요.")).toBeVisible();
      await expect(cell(page, today)).toHaveAttribute("aria-current", "date");
    });

    await test.step("라이브러리에 게임이 없으면 플레이 기록 폼 대신 안내가 나온다", async () => {
      await waitForReact(page, "[data-date]");
      await cell(page, today).click();
      await expect(page).toHaveURL(new RegExp(`${dayUrl(today)}$`));
      // Next는 이전 화면(월간의 `달력` 제목)을 숨긴 채 DOM에 남긴다. 접근 가능한 제목만 잡으려고 역할로 찾는다.
      await expect(page.getByRole("heading", { level: 1 })).toContainText(`${year}년 ${month}월`);
      await expect(page.getByText("이 날에는 기록이 없어요.")).toBeVisible();
      await expect(page.getByText("플레이 기록은 라이브러리에 있는 게임에만 남길 수 있어요.")).toBeVisible();
      await expect(page.getByRole("button", { name: "기록 남기기" })).toHaveCount(0);
    });

    await test.step("게임을 찾아 이 날 시작한 게임으로 추가하면 라이브러리에 담기고 시작 기록이 남는다", async () => {
      await page.getByLabel("추가할 게임 검색").fill(game.title);
      await page.getByRole("button", { name: "검색", exact: true }).click();
      await expect(page).toHaveURL(/[?&]q=/);
      const result = page.getByRole("list", { name: "검색 결과" }).getByRole("listitem").filter({ hasText: game.title });
      await expect(result).toHaveCount(1);
      await waitForReact(page, 'ul[aria-label="검색 결과"] button');
      await result.getByRole("button", { name: `${game.title}을(를) 이 날 시작한 게임으로 추가` }).click();
      await expect(result.getByText("라이브러리에 담고 이 날을 시작일로 남겼어요.")).toBeVisible();
      await expect(records(page)).toHaveCount(1);
      await expect(records(page).first()).toContainText(game.title);
      await expect(records(page).first()).toContainText("플레이 시작");
      // 시작 기록은 라이브러리가 만든 것이라 달력에서 지울 수 없다.
      await expect(page.getByRole("button", { name: /플레이 기록 지우기/ })).toHaveCount(0);
    });

    await test.step("같은 게임을 다시 추가해도 이미 있는 시작일은 그대로 둔다", async () => {
      const again = page.getByRole("list", { name: "검색 결과" }).getByRole("listitem").filter({ hasText: game.title });
      await again.getByRole("button", { name: `${game.title}을(를) 이 날 시작한 게임으로 추가` }).click();
      await expect(again.getByText("이미 시작일이 있어서 그대로 뒀어요.")).toBeVisible();
      await expect(records(page)).toHaveCount(1);
    });

    await test.step("이제 라이브러리의 게임을 골라 플레이 시간을 기록한다", async () => {
      await waitForReact(page, "main form select");
      await page.getByLabel("게임", { exact: true }).selectOption({ label: game.title });
      await page.getByLabel("시간", { exact: true }).fill("1");
      await page.getByLabel("분", { exact: true }).fill("30");
      await page.getByLabel(/^메모/).fill("E2E 플레이 메모");
      await page.getByRole("button", { name: "기록 남기기" }).click();
      await expect(page.getByText("플레이 기록을 남겼어요.")).toBeVisible();
      await expect(records(page)).toHaveCount(2);
      const session = records(page).filter({ hasText: "플레이 기록" });
      await expect(session).toHaveCount(1);
      await expect(session).toContainText("1시간 30분");
      await expect(session).toContainText("E2E 플레이 메모");
    });

    await test.step("잘못된 입력은 한국어로 알리고 저장하지 않는다", async () => {
      await page.getByLabel("게임", { exact: true }).selectOption({ label: game.title });
      await page.getByRole("button", { name: "기록 남기기" }).click();
      await expect(page.getByText("플레이 시간은 1분 이상이어야 해요.")).toBeVisible();
      await expect(records(page)).toHaveCount(2);
      // 오류 뒤에도 고른 게임이 남아야 시간만 고쳐 다시 보낼 수 있다.
      await expect(page.getByLabel("게임", { exact: true }).locator("option:checked")).toHaveText(game.title);
    });

    await test.step("월간 달력의 칸 이름·통계·필터에 반영된다(필터는 칸만 줄이고 통계는 그대로다)", async () => {
      await page.goto(monthUrl(today));
      await expect(page.getByText("이 달에는 기록이 없어요.")).toHaveCount(0);
      await expect(cell(page, today)).toHaveAccessibleName(/플레이 시작 1건, 플레이 기록 1건/);
      const stats = page.getByRole("region", { name: `${month}월의 기록` });
      await expect(stats.locator("div", { has: page.getByText("플레이 기록", { exact: true }) }).first()).toContainText("1시간 30분");

      await page.getByRole("navigation", { name: "기록 종류 필터" }).getByRole("link", { name: "기록", exact: true }).click();
      await expect(page).toHaveURL(/types=play_session/);
      await expect(cell(page, today)).toHaveAccessibleName(/플레이 기록 1건/);
      await expect(cell(page, today)).not.toHaveAccessibleName(/플레이 시작/);
      await expect(stats.locator("div", { has: page.getByText("플레이 시작", { exact: true }) }).first()).toContainText("1"); // 통계는 필터와 상관없다
    });

    await test.step("연간 보기에서 이번 달에 건수가 나오고 월로 이동한다", async () => {
      await page.getByRole("navigation", { name: "달력 보기" }).getByRole("link", { name: "연간", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/calendar/${year}\\?types=play_session`));
      const card = page.getByRole("list", { name: `${year}년 월별 기록` }).getByRole("link", { name: new RegExp(`^${month}월`) });
      await expect(card).toHaveAttribute("aria-current", "date");
      await expect(card).toContainText("1건");
      await card.click();
      await expect(page).toHaveURL(new RegExp(`/calendar/${year}/${String(month).padStart(2, "0")}\\?types=play_session`));
    });

    await test.step("플레이 기록을 지운다(확인 창에서 취소하면 남고, 확인하면 사라진다)", async () => {
      await page.goto(dayUrl(today));
      await waitForReact(page, 'ul[aria-label="이 날의 기록"] button');
      const remove = page.getByRole("button", { name: `${game.title} 플레이 기록 지우기` });
      page.once("dialog", (dialog) => dialog.dismiss());
      await remove.click();
      await expect(records(page)).toHaveCount(2);
      page.once("dialog", (dialog) => dialog.accept());
      await remove.click();
      await expect(records(page)).toHaveCount(1);
      await expect(records(page).first()).toContainText("플레이 시작");
    });

    await test.step("접근성 위반이 없다(월간·일간, 라이트·다크)", async () => {
      await page.goto(monthUrl(today));
      await expect(page.getByRole("grid")).toBeVisible();
      await expectNoViolationsInBothSchemes(page);
      await page.goto(dayUrl(today));
      await expect(records(page)).toHaveCount(1);
      await expectNoViolationsInBothSchemes(page);
    });
  });

  test("엔딩 모아보기: 라이브러리에서 남긴 엔딩이 기간·종류로 걸러져 나오고 그날로 이동한다", async ({ page }) => {
    const user = newTestUser();
    const game = await createGameFixture();
    const startedOn = "2026-05-10";
    const clearedOn = "2026-05-20";

    await test.step("가입한 뒤 엔딩 기록이 없으면 안내하고, 시작일이 종료일보다 늦으면 알린다", async () => {
      await signUp(page, user);
      await expect(page).not.toHaveURL(/\/auth\/sign-up/);
      await page.goto("/calendar/endings?from=2026-05-01&to=2026-05-31");
      await expect(page.getByText("이 기간에는 엔딩을 본 기록이 없어요.")).toBeVisible();
      await page.goto("/calendar/endings?from=2026-06-01&to=2026-05-01");
      await expect(page.getByText("시작일이 종료일보다 늦어요.")).toBeVisible();
    });

    await test.step("라이브러리에서 시작일·엔딩 달성일을 저장한다", async () => {
      await page.goto(`/games/${game.slug}`);
      await waitForReact(page, `${RECORD} button`);
      await page.getByRole("button", { name: "라이브러리에 추가" }).click();
      const panel = page.locator(`${RECORD} details`).filter({ has: page.locator("#platformId") });
      await expect(panel.locator("form")).toBeVisible();
      await panel.getByLabel("엔딩 완료", { exact: true }).check();
      await panel.getByLabel("플레이 시작일", { exact: true }).fill(startedOn);
      await panel.getByLabel("엔딩 달성일", { exact: true }).fill(clearedOn);
      await panel.getByRole("button", { name: "저장", exact: true }).click();
      await expect(page.getByRole("status")).toContainText("저장했어요.");
    });

    await test.step("기간 안에서는 엔딩이 나오고, 기간 밖이거나 다른 종류로 거르면 나오지 않는다", async () => {
      await page.goto("/calendar/endings?from=2026-05-01&to=2026-05-31");
      const items = page.getByRole("list", { name: /의 엔딩$/ }).getByRole("listitem");
      await expect(items).toHaveCount(1);
      await expect(items.first()).toContainText(game.title);
      await expect(items.first()).toContainText("엔딩 달성");
      await expect(items.first()).toContainText("2026년 5월 20일 수요일");

      await page.goto("/calendar/endings?from=2026-06-01&to=2026-06-30");
      await expect(page.getByText("이 기간에는 엔딩을 본 기록이 없어요.")).toBeVisible();

      await page.goto("/calendar/endings?from=2026-05-01&to=2026-05-31&types=completed_100");
      await expect(page.getByText("이 기간에는 엔딩을 본 기록이 없어요.")).toBeVisible();
    });

    await test.step("기간을 바꿔 조회하고 그날 보기로 일간 화면에 간다", async () => {
      await page.goto("/calendar/endings?from=2026-06-01&to=2026-06-30");
      await page.getByLabel("시작일").fill("2026-05-01");
      await page.getByLabel("종료일").fill("2026-05-31");
      await page.getByRole("button", { name: "조회" }).click();
      await expect(page).toHaveURL(/from=2026-05-01&to=2026-05-31/);
      // 종류 필터는 달력 → 엔딩 모아보기 → 그날 보기로 옮겨 가도 남는다.
      await page.goto("/calendar/2026/05?types=ending_reached");
      await expect(page.getByRole("navigation", { name: "달력 보기" }).getByRole("link", { name: "엔딩 모아보기" })).toHaveAttribute("href", "/calendar/endings?types=ending_reached");
      await page.goto("/calendar/endings?from=2026-05-01&to=2026-05-31&types=ending_reached");
      await expect(page.getByRole("link", { name: /^그날 보기/ })).toHaveAttribute("href", "/calendar/2026/05/20?types=ending_reached");
      await page.goto("/calendar/endings?from=2026-05-01&to=2026-05-31");
      await page.getByRole("link", { name: /^그날 보기/ }).click();
      await expect(page).toHaveURL(/\/calendar\/2026\/05\/20$/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("2026년 5월 20일 수요일");
      await expect(records(page).filter({ hasText: "엔딩 달성" })).toHaveCount(1);
      // 엔딩 기록은 라이브러리가 만든 것이라 지울 수 없다.
      await expect(page.getByRole("button", { name: /플레이 기록 지우기/ })).toHaveCount(0);
    });

    await test.step("접근성 위반이 없다(엔딩 모아보기, 라이트·다크)", async () => {
      await page.goto("/calendar/endings?from=2026-05-01&to=2026-05-31");
      await expect(page.getByRole("list", { name: /의 엔딩$/ })).toBeVisible();
      await expectNoViolationsInBothSchemes(page);
    });
  });

  test("키보드로 다른 달로 넘어가도 포커스가 같은 칸·같은 버튼에 남는다", async ({ page }) => {
    const user = newTestUser();
    await signUp(page, user);
    await expect(page).not.toHaveURL(/\/auth\/sign-up/);
    // 개발 서버에서는 처음 가는 달이 컴파일되느라 느릴 수 있다.
    const slow = { timeout: 15_000 };
    const today = seoulToday();
    const grid = (year: number, month: number) => page.getByRole("grid", { name: `${year}년 ${month}월 달력` });

    await test.step("같은 달 안에서는 주소가 그대로고 포커스만 옮겨진다", async () => {
      await page.goto("/calendar/2026/05");
      await waitForReact(page, "[data-date]");
      await cell(page, "2026-05-10").focus();
      await page.keyboard.press("ArrowRight");
      await expect(cell(page, "2026-05-11")).toBeFocused();
      await expect(page).toHaveURL(/\/calendar\/2026\/05$/);
    });

    await test.step("달의 마지막 날에서 →를 누르면 처음 가는 다음 달의 1일에 포커스가 있다", async () => {
      await cell(page, "2026-05-31").focus();
      await page.keyboard.press("ArrowRight");
      await expect(page).toHaveURL(/\/calendar\/2026\/06$/, slow);
      await expect(grid(2026, 6)).toBeVisible(slow);
      await expect(cell(page, "2026-06-01")).toBeFocused(slow);
    });

    await test.step("이미 지나온 달로 ←로 돌아와도 그 달의 마지막 날에 포커스가 있다", async () => {
      await page.keyboard.press("ArrowLeft");
      await expect(page).toHaveURL(/\/calendar\/2026\/05$/, slow);
      await expect(grid(2026, 5)).toBeVisible(slow);
      await expect(cell(page, "2026-05-31")).toBeFocused(slow);
    });

    await test.step("PageDown은 같은 일을 다음 달로 옮기되 그 달에 없는 일이면 마지막 날로 맞춘다", async () => {
      await page.goto("/calendar/2026/01");
      await waitForReact(page, "[data-date]");
      await cell(page, "2026-01-31").focus();
      await page.keyboard.press("PageDown");
      await expect(page).toHaveURL(/\/calendar\/2026\/02$/, slow);
      await expect(cell(page, "2026-02-28")).toBeFocused(slow);
    });

    await test.step("다음 달 버튼으로 옮기면 새 달에서도 그 버튼에 포커스가 있다", async () => {
      await page.getByRole("button", { name: "다음 달" }).click();
      await expect(page).toHaveURL(/\/calendar\/2026\/03$/, slow);
      await expect(grid(2026, 3)).toBeVisible(slow);
      await expect(page.getByRole("button", { name: "다음 달" })).toBeFocused(slow);
    });

    await test.step("이번 달 버튼은 이번 달에서는 그려지지 않으므로 오늘 칸으로 포커스가 돌아온다", async () => {
      await page.getByRole("button", { name: "이번 달" }).click();
      await expect(page).toHaveURL(new RegExp(`${monthUrl(today)}$`), slow);
      await expect(page.getByRole("button", { name: "이번 달" })).toHaveCount(0);
      await expect(cell(page, today)).toBeFocused(slow);
    });
  });

  test("지원하는 연도의 끝에서는 그 너머의 달로 가지 않는다", async ({ page }) => {
    const user = newTestUser();
    await signUp(page, user);
    await expect(page).not.toHaveURL(/\/auth\/sign-up/);
    await page.goto("/calendar/1970/01");
    await waitForReact(page, "[data-date]");
    await expect(page.getByRole("button", { name: "이전 달" })).toBeDisabled();
    await cell(page, "1970-01-01").focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowRight"); // 앞의 키가 무시됐다면 1월 2일이다
    await expect(cell(page, "1970-01-02")).toBeFocused();
    await expect(page).toHaveURL(/\/calendar\/1970\/01$/);
    await page.goto("/calendar/2100/12");
    await expect(page.getByRole("button", { name: "다음 달" })).toBeDisabled();
  });

  test("달력 주소가 잘못되면 찾을 수 없다 화면을 보여 준다", async ({ page }) => {
    const user = newTestUser();
    await signUp(page, user);
    await expect(page).not.toHaveURL(/\/auth\/sign-up/);
    for (const path of ["/calendar/1969", "/calendar/2101/01", "/calendar/2026/13", "/calendar/2026/02/30", "/calendar/abc"]) {
      await page.goto(path);
      await expect(page.getByText("This page could not be found"), path).toBeVisible();
    }
  });
});
