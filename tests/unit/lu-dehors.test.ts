import { readdirSync, readFileSync } from "node:fs";
import { Suspense, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LuDehors } from "@/components/ui/lu-dehors";

/** Fonctions qui interrogent Pennylane, Google, Facebook ou Instagram au moment de l'affichage. */
const DEHORS =
  /await\s+(pennylane(Customers|Suppliers|Categories|AllCategories)|accountingView|companyLoans|listLedgerEntries|ledgerEntryLines|listJournals|exportStatus|operationDetail|getPresence|getVisibility|getGoogleFicheEdit|getGoogleAttributes|getGoogleButton|ficheGoogle|listGoogleLocations|getFacebookPage|getInstagramProfile|getFacebookRecommendations|getCompetitorBenchmark|listRecentComments)\(/;

const fautes = (source: string) => {
  const i = source.indexOf("export default async function");
  if (i < 0) return null;
  const corps = source.slice(i, source.indexOf("\n}\n", i));
  return DEHORS.exec(corps)?.[1] ?? null;
};

describe("un service extérieur muet ne bloque jamais une page (C10-186)", () => {
  it("réponse rapide : affichée avec la page, sans écran d'attente", async () => {
    const e = await LuDehors({ chez: "Pennylane", partie: () => Promise.resolve("65 400 €") });
    expect(e).toBe("65 400 €");
  });

  it("service muet : l'écran d'attente sort au bout d'un court instant, la partie n'est lue qu'une fois", async () => {
    let lectures = 0;
    const t = performance.now();
    const e = await LuDehors({
      chez: "Pennylane",
      partie: () => {
        lectures++;
        return new Promise(() => {});
      },
    });
    expect(performance.now() - t).toBeLessThan(1500);
    expect(lectures).toBe(1);
    const suspense = e as ReactElement<{ fallback: ReactNode }>;
    expect(suspense.type).toBe(Suspense);
    expect(renderToStaticMarkup(suspense.props.fallback)).toBe(
      '<p role="status" class="py-2 text-sm text-muted" data-lu-dehors="true">Lecture chez Pennylane…</p>',
    );
  });

  it("une panne d'ALTAIR pendant la lecture n'est pas cachée", async () => {
    await expect(LuDehors({ chez: "Google", partie: () => Promise.reject(new Error("base")) })).rejects.toThrow("base");
  });

  it("aucune page n'attend elle-même un service extérieur", () => {
    expect(fautes("export default async function P() {\n  const c = await pennylaneCustomers(ctx, e);\n}\n")).toBe(
      "pennylaneCustomers",
    );
    const pages = readdirSync("src/app", { recursive: true, encoding: "utf8" })
      .filter((f) => /(^|[\\/])page\.tsx$/.test(f))
      .map((f) => `src/app/${f}`);
    expect(pages.length).toBeGreaterThan(200);
    const trouvees = pages.flatMap((f) => {
      const x = fautes(readFileSync(f, "utf8"));
      return x ? [`${f} : ${x}`] : [];
    });
    expect(trouvees).toEqual([]);
  });

  it("Pennylane muet : le formulaire reste, et la page ne dit plus « pas relié »", () => {
    for (const f of ["clients/nouvelle", "deposer"]) {
      const s = readFileSync(`src/app/(app)/finance/factures/${f}/page.tsx`, "utf8");
      expect(s).toContain("pennylaneRelie(");
      expect(s).toContain("Pennylane n&apos;a pas répondu");
    }
  });
});
