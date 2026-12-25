"use client";

import Link from "next/link";
import { useOptimistic, useRef, useState, useTransition } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { toggleFollowAction, type FollowResult } from "../actions";

type ErrorCode = Extract<FollowResult, { ok: false }>["code"];

const FAILED = "처리하지 못했어요. 잠시 후 다시 시도해 주세요.";
const MESSAGES: Record<ErrorCode, string> = {
  unauthenticated: "로그인이 필요해요.",
  not_found: "없는 사용자예요. 화면을 새로 고쳐 주세요.",
  self: "나는 팔로우할 수 없어요.",
  invalid: FAILED,
  failed: FAILED,
};

type Props = {
  targetId: string;
  nickname: string;
  following: boolean;
  signedIn: boolean;
  signInHref: string;
  /** 저장 뒤 화면을 다시 그린다(팔로워 수가 함께 보이는 프로필에서만). */
  refresh?: boolean;
  /** 버튼과 실패 안내를 붙이는 쪽. 목록의 오른쪽 끝에서는 `end`(기본), 프로필처럼 왼쪽에 놓을 때는 `start`. */
  align?: "start" | "end";
};

/**
 * 팔로우 버튼. 누르는 즉시 바꾸고(낙관적 업데이트) 저장에 실패하면 되돌린 뒤 이유를 알린다. 로그인하지 않았으면 로그인으로 가는
 * 링크다. 호출하는 쪽은 `key`를 바꾸지 않는다: 다시 만들면 키보드 초점이 사라진다.
 */
export function FollowButton({ targetId, nickname, following, signedIn, signInHref, refresh, align = "end" }: Props) {
  const [fromServer, setFromServer] = useState(following);
  const [confirmed, setConfirmed] = useState(following);
  const [view, setOptimistic] = useOptimistic<boolean, boolean>(confirmed, (_current, next) => next);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, startTransition] = useTransition();
  const latest = useRef(0); // 가장 나중에 한 조작의 번호

  // 서버가 새 값을 내려 주면 렌더 중에 맞춘다(다른 곳에서 바뀐 상태).
  if (fromServer !== following) {
    setFromServer(following);
    setConfirmed(following);
  }

  const name = <span className="sr-only">{nickname} </span>;

  if (!signedIn) {
    return (
      <Link href={signInHref} className={buttonClasses({ size: "sm", className: "shrink-0" })}>
        {name}팔로우
      </Link>
    );
  }

  function toggle() {
    const next = !view;
    const interaction = ++latest.current;
    setError(null);
    startTransition(async () => {
      setOptimistic(next);
      let code: ErrorCode | null = null;
      try {
        const result = await toggleFollowAction({ targetId, following: next, refresh });
        if (result.ok) setConfirmed(result.following);
        else code = result.code;
      } catch {
        // 호출 자체가 거부돼도 오류 화면으로 보내지 않고 이 자리에서 알린다.
        code = "failed";
      }
      if (interaction === latest.current) setError(code);
    });
  }

  return (
    <div className={`flex flex-col gap-1 ${align === "end" ? "items-end" : "items-start"}`}>
      <Button variant={view ? "secondary" : "primary"} size="sm" aria-busy={pending} onClick={toggle} className="shrink-0">
        {name}
        {view ? "팔로잉" : "팔로우"}
      </Button>
      {error ? (
        <p role="alert" className={`type-body-sm ${align === "end" ? "max-w-36 text-right" : ""}`}>
          {MESSAGES[error]}{" "}
          {error === "unauthenticated" ? (
            <Link href={signInHref} className="font-semibold underline underline-offset-4">
              로그인하기
            </Link>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
