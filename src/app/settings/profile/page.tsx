import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AvatarForm } from "@/features/profiles/components/avatar-form";
import { ProfileForm } from "@/features/profiles/components/profile-form";
import { requireViewer } from "@/server/viewer";

export const metadata: Metadata = { title: "프로필 수정" };

export default function ProfileSettingsPage() {
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-12 lg:px-8">
      <h1 className="type-h1">프로필 수정</h1>
      <Suspense fallback={null}>
        <ProfileSettings />
      </Suspense>
    </main>
  );
}

async function ProfileSettings() {
  const { profile } = await requireViewer("/settings/profile");
  return (
    <>
      <p className="mt-2 text-sm">
        <Link href={`/u/${profile.handle}`} className="inline-flex min-h-11 items-center underline">
          내 프로필 보기
        </Link>
      </p>
      <AvatarForm avatarUrl={profile.avatarUrl} nickname={profile.nickname} />
      <ProfileForm current={{ handle: profile.handle, nickname: profile.nickname, bio: profile.bio ?? "" }} />
    </>
  );
}
