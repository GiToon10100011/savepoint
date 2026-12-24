import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { parseDateKey } from "@/lib/calendar";
import { monthHref, parseEventTypes, seoulToday } from "@/lib/calendar-route";
import { requireViewer } from "@/server/viewer";

export const metadata: Metadata = { title: "달력" };

export default function CalendarPage({ searchParams }: PageProps<"/calendar">) {
  // 오늘의 날짜는 요청 시점 값이라 Suspense 경계 안에서 읽는다(Cache Components).
  return (
    <Suspense fallback={null}>
      <ToCurrentMonth searchParams={searchParams} />
    </Suspense>
  );
}

/** 달력의 첫 화면은 한국 기준 오늘이 속한 달이다. 종류 필터(`?types=`)는 그대로 가져간다. */
async function ToCurrentMonth({ searchParams }: Pick<PageProps<"/calendar">, "searchParams">): Promise<never> {
  // 세션을 먼저 읽는다: 로그인하지 않았으면 로그인 뒤 이 주소로 돌아오고, 요청 시점이 정해져 현재 시각도 읽을 수 있다.
  const types = parseEventTypes((await searchParams).types);
  await requireViewer(types.length > 0 ? `/calendar?types=${types.join(",")}` : "/calendar");
  const { year, month } = parseDateKey(seoulToday());
  redirect(monthHref(year, month, types));
}
