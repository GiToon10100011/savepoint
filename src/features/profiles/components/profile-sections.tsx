import Link from "next/link";
import type { ReactNode } from "react";
import { GameCard } from "@/components/game/game-card";
import { EventItem } from "@/features/calendar/components/event-item";
import type { DateKey } from "@/lib/calendar";
import type { DayEvents } from "@/lib/calendar-events";
import { formatDayTitle } from "@/lib/calendar-format";
import { formatKoreanDate } from "@/lib/format-date";
import { formatStars, starsLabel } from "@/lib/rating";
import type { ProfileEvent, ProfileReview, RecentRating } from "../profile";
import { MiniMonth } from "./mini-month";

const BADGE = "inline-flex h-6 items-center border border-line-input px-2 text-xs font-normal text-fg";
const INLINE_LINK = "inline-block py-0.5 text-sm underline underline-offset-4";

function Section({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-8">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id={id} className="type-h3">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function RecentRatings({ ratings }: { ratings: RecentRating[] }) {
  return (
    <Section id="recent-ratings" title="최근 평가">
      {ratings.length === 0 ? (
        <p className="type-body mt-3">아직 평가한 게임이 없어요.</p>
      ) : (
        <ul className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3">
          {ratings.map(({ game, stars }) => (
            <li key={game.id}>
              {/* 카드의 `내 평가` 줄은 보는 사람의 것이라 쓰지 않고, 이 프로필 주인의 별점을 따로 보여 준다. */}
              <GameCard
                href={`/games/${game.slug}`}
                title={game.title}
                cover={game.coverUrl && game.coverWidth && game.coverHeight ? { src: game.coverUrl, width: game.coverWidth, height: game.coverHeight } : null}
                hideRating
              />
              <p className="type-mono mt-1">
                <span className="sr-only">
                  {game.title} {starsLabel(stars)}
                </span>
                <span aria-hidden="true">★ {formatStars(stars)}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** 리뷰 목록. 프로필의 최근 리뷰와 공개 리뷰 전체 목록이 함께 쓴다. */
export function ProfileReviewList({ reviews, label }: { reviews: ProfileReview[]; label: string }) {
  return (
    <ul aria-label={label} className="mt-3 border-t border-line">
      {reviews.map((review) => (
        <li key={review.id} className="border-b border-line py-4">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <Link href={`/games/${review.game.slug}`} className="inline-block py-0.5 text-sm font-semibold [overflow-wrap:anywhere]">
              {review.game.title}
            </Link>
            {review.visibility === "private" ? <span className={BADGE}>비공개</span> : null}
            <time dateTime={review.createdAt} className="type-body-sm text-muted">
              {formatKoreanDate(review.createdAt)}
            </time>
            <span className="type-body-sm text-muted">
              좋아요 <span className="type-mono">{review.likeCount}</span>
            </span>
          </div>
          {review.hasSpoiler ? (
            <details className="mt-2 border border-line">
              <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm">스포일러가 포함된 리뷰예요. 눌러서 보기</summary>
              <p className="type-body whitespace-pre-line border-t border-line px-3 py-2 [overflow-wrap:anywhere]">{review.body}</p>
            </details>
          ) : (
            <p className="type-body mt-2 whitespace-pre-line [overflow-wrap:anywhere]">{review.body}</p>
          )}
        </li>
      ))}
    </ul>
  );
}

export function RecentReviews({ reviews, handle }: { reviews: ProfileReview[]; handle: string }) {
  return (
    <Section
      id="recent-reviews"
      title="최근 리뷰"
      action={
        reviews.length > 0 ? (
          <Link href={`/u/${handle}/reviews`} className={INLINE_LINK}>
            전체 보기
          </Link>
        ) : null
      }
    >
      {reviews.length === 0 ? <p className="type-body mt-3">아직 리뷰가 없어요.</p> : <ProfileReviewList reviews={reviews} label="최근 리뷰 목록" />}
    </Section>
  );
}

export function RecentPlay({ year, month, days, events }: { year: number; month: number; days: Record<DateKey, DayEvents>; events: ProfileEvent[] }) {
  return (
    <Section id="recent-play" title="최근 플레이 기록">
      <MiniMonth year={year} month={month} days={days} />
      {events.length === 0 ? (
        <p className="type-body mt-3">아직 기록이 없어요.</p>
      ) : (
        <ul aria-label="최근 기록" className="mt-3 border-t border-line">
          {events.map((event) => (
            <EventItem key={event.id} event={event} dateLabel={formatDayTitle(event.date)} />
          ))}
        </ul>
      )}
    </Section>
  );
}
