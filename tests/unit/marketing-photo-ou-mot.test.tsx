import { createElement as h } from "react";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ListeDesMembres } from "@/app/(app)/clients/fidelite/membres";
import { PhotoOuMot } from "@/components/social/photo-ou-mot";

vi.mock("server-only", () => ({}));

/** Audit 360°, chantier 04, tours 196 à 198. */
describe("photo illisible (C04-461)", () => {
  it("rend l'image tant qu'elle arrive, avec son nom et son cadre", () => {
    const html = renderToStaticMarkup(h(PhotoOuMot, { src: "/media/x", alt: "Terrasse", className: "size-20" }));
    expect(html).toContain('alt="Terrasse"');
    expect(html).toContain("size-20");
  });
});

describe("textes déjà écrits montrés en entier (C04-462)", () => {
  it.each([
    "src/app/(app)/reputation/reply-box.tsx",
    "src/app/(app)/reputation/[id]/reponse.tsx",
    "src/app/(app)/reputation/actualites/post-fields.tsx",
    "src/components/social/caption-field.tsx",
    "src/components/social/network-views.tsx",
  ])("%s : le champ grandit avec le texte", (f) => {
    expect(readFileSync(f, "utf8")).toContain("field-sizing-content");
  });
});

describe("liste des membres de la fidélité (C04-463)", () => {
  it("l'avancement et la récompense se rangent sous le nom, dans le même bloc", () => {
    const m = {
      customerId: "c1",
      firstName: "Inès",
      lastName: "Fictive",
      vip: false,
      visits: 5,
      adjustments: 0,
      rewards: 0,
      state: { progress: 1, available: 2, toNext: 1 },
    };
    const props = {
      establishmentId: "e1",
      p: { visitsPerReward: 2, rewardLabel: "Café offert", active: true },
      search: "",
      onlyRewards: false,
      liste: { items: [m], total: 1, page: 1, pages: 1 },
      manage: false,
    } as unknown as Parameters<typeof ListeDesMembres>[0];
    const html = renderToStaticMarkup(h(ListeDesMembres, props));
    const row = html.slice(html.indexOf('data-member="Inès Fictive"'));
    expect(row).toContain("2 à offrir");
    expect(row).not.toContain("flex-wrap");
  });
});
