import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { HorairesDuRestaurant } from "@/app/(app)/ventes/reglages/horaires-service";

vi.mock("@/components/ui/action-form", () => ({ ActionForm: () => null }));
vi.mock("@/app/(app)/ventes/reglages/actions", () => ({}));

const lire = (f: string) => readFileSync(f, "utf8");

describe("horaires de service (C07-149)", () => {
  const midi = { id: "p1", establishmentId: "e1", name: "Midi", startTime: "11:30", endTime: "15:00" };
  const html = (mine: unknown[], replie: boolean) =>
    renderToStaticMarkup(
      createElement(HorairesDuRestaurant, {
        e: { id: "e1", name: "Café Test" },
        mine: mine as never,
        canEdit: false,
        replie,
      }),
    );

  it("plusieurs restaurants : une ligne repliée qui dit déjà les horaires", () => {
    const h = html([midi], true);
    expect(h).toMatch(/^<details/);
    expect(h).not.toMatch(/<details[^>]* open/);
    expect(h.slice(0, h.indexOf("</summary>"))).toContain("Midi 11:30 à 15:00");
    expect(html([], true)).toContain("Aucun horaire");
  });

  it("un seul restaurant : tout est visible sans rien ouvrir", () => {
    expect(html([midi], false)).not.toContain("<details");
  });
});

describe("réglages Achats (C07-150)", () => {
  const t = lire("src/app/(app)/achats/reglages/page.tsx");
  it("le formulaire garde la même place avec ou sans réglage propre, son message reste lisible", () => {
    expect(t).toContain("node: ligne(x)");
    expect(t).not.toMatch(/propre \? \(?\s*<(details|PhoneFold)/);
  });
  it("la ligne dit chaque réglage propre au restaurant", () => {
    const resume = t.slice(t.indexOf("function resumePropre"), t.indexOf("const hasOwn"));
    for (const champ of [
      "riseThresholdPct",
      "riseWindowDays",
      "receptionTolerancePct",
      "priceTolerancePct",
      "requireCustomerRef",
    ])
      expect(resume).toContain(`own.${champ} != null`);
  });
});
