import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("appli HACCP, tour 90 : un registre serré ne passe jamais sous 12 px à l'écran, zoom de densité compris", () => {
  const css = readFileSync("src/app/(app)/haccp/haccp.css", "utf8");
  const regle = /table\[data-serre\] :is\(th, td\) \{[^}]*\}/.exec(css)?.[0] ?? "";
  expect(regle).toContain("calc(12px / var(--app-zoom, 1))");
});
