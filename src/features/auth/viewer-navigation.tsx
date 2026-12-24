import { unstable_rethrow } from "next/navigation";
import { DesktopNavigation } from "@/components/navigation/desktop-navigation";
import { MobileNavigation } from "@/components/navigation/mobile-navigation";
import { buildNavItems } from "@/components/navigation/nav-items";
import { getSessionUser, getViewer } from "@/server/viewer";

/**
 * 로그인 여부에 따라 프로필 칸이 달라지는 내비(로그인: 내 프로필, 비로그인: 로그인).
 * 세션과 핸들을 읽는 요청 시점 컴포넌트라 반드시 <Suspense> 안에서 쓴다. 한 요청 안에서는 `getViewer`가 캐시된다.
 */
export async function ViewerNavigation({ kind }: { kind: "desktop" | "mobile" }) {
  const items = buildNavItems(await profileSlot());
  return kind === "desktop" ? <DesktopNavigation items={items} /> : <MobileNavigation items={items} />;
}

async function profileSlot() {
  if (!(await getSessionUser())) return { href: "/auth/sign-in", label: "로그인" };
  try {
    const viewer = await getViewer();
    if (viewer) return { href: `/u/${viewer.profile.handle}`, label: "프로필" };
  } catch (error) {
    unstable_rethrow(error);
    // 내비는 모든 화면에 있다. 프로필을 읽지 못해도 화면을 깨뜨리지 않고 계정 화면으로 보낸다.
    console.error("내비에서 프로필을 읽지 못했다", error instanceof Error ? error.message : error);
  }
  return { href: "/account", label: "프로필" };
}
