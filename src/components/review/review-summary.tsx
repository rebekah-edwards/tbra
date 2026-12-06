import Link from "next/link";
import Image from "next/image";
import { StarRow } from "./rounded-star";
import type { ReviewSummaryData } from "@/lib/queries/review-summary";

function getInitials(name: string | null): string {
  if (!name) return "?";
  return name
    .split(" ")
    .map((w) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export function ReviewSummary({
  data,
  bookId,
  bookSlug,
}: {
  data: ReviewSummaryData;
  bookId: string;
  bookSlug?: string | null;
}) {
  return (
    <section className="mt-8 space-y-4">
      <h2 className="section-heading text-xl">
        What Readers Think
      </h2>

      {/* Top reviews (compact, clickable) */}
      {data.topReviews.length > 0 && (
        <div className="space-y-2.5">
          {data.topReviews.map((review) => {
            const profileHref = !review.isAnonymous && review.username ? `/u/${review.username}` : null;
            const avatar = (
              <div className={`flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold overflow-hidden ${
                review.isAnonymous
                  ? "bg-surface-alt"
                  : review.avatarUrl
                    ? ""
                    : "text-black"
              }`} style={!review.isAnonymous && !review.avatarUrl ? { backgroundColor: "#a3e635" } : undefined}>
                {review.isAnonymous ? (
                  <Image src="/logo.png" alt="tbr*a" width={28} height={28} className="w-full h-full object-cover" />
                ) : review.avatarUrl ? (
                  <Image src={review.avatarUrl} alt="" width={28} height={28} className="w-full h-full object-cover" loading="lazy" />
                ) : (
                  getInitials(review.displayName)
                )}
              </div>
            );
            const name = review.isAnonymous
              ? "Anonymous"
              : review.displayName || (review.username ? `@${review.username}` : "tbr*a reader");
            return (
              // The whole card opens the review (stretched link); the reviewer
              // sits above it and opens their profile. A link can't nest inside
              // another link, which is why names used to go nowhere.
              <div
                key={review.id}
                className="relative rounded-2xl border border-foreground/10 bg-surface/80 p-3 space-y-1.5 hover:border-foreground/25 transition-colors"
              >
                {/* Header: avatar + name + stars */}
                <div className="flex items-center gap-2.5">
                  {profileHref ? (
                    <Link href={profileHref} className="relative z-10 flex items-center gap-2.5 min-w-0 flex-1 group">
                      {avatar}
                      <span className="text-sm font-medium truncate text-foreground group-hover:text-neon-blue transition-colors">
                        {name}
                      </span>
                    </Link>
                  ) : (
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      {avatar}
                      <span className={`text-sm font-medium truncate ${review.isAnonymous ? "text-muted italic" : "text-foreground"}`}>
                        {name}
                      </span>
                    </div>
                  )}
                  {review.overallRating != null && (
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <StarRow rating={review.overallRating} size={14} />
                      <span className="text-xs font-semibold text-foreground">
                        {review.overallRating % 0.5 !== 0
                          ? review.overallRating.toFixed(2)
                          : review.overallRating.toFixed(1)}
                      </span>
                    </div>
                  )}
                </div>
                {/* Plain text, clamped on screen but complete in the HTML */}
                <Link
                  href={`/book/${bookSlug || bookId}/reviews#review-${review.id}`}
                  className="block after:absolute after:inset-0 after:rounded-2xl after:content-['']"
                  aria-label={`Read ${name}'s review`}
                >
                  <p className="text-[13px] text-foreground/75 leading-relaxed line-clamp-6">
                    {review.reviewTextPlain}
                  </p>
                </Link>
              </div>
            );
          })}
        </div>
      )}

      {/* View all reviews link */}
      <Link
        href={`/book/${bookSlug || bookId}/reviews`}
        className="flex items-center justify-center gap-1 text-sm font-medium read-more-link transition-colors py-1"
      >
        View {data.totalReviewCount > 1 ? `all ${data.totalReviewCount} ` : ""}
        {data.totalReviewCount === 1 ? "1 review" : "reviews"}
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M9 18l6-6-6-6" />
        </svg>
      </Link>
    </section>
  );
}
