import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClasses } from "@/components/ui/button";
import type { ProfileStats, PublicProfile } from "../profile";
import { Avatar } from "./avatar";

type Props = {
  profile: PublicProfile;
  stats: ProfileStats;
  counts: { followers: number; following: number };
  mine: boolean;
  /** 남의 프로필에서 수정 버튼 자리에 놓는 팔로우 버튼 */
  follow: ReactNode;
};

/** 아바타 · 닉네임 · 핸들 · 자기소개 · 팔로워/팔로잉 · 통계. `mine`이면 수정 버튼을, 아니면 `follow`를 보여 준다. */
export function ProfileHeader({ profile, stats, counts, mine, follow }: Props) {
  const items = [
    ["평가", stats.rated],
    ["리뷰", stats.reviews],
    ["엔딩", stats.cleared],
    ["100%", stats.perfected],
  ] as const;
  const follows = [
    ["팔로워", counts.followers, "followers"],
    ["팔로잉", counts.following, "following"],
  ] as const;

  return (
    <header>
      <div className="flex items-start gap-4">
        <Avatar url={profile.avatarUrl} nickname={profile.nickname} size={80} />
        <div className="min-w-0 flex-1">
          <h1 className="type-h1 [overflow-wrap:anywhere]">{profile.nickname}</h1>
          <p className="type-body-sm text-muted">@{profile.handle}</p>
          {mine ? (
            <p className="mt-2">
              <Link href="/settings/profile" className={buttonClasses({ variant: "secondary", size: "sm" })}>
                프로필 수정
              </Link>
            </p>
          ) : (
            <div className="mt-2 flex">{follow}</div>
          )}
        </div>
      </div>
      {profile.bio ? <p className="type-body mt-4 whitespace-pre-line [overflow-wrap:anywhere]">{profile.bio}</p> : null}
      <p className="mt-4 flex flex-wrap gap-x-5">
        {follows.map(([label, count, path]) => (
          <Link key={path} href={`/u/${profile.handle}/${path}`} className="type-mono inline-block py-1 underline underline-offset-4">
            {label} {count.toLocaleString("en-US")}
          </Link>
        ))}
      </p>
      <ul aria-label="활동 통계" className="mt-4 flex flex-wrap gap-x-5 gap-y-1 border-y border-line py-3">
        {items.map(([label, count]) => (
          <li key={label} className="type-mono">
            {label} {count.toLocaleString("en-US")}
          </li>
        ))}
      </ul>
    </header>
  );
}
