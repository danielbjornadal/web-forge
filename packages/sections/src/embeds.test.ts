import { expect, it } from "vitest";
import { videoEmbedUrl } from "./embeds";

it.each([
  [
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
  ],
  ["https://youtu.be/dQw4w9WgXcQ?t=10", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"],
  [
    "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
  ],
  ["https://vimeo.com/76979871", "https://player.vimeo.com/video/76979871?dnt=1"],
  ["https://www.youtube.com/watch?v=dQw4w9WgXcQ%22onload", undefined],
  ["https://evil.example/watch?v=dQw4w9WgXcQ", undefined],
  ["javascript:alert(1)", undefined],
])("embeds %s as %s", (address, expected) => {
  expect(videoEmbedUrl(address)).toBe(expected);
});
