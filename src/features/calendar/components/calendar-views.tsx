import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import type { CalendarEventType } from "@/lib/calendar-events";
import { endingsHref, monthHref, yearHref } from "@/lib/calendar-route";

export type CalendarView = "month" | "year" | "endings";

type CalendarViewsProps = {
  current: CalendarView | null;
  /** 월간·연간 보기가 가리킬 해·달(지금 보는 화면의 해·달이다). */
  year: number;
  month: number;
  types: CalendarEventType[];
};

/** 달력의 보기 전환(월간·연간·엔딩 모아보기). 지금 보는 보기는 채운 버튼이고 `aria-current="page"`다. */
export function CalendarViews({ current, year, month, types }: CalendarViewsProps) {
  const views: { view: CalendarView; label: string; href: string }[] = [
    { view: "month", label: "월간", href: monthHref(year, month, types) },
    { view: "year", label: "연간", href: yearHref(year, types) },
    { view: "endings", label: "엔딩 모아보기", href: endingsHref({ types }) },
  ];
  return (
    <nav aria-label="달력 보기">
      <ul className="flex flex-wrap gap-2">
        {views.map(({ view, label, href }) => (
          <li key={view}>
            <Link href={href} aria-current={current === view ? "page" : undefined} className={buttonClasses({ variant: current === view ? "primary" : "secondary", size: "sm" })}>
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
