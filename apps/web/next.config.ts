import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // The e2e service's browser reaches `next dev` as http://web:3000. Without this,
  // the dev server refuses it the scripts it needs, and pages never hydrate.
  allowedDevOrigins: ["web"],
  // No development badge in a corner of every page (the owner's call, T-078). Compile
  // and runtime errors still show theirs.
  devIndicators: false,
  // No other site shows the dashboard inside a frame. Both headers: old browsers
  // know only the second.
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    },
  ],
  // Members and the team's settings became tabs of the team record (T-043); an
  // instance's Updates tab became its History (T-122), while an update's own page,
  // …/updates/<id>, keeps its address.
  // Temporary (307), so browsers do not remember them if these paths are reused.
  redirects: async () => [
    { source: "/teams/:teamId/members", destination: "/teams/:teamId/settings/members", permanent: false },
    { source: "/teams/:teamId/settings", destination: "/teams/:teamId/settings/general", permanent: false },
    {
      source: "/teams/:teamId/instances/:instanceId/updates",
      destination: "/teams/:teamId/instances/:instanceId/history",
      permanent: false,
    },
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
