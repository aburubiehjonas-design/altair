import { existsSync } from "node:fs";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { EXPORTS_PROTEGES } from "@/lib/web/export-exterieur";
import { proxy } from "@/proxy";

/** Demande du navigateur, `site` : d'où vient le clic (en-tête posé par le navigateur, qu'une page ne peut pas changer). */
const ouvrir = (path: string, site?: string) =>
  proxy(new NextRequest(`https://altair.paris${path}`, { headers: site ? { "sec-fetch-site": site } : {} }));

describe("un export complet part seulement d'ALTAIR (C13-152)", () => {
  it.each(EXPORTS_PROTEGES)("%s demandé depuis un autre site ouvre %s", (path, page) => {
    const r = ouvrir(`${path}?salarie=1`, "cross-site");
    expect(r.status).toBe(303);
    expect(new URL(r.headers.get("location")!).pathname).toBe(page);
    expect(new URL(r.headers.get("location")!).search).toBe("");
  });
  it.each(EXPORTS_PROTEGES)("%s demandé dans ALTAIR, en favori ou par un ancien navigateur passe", (path) => {
    for (const site of ["same-origin", "same-site", "none", undefined])
      expect(ouvrir(path, site).headers.get("location"), site).toBeNull();
  });
  it("les autres pages s'ouvrent depuis un e-mail ou un autre site", () => {
    for (const path of ["/clients", "/equipe", "/administration/journal", "/constructor"])
      expect(ouvrir(path, "cross-site").headers.get("location")).toBeNull();
  });
  it("chaque export et la page de son bouton existent", () => {
    for (const [path, page] of EXPORTS_PROTEGES) {
      expect(existsSync(`src/app/(app)${path}/route.ts`), path).toBe(true);
      expect(existsSync(`src/app/(app)${page}/page.tsx`), page).toBe(true);
    }
  });
});
