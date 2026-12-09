import { markImage } from "@/lib/brand-mark";

// iOS's home screen icon: the same mark, square, which iOS rounds itself.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return markImage(size.width, { rounded: false });
}
