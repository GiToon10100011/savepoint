import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type ChipProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  selected?: boolean;
};

/** 칩의 모양. 버튼이 아닌 요소(필터를 주소로 바꾸는 링크 등)에도 같은 모양을 쓰려고 따로 내보낸다. */
export function chipClasses({ selected = false, className }: { selected?: boolean; className?: string } = {}): string {
  return cn(
    "relative inline-flex h-8 items-center gap-1.5 border px-3 text-sm font-normal whitespace-nowrap cursor-pointer",
    "transition-colors duration-150 before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-['']",
    selected ? "border-ink bg-ink text-on-inverse" : "border-line-input bg-transparent text-muted hover:border-ink hover:text-ink",
    className,
  );
}

/**
 * 필터 칩. 선택은 검정 배경 + 밝은 글자(색이 아니라 반전)이고 `aria-pressed`로도 전달한다.
 * 눈에 보이는 높이는 32px이며 터치 영역은 보이지 않는 영역으로 44px까지 넓힌다.
 */
export function Chip({ selected = false, className, type = "button", ...props }: ChipProps) {
  return <button type={type} aria-pressed={selected} className={chipClasses({ selected, className })} {...props} />;
}
