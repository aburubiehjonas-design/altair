import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LotTable, type LotView } from "@/app/(app)/stocks/dates-limites/lot-table";

vi.mock("@/app/(app)/stocks/dates-limites/actions", () => ({ closeExpiryLotAction: vi.fn() }));

const lots = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `l${i}`,
    itemId: `p${i}`,
    name: `Lot ${i}`,
    expires: "01/01/2027",
  })) as LotView[];
const html = (n: number) =>
  renderToStaticMarkup(<LotTable rows={lots(n)} establishmentId="e" canManage={false} reasons={[]} />);

/** Audit 360°, chantier 10, tours 76 à 78 : ce qui saccadait le défilement sur un ordinateur modeste. */
describe("Dates limites (C10-112)", () => {
  it("montre les 100 lots les plus urgents et annonce combien il en reste", () => {
    expect(html(755)).toContain("100 lots affichés sur 755");
    expect(html(755)).toContain("Afficher les 100 suivants");
    expect(html(130)).toContain("Afficher les 30 suivants");
    expect(html(101)).toContain("Afficher le suivant");
    expect(html(100)).not.toContain("data-lots-more");
  });

  it("une alerte mène à son lot, même au-delà des 100 premiers", () => {
    const src = readFileSync("src/app/(app)/stocks/dates-limites/lot-table.tsx", "utf8");
    expect(src).toMatch(/setLimit\(\(l\) => Math\.max\(l, Math\.ceil\(\(rang \+ 1\) \/ PAGE\) \* PAGE\)\)/);
  });
});

describe("Longues listes déroulantes (C10-113)", () => {
  it("attendent que la page s'arrête, sauf si on les touche", () => {
    const src = readFileSync("src/components/ui/use-seen.ts", "utf8");
    expect(src).toMatch(/if \(reste > 0\) arret = setTimeout\(ecrire, reste\);\s*else startTransition/);
    expect(src).toMatch(/addEventListener\("scroll", .*capture: true, passive: true/);
    expect(src).toContain("clearTimeout(arret)");
    expect(src).toContain('el.addEventListener("pointerdown", now)');
  });
});

describe("Impression d'une liste repliée (C10-114)", () => {
  it.each(["stocks/dates-limites/lot-table", "haccp/etiquettes/conservation/shelf-row"])(
    "%s : toutes les lignes",
    (f) => {
      const src = readFileSync(`src/app/(app)/${f}.tsx`, "utf8");
      expect(src).toContain("useImpression()");
      expect(src).toMatch(/\(imprime \? rows : rows\.slice\(0, \w+\)\)\.map/);
    },
  );

  it("les lignes sont écrites avant le dessin de la feuille", () => {
    const src = readFileSync("src/lib/react/use-impression.ts", "utf8");
    expect(src).toMatch(/flushSync\(\(\) => setImprime\(true\)\)/);
    expect(src).toContain('addEventListener("beforeprint", avant)');
  });
});
