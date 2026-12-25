import Link from "next/link";
import { Avatar } from "@/features/profiles/components/avatar";
import type { PersonItem } from "../follows";
import { FollowButton } from "./follow-button";

/** 팔로워·팔로잉·유저 검색의 사람 목록. 나에게는 팔로우 버튼이 없다. `returnTo`는 로그인하고 돌아올 주소다. */
export function PeopleList({ items, label, signedIn, returnTo }: { items: PersonItem[]; label: string; signedIn: boolean; returnTo: string }) {
  const signInHref = `/auth/sign-in?redirectTo=${encodeURIComponent(returnTo)}`;
  return (
    <ul aria-label={label} className="mt-4 flex flex-col divide-y divide-line-subtle border-y border-line">
      {items.map((person) => (
        <li key={person.id} className="flex items-center gap-3 py-3">
          <Avatar url={person.avatarUrl} nickname={person.nickname} size={48} />
          <div className="min-w-0 flex-1">
            <Link href={`/u/${person.handle}`} className="inline-block py-0.5 font-semibold underline-offset-4 [overflow-wrap:anywhere] hover:underline">
              {person.nickname}
            </Link>
            <p className="type-body-sm text-muted">@{person.handle}</p>
          </div>
          {person.mine ? null : (
            <FollowButton key={person.id} targetId={person.id} nickname={person.nickname} following={person.followedByMe} signedIn={signedIn} signInHref={signInHref} />
          )}
        </li>
      ))}
    </ul>
  );
}
