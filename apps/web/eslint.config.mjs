import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Page and layout files compose the kit (src/components/kit) and feature
  // components; atoms are placed only inside those, so every page keeps the
  // same positions (apps/web/AGENTS.md, Page layout).
  {
    files: ["src/app/**/page.tsx", "src/app/**/layout.tsx"],
    ignores: [
      // ponytail: pages that T-045 and T-046 replace; T-047 empties this list once they land.
      "src/app/(app)/teams/\\[teamId\\]/projects/\\[projectId\\]/page.tsx",
      "src/app/(app)/teams/\\[teamId\\]/projects/\\[projectId\\]/builds/\\[buildId\\]/page.tsx",
      "src/app/(app)/teams/\\[teamId\\]/projects/\\[projectId\\]/instances/\\[instanceId\\]/page.tsx",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/components/ui/*", "**/components/ui/*"],
              message: "Pages compose kit templates and organisms (see apps/web/AGENTS.md, Page layout).",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
