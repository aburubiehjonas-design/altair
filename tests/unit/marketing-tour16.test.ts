import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_ADDITIONAL_CATEGORIES, promoteCategory } from "@/lib/google/fiche-edit";
import { menuHint, type PublicMenu } from "@/lib/reservations/group-menu-hint";
import { inspectMp4 } from "@/lib/social/mp4";
import { lienEtablissement } from "@/lib/web/lien-etablissement";
import { photosDuSujet } from "@/lib/xiaohongshu/dishes";

const broken = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/services/marketing/marketing", async (load) => {
  const real = await load<typeof import("@/lib/services/marketing/marketing")>();
  const fail = async () => {
    throw new Error("base injoignable");
  };
  return { ...real, unsubscribe: fail, unsubscribeInfo: fail };
});
vi.mock("@/lib/services/reservations/online-booking", async (load) => {
  const real = await load<typeof import("@/lib/services/reservations/online-booking")>();
  const down = async (ok: unknown) => {
    if (broken.on) throw new Error("base injoignable");
    return ok;
  };
  return { ...real, publicTimes: () => down([]), publicNextDayFor: () => down(null) };
});
vi.mock("@/lib/auth/session", () => ({ requestMeta: async () => ({ ip: null, userAgent: null }) }));

afterEach(() => {
  vi.restoreAllMocks();
  broken.on = true;
});
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

describe("liens d'un établissement à l'autre (C04-106)", () => {
  it("garde l'établissement, avant l'ancre et après les autres filtres", () => {
    expect(lienEtablissement("/reputation/fiche", "e1")).toBe("/reputation/fiche?e=e1");
    expect(lienEtablissement("/marketing/nouvelle?modele=inactifs", "e1")).toBe(
      "/marketing/nouvelle?modele=inactifs&e=e1",
    );
    expect(lienEtablissement("/referencement#fiche", "e1")).toBe("/referencement?e=e1#fiche");
  });
  it("ne touche ni un lien déjà précis, ni l'extérieur, ni les Réglages", () => {
    for (const h of ["/groupes?e=e2", "https://exemple.fr/a", "//exemple.fr", "#page", "/administration/connexions"])
      expect(lienEtablissement(h, "e1")).toBe(h);
    expect(lienEtablissement("/reputation", null)).toBe("/reputation");
  });
  it("les écrans Marketing ne renvoient plus vers une page sans établissement", () => {
    const pages = [
      "marketing/page.tsx",
      "marketing-aujourdhui/page.tsx",
      "clients/analyse/page.tsx",
      "clients/fidelite/page.tsx",
      "reservations-google/page.tsx",
      "reputation/fiche/page.tsx",
      "reputation/reponses/page.tsx",
      "reputation/anciens-avis/page.tsx",
      "reputation/[id]/page.tsx",
    ];
    for (const p of pages)
      expect(readFileSync(`src/app/(app)/${p}`, "utf8"), p).not.toMatch(
        /href="\/(marketing\/nouvelle|reputation(\/\w+)*(\?[^"]*)?|groupes|referencement)"/,
      );
  });
});

describe("nombre de destinataires (C04-107)", () => {
  it("montre les nombres de l'établissement affiché", async () => {
    const { CampaignFields } = await import("@/app/(app)/marketing/fields");
    const html = renderToStaticMarkup(
      createElement(CampaignFields, {
        establishments: [
          { id: "a", name: "Un" },
          { id: "b", name: "Deux" },
        ],
        counts: { accord: 12 },
      }),
    );
    expect(html).toContain('data-segment-count="accord"');
    expect(html).toContain("· 12");
    expect(html).not.toContain("data-counts-later");
  });
});

describe("désabonnement pendant une panne (C04-109)", () => {
  it("la page dit de réessayer, jamais que le lien est faux", async () => {
    quiet();
    const { unsubscribeInfoAction } = await import("@/app/desabonnement/actions");
    expect(await unsubscribeInfoAction("jeton")).toBe("erreur");
  });
  it("le bouton de la messagerie ne répond pas « pris en compte » si rien n'est enregistré", async () => {
    quiet();
    const { POST } = await import("@/app/api/desabonnement/route");
    const r = await POST(new Request("https://altair.example/api/desabonnement?jeton=x", { method: "POST" }));
    expect(r.status).toBe(503);
    expect(await r.text()).not.toContain("pris en compte");
  });
});

