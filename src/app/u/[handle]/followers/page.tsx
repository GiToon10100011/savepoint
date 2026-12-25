import type { Metadata } from "next";
import { Suspense } from "react";
import { FollowList } from "@/features/follows/components/follow-list";
import { loadProfile } from "../load-profile";

export async function generateMetadata({ params }: PageProps<"/u/[handle]/followers">): Promise<Metadata> {
  const { handle } = await params;
  const profile = await loadProfile(handle);
  return { title: profile ? `${profile.nickname}의 팔로워` : "팔로워" };
}

export default function FollowersPage({ params, searchParams }: PageProps<"/u/[handle]/followers">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 lg:px-8">
      {/* 프로필과 보는 사람은 요청 시점 데이터라 Suspense 경계 안에서 읽는다(Cache Components). */}
      <Suspense fallback={null}>
        <FollowList params={params} searchParams={searchParams} kind="followers" />
      </Suspense>
    </main>
  );
}
