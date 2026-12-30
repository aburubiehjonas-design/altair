import { readFileSync, readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lirePage } from "../lire-page";
import { ideaCaption, mentionsSubject } from "@/lib/social/insights";
import { monthGrid, monthName, monthOf, shiftMonth } from "@/lib/social/month";
import { MEMBERS_PER_PAGE, pickMembers } from "@/lib/loyalty/members";

describe("idées de publication", () => {
  it("reconnaît un sujet dans une légende, sans accents, majuscules ni article", () => {
    expect(mentionsSubject("Notre BŒUF bourguignon mijoté", "Bœuf Bourguignon")).toBe(true);
    expect(mentionsSubject("Joyeuse Chandeleur à tous", "la Chandeleur")).toBe(true);
    expect(mentionsSubject("C'est l'Épiphanie !", "l'Épiphanie")).toBe(true);
    expect(mentionsSubject("Une tartelette maison", "Tarte")).toBe(false);
    expect(mentionsSubject("", "Tarte")).toBe(false);
    expect(mentionsSubject("N'importe quoi", "!")).toBe(false);
  });

  it("propose un texte qui ne dit que ce qu'ALTAIR sait", () => {
    expect(ideaCaption({ kind: "plat", dish: "Tartare" }, "Chez Test")).toContain("Tartare, l'un des plats");
    expect(ideaCaption({ kind: "nouveau", dish: "Tartare" }, "Chez Test")).toContain("Nouveau à la carte de Chez Test");
    expect(ideaCaption({ kind: "moment", hint: "Place aux crêpes." }, "Chez Test")).toMatch(
      /^Place aux crêpes\.\nRéservez/,
    );
    const long = ideaCaption({ kind: "avis", text: `${"très bon ".repeat(80)}fin` }, "Chez Test");
    expect(long).toContain("…");
    expect(long.length).toBeLessThan(520);
  });
});

