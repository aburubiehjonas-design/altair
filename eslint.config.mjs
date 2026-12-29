// Règles de code d'ALTAIR (audit du code C-01, v0.463) : Next.js (Core Web Vitals), React, hooks React et TypeScript.
// `pnpm lint` doit rester à 0 erreur et 0 avertissement (--max-warnings 0) : la CI bloque sinon.
// Les règles des écrans React (dette corrigée au lot 3 de l'audit du code, v0.483) sont bloquantes. Outils partagés pour
// les respecter : src/lib/react/ (useChanged, useStored, useClientValue, useUrlToken, useLatest, useLoadedImage…) et
// src/components/ui/img.tsx. Une exception se justifie sur sa ligne (« -- raison »), jamais par fichier entier.
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const REACT_RULES = [
  "react-hooks/set-state-in-effect",
  "react-hooks/refs",
  "react-hooks/immutability",
  "react-hooks/purity",
  "react-hooks/static-components",
  "react-hooks/preserve-manual-memoization",
  "react-hooks/use-memo",
  "react-hooks/exhaustive-deps",
  "@next/next/no-html-link-for-pages",
  "@next/next/no-img-element",
];

/** Classe Tailwind écrite en dur : text-[15px], rounded-[10px], rounded-t-[14px], bg-[#1F6B3A]… */
const HARDCODED = String.raw`/(^|[\s:"'\`])(text|rounded(-[a-z]{1,2})?)-\[\d+(\.\d+)?px\]|-\[#[0-9a-fA-F]{3,8}\]/`;
/** Encre principale pâlie (text-fg/70…/90), refusée dans l'application depuis l'audit design v0.705 (lot 2, v0.767) : on écrit
 * text-fg ou text-muted. Le site public garde ses effets de titre (fil du site vitrine). */
const INK = String.raw`/(^|[\s:"'\`])text-fg\/\d+/`;
const INK_MESSAGE =
  "Encre pâlie : écrire text-fg (texte principal) ou text-muted (texte secondaire), voir DESIGN_SYSTEM.md.";
const DS_MESSAGE =
  "Valeur écrite en dur : utiliser un jeton du design system (text-body, text-h2, rounded-btn, rounded-tile, bg-ok… dans src/app/globals.css, voir DESIGN_SYSTEM.md).";
const CONFIRM_MESSAGE =
  "Utiliser askConfirm / confirmSubmit / confirmClick (src/components/ui/confirm-dialog.tsx) : une seule fenêtre de confirmation dans tout le site.";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    rules: {
      // Variables inutilisées : interdites, sauf un nom qui commence par « _ » (argument imposé par une signature).
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
      // Textes en français : les apostrophes et guillemets dans le JSX sont voulus (React les échappe lui-même).
      "react/no-unescaped-entities": "off",
      ...Object.fromEntries(REACT_RULES.map((r) => [r, "error"])),
    },
  },
  // Design system (lot 3 de l'audit UX, v0.500) : tailles de texte, rayons et couleurs passent par les jetons de
  // src/app/globals.css (text-body, rounded-btn, bg-ok…), jamais des valeurs écrites en dur ; les confirmations passent
  // par askConfirm / confirmSubmit (src/components/ui/confirm-dialog.tsx), jamais par la boîte du navigateur.
  {
    files: ["src/**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=${HARDCODED}]`, message: DS_MESSAGE },
        { selector: `TemplateElement[value.raw=${HARDCODED}]`, message: DS_MESSAGE },
      ],
      "no-restricted-globals": ["error", { name: "confirm", message: CONFIRM_MESSAGE }],
      "no-restricted-properties": [
        "error",
        { object: "window", property: "confirm", message: CONFIRM_MESSAGE },
        { object: "globalThis", property: "confirm", message: CONFIRM_MESSAGE },
      ],
    },
  },
  // Audit design v0.705 lot 2 (v0.767) : dans l'application, mêmes règles plus le refus de l'encre pâlie (text-fg/NN).
  {
    files: ["src/**/*.tsx"],
    ignores: ["src/app/decouvrir/**", "src/components/site/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=${HARDCODED}]`, message: DS_MESSAGE },
        { selector: `TemplateElement[value.raw=${HARDCODED}]`, message: DS_MESSAGE },
        { selector: `Literal[value=${INK}]`, message: INK_MESSAGE },
        { selector: `TemplateElement[value.raw=${INK}]`, message: INK_MESSAGE },
      ],
    },
  },
  // Fonctions trop ramifiées (C12-334) : aucune au-dessus de 40 chemins, partout dans src (C12-335). Au-delà, sortir un morceau
  // dans une fonction ou un composant nommé du même fichier.
  { files: ["src/**/*.{ts,tsx}"], rules: { complexity: ["error", 40] } },
  // Scripts Node en CommonJS (serveur en grappe, contrôle de rendu après mise en ligne).
  { files: ["**/*.cjs", "deploy/**/*.js"], rules: { "@typescript-eslint/no-require-imports": "off" } },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "mobile/build/**", "public/**", "coverage/**"]),
]);
