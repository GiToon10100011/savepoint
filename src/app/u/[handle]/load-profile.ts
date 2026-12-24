import { cache } from "react";
import { findProfileByHandle } from "@/features/profiles/profile";
import { appPool } from "@/server/db/client";

// 메타데이터와 본문이 같은 프로필을 두 번 읽지 않게 한 요청 안에서 묶는다.
export const loadProfile = cache((handle: string) => findProfileByHandle(appPool(), handle));
