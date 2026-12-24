import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { MoreLink } from "@/features/games/components/game-grid";
import { listPublicReviewsByUser } from "@/features/profiles/profile";
import { ProfileReviewList } from "@/features/profiles/components/profile-sections";
import { appPool } from "@/server/db/client";
import { loadProfile } from "../load-profile";

export async function generateMetadata({ params }: PageProps<"/u/[handle]/reviews">): Promise<Metadata> {
  const { handle } = await params;
  const profile = await loadProfile(handle);
  return { title: profile ? `${profile.nickname}의 리뷰` : "리뷰" };
}

export default function ProfileReviewsPage({ params, searchParams }: PageProps<"/u/[handle]/reviews">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 lg:px-8">
      <Suspense fallback={null}>
        <ReviewsContent params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/** 한 사람의 **공개** 리뷰 목록. 본인이 봐도 비공개 리뷰는 나오지 않는다(프로필의 최근 리뷰와 게임의 `내 기록`에서 본다). */
async function ReviewsContent({ params, searchParams }: PageProps<"/u/[handle]/reviews">) {
  const [{ handle }, query] = await Promise.all([params, searchParams]);
  const profile = await loadProfile(handle);
  if (!profile) notFound();

  const cursor = typeof query.cursor === "string" ? query.cursor : undefined;
  const { items, nextCursor } = await listPublicReviewsByUser(appPool(), profile.id, cursor);

  return (
    <>
      <p>
        <Link href={`/u/${profile.handle}`} className="inline-block py-0.5 text-sm underline underline-offset-4">
          @{profile.handle} 프로필
        </Link>
      </p>
      <h1 className="type-h1 mt-2 [overflow-wrap:anywhere]">{profile.nickname}의 리뷰</h1>
      {items.length > 0 ? <ProfileReviewList reviews={items} label="리뷰 목록" /> : <p className="type-body mt-4">{cursor ? "더 볼 리뷰가 없어요." : "아직 공개 리뷰가 없어요."}</p>}
      <MoreLink href={nextCursor ? `/u/${profile.handle}/reviews?${new URLSearchParams({ cursor: nextCursor })}` : null} />
    </>
  );
}
