import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // The e2e service's browser reaches `next dev` as http://web:3000. Without this,
  // the dev server refuses it the scripts it needs, and pages never hydrate.
  allowedDevOrigins: ["web"],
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
