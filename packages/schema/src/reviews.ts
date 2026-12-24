import { z } from "zod";
import { MAX_REVIEWS, sectionPropsSchema } from "./sections";
import type { SiteDocument } from "./site";

/**
 * The comments customers gave after a booking that a site shows, newest first. They live
 * outside the site document: publishing or hiding one takes effect without a publish.
 */
export const reviewsSchema = z.object({
  /** Whether the business approves comments before they are shown. */
  moderated: z.boolean(),
  items: z
    .array(
      z.object({
        rating: z.number().int().min(1).max(5),
        comment: z.string(),
        /** The name the customer chose to show. */
        author: z.string().optional(),
        /** When it was written, such as `2030-01`. */
        month: z.string().regex(/^\d{4}-\d{2}$/),
      }),
    )
    .max(MAX_REVIEWS),
});

export type Reviews = z.infer<typeof reviewsSchema>;

/** The most reviews a section of the document shows; 0 when it has no reviews section. */
export function reviewsShown(document: Pick<SiteDocument, "pages">): number {
  const counts = document.pages
    .flatMap((page) => page.sections)
    .filter((section) => section.type === "reviews")
    .map((section) => sectionPropsSchema("reviews").safeParse(section.props).data?.count ?? 0);
  return Math.max(0, ...counts);
}