describe("mois des publications", () => {
  it("mois demandé, décalage et semaines entières", () => {
    expect(monthOf("2026-02", "2026-12-23")).toBe("2026-02");
    expect(monthOf("2026-13", "2026-12-23")).toBe("2026-12");
    expect(monthOf(["2026-02"], "2026-12-23")).toBe("2026-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    const g = monthGrid("2026-12");
    expect(g).toHaveLength(35);
    expect(g[0]).toBe("2026-11-30");
    expect(g.at(-1)).toBe("2027-01-03");
    expect(monthGrid("2027-02")).toHaveLength(28); // du lundi 1er au dimanche 28
    expect(monthName("2026-12")).toBe("décembre 2026");
  });
});

describe("membres du programme de fidélité", () => {
  const all = Array.from({ length: 45 }, (_, i) => ({
    firstName: i === 3 ? "Zoé" : "Client",
    lastName: i === 3 ? "Lefèvre" : `N${i}`,
    state: { available: i < 5 ? 1 : 0 },
  }));
  it("cherche sans accents, filtre les récompenses et découpe en pages", () => {
    expect(pickMembers(all, { search: "lefevre zoe", onlyRewards: false, page: undefined }).total).toBe(1);
    expect(pickMembers(all, { search: "", onlyRewards: true, page: "1" }).items).toHaveLength(5);
    const last = pickMembers(all, { search: "", onlyRewards: false, page: "99" });
    expect(last).toMatchObject({ total: 45, page: 3, pages: 3 });
    expect(last.items).toHaveLength(45 - 2 * MEMBERS_PER_PAGE);
    expect(pickMembers(all, { search: "inconnu", onlyRewards: false, page: "x" })).toMatchObject({ total: 0, page: 1 });
  });
});

describe("fiche d'un autre établissement", () => {
  // Contre-audit 360° (C04-022) : un gérant qui ouvrait ce lien voyait l'écran d'erreur (500) au lieu de « introuvable ».
  it.each([
    "reseaux-sociaux/[id]",
    "groupes/[id]",
    "xiaohongshu/publier/[id]",
    "xiaohongshu/preparer",
    "reputation/[id]",
  ])("%s : le refus d'accès est traité, pas laissé en erreur", (page) => {
    const src = readFileSync(`src/app/(app)/${page}/page.tsx`, "utf8");
    expect(src).toMatch(/e instanceof (?:PermissionDeniedError|DomainError)/);
  });
});

describe("inscription publique à la carte de fidélité", () => {
  // C04-024 : React vide un formulaire après chaque action ; un e-mail oublié effaçait aussi le nom et le prénom.
  it("garde la saisie après un refus et supporte une coupure réseau", () => {
    const src = readFileSync("src/app/fidelite/[code]/signup.tsx", "utf8");
    expect(src).toMatch(/onSubmit=\{keptSubmit\}/);
    expect(src).toMatch(/sansCoupure\(signupAction/);
  });
});

describe("Scanner une carte", () => {
  // C04-026 : un numéro inconnu envoyait le personnel sur la page publique « Demandez au restaurant », sans retour.
  const requirePage = vi.fn();
  const publicCard = vi.fn();
  const ouvrir = async (code: string) => {
    const { openLoyaltyCardAction } = await import("@/app/(app)/marketing-aujourdhui/carte/actions");
    const f = new FormData();
    f.set("code", code);
    return openLoyaltyCardAction({ status: "idle", message: null }, f);
  };
  beforeEach(() => {
    vi.resetModules();
    requirePage.mockResolvedValue({ ctx: { organizationId: "org-1", establishmentIds: ["est-1"] } });
    vi.doMock("@/lib/auth/session", () => ({ requirePage }));
    vi.doMock("next/navigation", () => ({
      redirect: (u: string) => {
        throw new Error(`vers ${u}`);
      },
    }));
    vi.doMock("@/lib/services/marketing/loyalty-cards", () => ({
      canStampCards: () => true,
      isCode: (c: string) => c.length === 10,
      publicCard,
    }));
  });
  afterEach(() => vi.doUnmock("@/lib/auth/session"));

  it("numéro inconnu ou d'un autre restaurant : message sur place ; carte du restaurant : ouverte", async () => {
    publicCard.mockResolvedValueOnce(null);
    expect((await ouvrir("K7QD-M2XP-9A")).message).toMatch(/Aucune carte/);
    publicCard.mockResolvedValueOnce({ organizationId: "org-2" });
    expect((await ouvrir("K7QD-M2XP-9A")).message).toMatch(/autre restaurant/);
    publicCard.mockResolvedValueOnce({ organizationId: "org-1", establishmentId: "est-1" });
    await expect(ouvrir("k7qd-m2xp-9a")).rejects.toThrow("vers /carte/K7QDM2XP9A");
    expect((await ouvrir("K7")).message).toMatch(/incomplet/);
  });

  // C11-073 : la carte s'ouvrait avec « Ajouter un tampon », refusé ensuite (« Accès refusé à cet établissement. »).
  it("carte d'un restaurant de la société que le membre ne gère pas : dit avant, pas après le tampon", async () => {
    publicCard.mockResolvedValueOnce({
      organizationId: "org-1",
      establishmentId: "est-2",
      establishment: "Brasserie Démo",
    });
    expect((await ouvrir("K7QD-M2XP-9A")).message).toMatch(/celle de Brasserie Démo.*pas accès/);
    const page = readFileSync("src/app/carte/[code]/page.tsx", "utf8");
    expect(page).toMatch(/allowed = staff && canAccessEstablishment/);
    expect(page).toMatch(/\{allowed && card\.active && \(\s*<section/);
  });
});

describe("pages courtes au téléphone", () => {
  it("statistiques en cartes et fiche client repliée ; les allergies restent hors du bloc replié", () => {
    expect(readFileSync("src/components/social/network-views.tsx", "utf8")).toMatch(/md:hidden" data-stats-cards/);
    const fiche = lirePage("src/app/(app)/clients/[id]/page.tsx");
    expect(fiche.indexOf("Allergies : {c.allergies}")).toBeGreaterThan(0);
    expect(fiche.indexOf("Allergies : {c.allergies}")).toBeLessThan(fiche.indexOf("<PhoneFold"));
  });
});

describe("formulaires publics : coupure réseau", () => {
  // Signalé par le chantier Site : sans la garde, une coupure pendant l'envoi affichait l'écran d'erreur au client.
  const publics = ["fidelite", "reserver", "ma-reservation"].flatMap((d) =>
    (readdirSync(`src/app/${d}`, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => `src/app/${d}/${f}`),
  );
  const branches = publics.filter((f) => /= useActionState/.test(readFileSync(f, "utf8")));
  it("trouve les quatre formulaires", () => expect(branches).toHaveLength(4));
  it.each(branches)("%s passe par sansCoupure", (f) => {
    expect(readFileSync(f, "utf8")).toMatch(/useActionState(<[^(]*>)?\(\s*sansCoupure\(/);
  });
});

describe("lecture d'écran et contraste", () => {
  it("la photo « À valider » a un nom, un groupe annulé reste lisible", () => {
    expect(readFileSync("src/components/social/network-home-parties.tsx", "utf8")).toMatch(
      /aria-label=\{`Ouvrir la publication du/,
    );
    expect(readFileSync("src/app/(app)/groupes/page.tsx", "utf8")).not.toMatch(/opacity-60/);
  });
});
