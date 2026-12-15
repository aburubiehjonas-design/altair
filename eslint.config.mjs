// Règles de code d'ALTAIR (audit du code C-01, v0.463) : Next.js (Core Web Vitals), React, hooks React et TypeScript.
// `pnpm lint` doit rester à 0 erreur, et le nombre d'avertissements ne peut que baisser (--max-warnings dans package.json) :
// la CI bloque sinon. Les règles passées en « warn » ci-dessous signalent une dette connue des écrans React, corrigée au
// lot 3 de l'audit du code puis remise en erreur. N'en ajoutez pas de nouvelles occurrences.
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const REACT_DEBT = [
  "react-hooks/set-state-in-effect", "react-hooks/refs", "react-hooks/immutability", "react-hooks/purity",
  "react-hooks/static-components", "react-hooks/preserve-manual-memoization", "react-hooks/use-memo",
  "@next/next/no-html-link-for-pages",
];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    rules: {
      // Variables inutilisées : interdites, sauf un nom qui commence par « _ » (argument imposé par une signature).
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_", ignoreRestSiblings: true }],
      // Textes en français : les apostrophes et guillemets dans le JSX sont voulus (React les échappe lui-même).
      "react/no-unescaped-entities": "off",
      ...Object.fromEntries(REACT_DEBT.map((r) => [r, "warn"])),
    },
  },
  // Scripts Node en CommonJS (serveur en grappe, contrôle de rendu après mise en ligne).
  { files: ["**/*.cjs", "deploy/**/*.js"], rules: { "@typescript-eslint/no-require-imports": "off" } },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "mobile/build/**", "public/**", "coverage/**"]),
]);
