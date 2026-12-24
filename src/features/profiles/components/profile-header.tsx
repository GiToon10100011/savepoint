import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import type { ProfileStats, PublicProfile } from "../profile";
import { Avatar } from "./avatar";

/** 아바타 · 닉네임 · 핸들 · 자기소개 · 통계. `mine`이면 수정 버튼을 보여 준다. */
export function ProfileHeader({ profile, stats, mine }: { profile: PublicProfile; stats: ProfileStats; mine: boolean }) {
  const items = [
    ["평가", stats.rated],
    ["리뷰", stats.reviews],
    ["엔딩", stats.cleared],
    ["100%", stats.perfected],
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
          ) : null}
        </div>
      </div>
      {profile.bio ? <p className="type-body mt-4 whitespace-pre-line [overflow-wrap:anywhere]">{profile.bio}</p> : null}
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
