import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ImageResponse } from "next/og";

/**
 * A colour of the light theme, as globals.css's :root sets it: the browser
 * icon is the header's mark, the primary colour with its foreground, read from
 * the stylesheet so it follows the theme. Read when the icons are built.
 */
export function themeColour(name: string, css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8")) {
  const root = css.slice(css.indexOf(":root {"));
  const block = root.slice(0, root.indexOf("}"));
  const value = block.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim();
  if (!value) throw new Error(`globals.css's :root sets no --${name}`);
  return value;
}

/**
 * Zillsh's mark as a PNG, `size` pixels square: the header's white "Z" on the
 * primary colour, with its rounded corners, or square for iOS, which rounds
 * home screen icons itself.
 */
export function markImage(size: number, { rounded = true } = {}) {
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "100%",
          background: themeColour("primary"),
          // The header's mark: 26 px with 7 px corners.
          borderRadius: rounded ? (size * 7) / 26 : 0,
        }}
      >
        <svg width={size} height={size} viewBox="0 0 26 26">
          <path
            d="M8.5 8h9l-9 10h9"
            fill="none"
            stroke={themeColour("primary-foreground")}
            strokeWidth={2.6}
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}
