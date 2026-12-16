// Règles de code d'ALTAIR (audit du code C-01, v0.463) : Next.js (Core Web Vitals), React, hooks React et TypeScript.
// `pnpm lint` doit rester à 0 erreur et 0 avertissement (--max-warnings 0) : la CI bloque sinon.
// Les règles des écrans React (dette corrigée au lot 3 de l'audit du code, v0.483) sont bloquantes. Outils partagés pour
// les respecter : src/lib/react/ (useChanged, useStored, useClientValue, useUrlToken, useLatest, useLoadedImage…) et
// src/components/ui/img.tsx. Une exception se justifie sur sa ligne (« -- raison »), jamais par fichier entier.
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const REACT_RULES = [
  "react-hooks/set-state-in-effect", "react-hooks/refs", "react-hooks/immutability", "react-hooks/purity",
  "react-hooks/static-components", "react-hooks/preserve-manual-memoization", "react-hooks/use-memo",
  "react-hooks/exhaustive-deps", "@next/next/no-html-link-for-pages", "@next/next/no-img-element",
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
      ...Object.fromEntries(REACT_RULES.map((r) => [r, "error"])),
    },
  },
  // Scripts Node en CommonJS (serveur en grappe, contrôle de rendu après mise en ligne).
  { files: ["**/*.cjs", "deploy/**/*.js"], rules: { "@typescript-eslint/no-require-imports": "off" } },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "mobile/build/**", "public/**", "coverage/**"]),
]);