describe("page de réservation pendant une panne (C04-110)", () => {
  it("une panne n'est pas annoncée comme « complet »", async () => {
    quiet();
    const { nextDayAction, timesAction } = await import("@/app/reserver/[jeton]/actions");
    expect(await timesAction("j", "2026-12-24", 2)).toBeNull();
    expect((await nextDayAction("j", "2026-12-24", 2)).refus).toMatch(/réessayez/);
    broken.on = false;
    expect(await timesAction("j", "2026-12-24", 2)).toEqual([]);
    expect(await nextDayAction("j", "2026-12-24", 2)).toEqual({ day: null });
  });
});

describe("photo d'un plat Xiaohongshu (C04-111)", () => {
  it("la photo mise d'office change avec le plat, ou s'en va", () => {
    expect(photosDuSujet(["p1"], "p1", "p2")).toEqual(["p2"]);
    expect(photosDuSujet(["p1"], "p1", undefined)).toEqual([]);
    expect(photosDuSujet([], undefined, "p2")).toEqual(["p2"]);
  });
  it("les photos choisies à la main restent", () => {
    expect(photosDuSujet(["p1", "p3"], "p1", "p2")).toEqual(["p1", "p3"]);
    expect(photosDuSujet(["p9"], "p1", "p2")).toEqual(["p9"]);
  });
});

describe("menu de groupe (C04-112)", () => {
  const m: PublicMenu = {
    id: "1",
    name: "Menu",
    category: "groupe",
    description: null,
    perPerson: "35.50",
    minGuests: null,
    maxGuests: null,
    availableFrom: null,
    availableTo: null,
  };
  it("dit une borne seule en clair", () => {
    expect(menuHint(m)).toBe("35,50 € TTC / pers.");
    expect(menuHint({ ...m, minGuests: 10 })).toBe("35,50 € TTC / pers. · à partir de 10 pers.");
    expect(menuHint({ ...m, maxGuests: 40, availableTo: "2027-01-31" })).toBe(
      "35,50 € TTC / pers. · jusqu'au 31/01/2027 · jusqu'à 40 pers.",
    );
    expect(
      menuHint({ ...m, minGuests: 10, maxGuests: 40, availableFrom: "2027-01-01", availableTo: "2027-01-31" }),
    ).toBe("35,50 € TTC / pers. · du 01/01/2027 au 31/01/2027 · 10 à 40 pers.");
  });
});

describe("catégorie principale Google (C04-113)", () => {
  const cat = (n: string) => ({ name: `categories/gcid:${n}`, displayName: n });
  const full = Array.from({ length: MAX_ADDITIONAL_CATEGORIES }, (_, i) => cat(`s${i}`));
  it("l'ancienne principale passe en secondaire", () => {
    const r = promoteCategory(cat("a"), [cat("b")], cat("b"));
    expect(r).toEqual({ primary: cat("b"), additional: [cat("a")], dropped: null });
  });
  it("liste pleine : la place libérée suffit ; sinon la catégorie retirée est annoncée", () => {
    const swap = promoteCategory(cat("a"), full, full[0]!);
    expect(swap.additional).toHaveLength(MAX_ADDITIONAL_CATEGORIES);
    expect(swap.additional).toContainEqual(cat("a"));
    expect(promoteCategory(cat("a"), full, cat("neuve")).dropped).toEqual(cat("a"));
  });
});

describe("vidéo abîmée (C04-115)", () => {
  it("un en-tête de durée coupé donne un message, pas une erreur", () => {
    const box = (type: string, body: number[]) => {
      const n = 8 + body.length;
      return [0, 0, n >> 8, n & 255, ...[...type].map((c) => c.charCodeAt(0)), ...body];
    };
    const file = new Uint8Array([...box("ftyp", [0, 0, 0, 0]), ...box("mdat", [1]), ...box("moov", box("mvhd", [0]))]);
    expect(inspectMp4(file)).toMatchObject({ ok: false, problem: "Durée de la vidéo illisible." });
  });
});
