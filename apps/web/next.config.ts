import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // The e2e service's browser reaches `next dev` as http://web:3000. Without this,
  // the dev server refuses it the scripts it needs, and pages never hydrate.
  allowedDevOrigins: ["web"],
  // Members and the team's settings became tabs of the team record (T-043).
  // Temporary (307), so browsers do not remember them if these paths are reused.
  redirects: async () => [
    { source: "/teams/:teamId/members", destination: "/teams/:teamId/settings/members", permanent: false },
    { source: "/teams/:teamId/settings", destination: "/teams/:teamId/settings/general", permanent: false },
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
