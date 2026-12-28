/** Audit 360 chantier 11, tour 119 : un lien abîmé ne fait plus tomber la page. */
import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { FicheNotices } from "@/app/(app)/equipe/[id]/fiche-notices";
import type { EmployeeView } from "@/app/(app)/equipe/[id]/view-data";
import { readUrlToken } from "@/lib/react/use-url-token";
import { decoder } from "@/lib/web/decoder";

afterEach(() => vi.unstubAllGlobals());

it("un texte mal codé est rendu tel quel", () => {
  expect(decoder("caf%C3%A9")).toBe("café");
  for (const x of ["abc%", "abc%E0%A4", "a%'"]) expect(decoder(x)).toBe(x);
});

it("le jeton d'un lien d'e-mail coupé se lit : la page peut dire que le lien n'est plus valable (C11-161)", () => {
  for (const [i, hash] of ["#jeton=abc%", "#jeton=abc%E0%A4"].entries()) {
    vi.stubGlobal("window", { location: { hash, search: "", pathname: `/essai-${i}` } });
    expect(readUrlToken(false, false)).toBe(hash.slice(7));
  }
});

it("aucun texte d'adresse n'est décodé sans filet dans les pages", () => {
  for (const d of ["src/app", "src/components", "src/lib/react"])
    for (const f of readdirSync(d, { recursive: true, encoding: "utf8" }))
      if (/\.tsx?$/.test(f)) expect(readFileSync(`${d}/${f}`, "utf8"), f).not.toContain("decodeURIComponent(");
});

it("l'avenant rétroactif n'est annoncé que par une adresse complète", () => {
  const dit = (avenant: string) =>
    renderToStaticMarkup(createElement(FicheNotices, { v: { sp: { avenant } } as unknown as EmployeeView }));
  expect(dit("3~120.50~charge")).toContain("3 semaines déjà écoulées");
  expect(dit("a")).not.toContain("Avenant");
});
