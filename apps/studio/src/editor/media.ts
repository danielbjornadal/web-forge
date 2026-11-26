import { useQuery } from "@tanstack/react-query";
import { api } from "../api/endpoints";
import type { MediaView } from "../api/types";

/** The smallest WebP copy at least 480 pixels wide, else the largest one; none for other files. */
export function thumbnailVariant(media: Pick<MediaView, "variants">): string | undefined {
  const webp = media.variants.filter((v) => v.format === "webp").sort((a, b) => a.width - b.width);
  const pick = webp.find((v) => v.width >= 480) ?? webp.at(-1);
  return pick?.storageKey.split("/").pop();
}

/** The API address of a media item's thumbnail, or of the file itself. */
export function mediaSrc(
  siteId: string,
  media: Pick<MediaView, "id" | "variants"> | undefined,
  thumbnail = true,
): string | undefined {
  if (!media) return undefined;
  return api.mediaContentPath(siteId, media.id, thumbnail ? thumbnailVariant(media) : undefined);
}

export function useMediaLibrary(siteId: string) {
  return useQuery({
    queryKey: ["media", siteId],
    queryFn: () => api.listMedia(siteId).then((r) => r.media),
  });
}
