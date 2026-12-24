import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FollowButton } from "@/features/follows/components/follow-button";
import { getFollowCounts, isFollowing } from "@/features/follows/follows";
import { getPlayMonth, getProfileStats, getRecentPlayEvents, getRecentRatings, getRecentReviews } from "@/features/profiles/profile";
import { ProfileHeader } from "@/features/profiles/components/profile-header";
import { RecentPlay, RecentRatings, RecentReviews } from "@/features/profiles/components/profile-sections";
import { buttonClasses } from "@/components/ui/button";
import { monthOf } from "@/lib/calendar";
import { seoulToday } from "@/lib/calendar-route";
import { appPool } from "@/server/db/client";
import { getViewer } from "@/server/viewer";
import { loadProfile } from "./load-profile";

export async function generateMetadata({ params }: PageProps<"/u/[handle]">): Promise<Metadata> {
  const { handle } = await params;
  const profile = await loadProfile(handle);
  return { title: profile ? `${profile.nickname} (@${profile.handle})` : "프로필" };
}

export default function ProfilePage({ params }: PageProps<"/u/[handle]">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 lg:px-8">
      {/* 프로필과 보는 사람은 요청 시점 데이터라 Suspense 경계 안에서 읽는다(Cache Components). */}
      <Suspense fallback={null}>
        <ProfileContent params={params} />
      </Suspense>
    </main>
  );
}

async function ProfileContent({ params }: { params: PageProps<"/u/[handle]">["params"] }) {
  const { handle } = await params;
  const [profile, session] = await Promise.all([loadProfile(handle), getViewer()]);
  if (!profile) notFound();

  const viewer = session ? { authUserId: session.user.id, profileId: session.profile.id } : null;
  const mine = viewer?.profileId === profile.id;
  const pool = appPool();
  const { year, month } = monthOf(seoulToday());
  const [counts, following, stats, ratings, reviews, days, events] = await Promise.all([
    getFollowCounts(pool, profile.id),
    viewer && !mine ? isFollowing(pool, viewer.profileId, profile.id) : false,
    getProfileStats(pool, viewer, profile.id),
    getRecentRatings(pool, profile.id),
    getRecentReviews(pool, viewer, profile.id),
    getPlayMonth(pool, viewer, profile.id, year, month),
    getRecentPlayEvents(pool, viewer, profile.id),
  ]);

  return (
    <>
      <ProfileHeader
        profile={profile}
        stats={stats}
        counts={counts}
        mine={mine}
        follow={
          <FollowButton
            key={profile.id}
            targetId={profile.id}
            nickname={profile.nickname}
            following={following}
            align="start"
            signedIn={viewer !== null}
            signInHref={`/auth/sign-in?redirectTo=${encodeURIComponent(`/u/${profile.handle}`)}`}
            refresh
          />
        }
      />
      <RecentRatings ratings={ratings} />
      <RecentReviews reviews={reviews} handle={profile.handle} />
      <RecentPlay year={year} month={month} days={days} events={events} />
      {mine ? (
        <p className="mt-8 flex flex-wrap gap-3">
          <Link href="/library" className={buttonClasses({ variant: "secondary" })}>
            라이브러리
          </Link>
          <Link href="/account" className={buttonClasses({ variant: "secondary" })}>
            내 계정
          </Link>
        </p>
      ) : null}
    </>
  );
}
