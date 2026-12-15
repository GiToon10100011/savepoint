import Link from "next/link";
import { EventGlyph } from "@/components/calendar/calendar-event";
import { chipClasses } from "@/components/ui/chip";
import { CALENDAR_EVENT_META, CALENDAR_EVENT_TYPES, type CalendarEventType } from "@/lib/calendar-events";
import { toggleEventType } from "@/lib/calendar-route";

type EventFilterProps = {
  /** 지금 걸려 있는 종류. 비어 있으면 전체다. */
  types: CalendarEventType[];
  /** 바뀐 종류 목록으로 같은 화면의 주소를 만든다(화면 상태가 모두 주소에 있어 공유·뒤로 가기에 안전하다). */
  hrefFor: (types: CalendarEventType[]) => string;
  /** 보여 줄 종류. 기본은 달력에 나오는 전체다. */
  options?: readonly CalendarEventType[];
};

/**
 * 이벤트 종류 필터. 칩 하나가 링크 하나라서 자바스크립트 없이도 동작하고, 누르면 그 종류를 켜고 끈다.
 * 선택은 색이 아니라 반전(검정 배경)과 `aria-current`로 나타내고, 글리프 + 이름이 항상 함께 있다.
 */
export function EventFilter({ types, hrefFor, options = CALENDAR_EVENT_TYPES }: EventFilterProps) {
  return (
    <nav aria-label="기록 종류 필터" className="flex flex-wrap items-center gap-2">
      <ul className="flex flex-wrap gap-2">
        {options.map((type) => {
          const selected = types.includes(type);
          return (
            <li key={type}>
              <Link href={hrefFor(toggleEventType(types, type))} scroll={false} aria-current={selected ? "true" : undefined} className={chipClasses({ selected })}>
                <EventGlyph type={type} inherit={selected} />
                {CALENDAR_EVENT_META[type].short}
              </Link>
            </li>
          );
        })}
      </ul>
      {types.length > 0 ? (
        <Link href={hrefFor([])} scroll={false} className="type-body-sm text-muted underline underline-offset-4 hover:text-ink">
          필터 해제
        </Link>
      ) : null}
    </nav>
  );
}
