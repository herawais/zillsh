import { markImage } from "@/lib/brand-mark";

// The browser tab's icon: Zillsh's mark, rendered to a PNG at build time.
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return markImage(size.width);
}
