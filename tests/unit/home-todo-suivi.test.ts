import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import {
  fromAllergens,
  fromCredits,
  fromOrderGaps,
  fromPayslips,
  fromProviders,
  fromRunningProducts,
} from "@/lib/home/todo-suivi";

const place = { id: "e1", name: null };
const nowhere = () => null;
const nb = (s: string) => s.replace(/\s/g, " ");

describe("accueil « À faire » : commencé ou attendu (tour 61)", () => {
  it("plusieurs refroidissements : la page du restaurant ; un seul : sa fiche ; le nom du restaurant est dit", () => {
    const row = (id: string, establishmentId = "e1") => ({
      id,
      establishmentId,
      label: `Plat ${id}`,
      state: "hors_delai" as const,
    });
    const [two] = fromRunningProducts([row("a"), row("b"), row("c", "e2")], place);
    expect([two!.title, two!.first, two!.href]).toEqual([
      "2 refroidissements hors délai",
      true,
      "/haccp/refroidissement?e=e1",
    ]);
    const [one] = fromRunningProducts([row("c", "e2")], { id: "e2", name: "Annexe" });
    expect([one!.href, one!.detail]).toEqual([
      "/haccp/refroidissement?e=e2#suivi-c",
      "Plat c · à mesurer avant de servir · Annexe",
    ]);
    expect(fromRunningProducts([], place)).toEqual([]);
  });

  it("nuisibles : au-delà de quinze jours de retard ou contrat échu, l'écart ouvert a déjà sa tâche", () => {
    const row = (over: object) => ({
      establishmentId: "e1",
      kind: "nuisibles" as const,
      provider: "P",
      due: null,
      endsOn: null,
      awaited: [],
      ...over,
    });
    const titles = (over: object) => fromProviders([row(over)], "2026-12-23", nowhere).map((t) => t.title);
    expect(titles({ due: "2026-12-08" })).toEqual(["Passage nuisibles à demander"]);
    expect(titles({ due: "2026-12-07" })).toEqual([]);
    expect(titles({ due: "2026-12-23" })).toEqual([]);
    expect(titles({ endsOn: "2026-12-22" })).toEqual([]);
    expect(titles({ endsOn: "2027-01-22" })).toEqual(["Contrat nuisibles à renouveler"]);
    expect(titles({ endsOn: "2027-01-23" })).toEqual([]);
    // C01-366 : lien de signature expiré, activité jamais notée.
    const [t] = fromProviders([row({ awaited: [{ id: "v", on: "2026-12-01" }] })], "2026-12-23", nowhere);
    expect([t!.title, t!.detail, t!.href]).toEqual([
      "Passage nuisibles jamais signé",
      "passage du 01/12/2026, activité non notée · P",
      "/haccp/nuisibles?e=e1&passage=v#passage-v",
    ]);
    expect(titles({ kind: "laboratoire", due: "2026-10-01" })).toEqual(["Passage du laboratoire à demander"]);
    // Un prélèvement de quinze jours n'est pas encore en retard.
    expect(titles({ kind: "laboratoire", awaited: [{ id: "v", on: "2026-12-08" }] })).toEqual([]);
    expect(
      titles({
        kind: "laboratoire",
        awaited: [
          { id: "v", on: "2026-11-01" },
          { id: "w", on: "2026-11-20" },
        ],
      }),
    ).toEqual(["Résultats d'analyse à noter"]);
  });

  it("bulletins : « d'avril », « de mai »", () => {
    const t = (period: string) => fromPayslips([{ id: "b", establishmentId: "e1", period }], nowhere)[0]!.title;
    expect(t("2026-04")).toBe("Bulletins d'avril 2026 à distribuer");
    expect(t("2026-05")).toBe("Bulletins de mai 2026 à distribuer");
  });

  it("écarts fournisseurs : le total payé en trop ; un écart sans montant n'est pas réclamé", () => {
    const row = (supplierName: string, gap: string | null, establishmentId = "e1", status = "ecart") => ({
      orderNumber: "BC-1",
      supplierName,
      establishmentId,
      status,
      gapHt: gap === null ? null : Money.of(gap),
    });
    const [t] = fromOrderGaps(
      [row("Marée", "10"), row("Primeur", "2.5", "e2"), row("Cave", null), row("Cave", "9", "e1", "traite")],
      nowhere,
    );
    expect([t!.title, nb(t!.detail), t!.href]).toEqual([
      "2 écarts à réclamer aux fournisseurs",
      "12,50 € HT payés en trop · Marée, Primeur",
      "/achats/controle?e=all&statut=ecart",
    ]);
    expect(fromOrderGaps([row("Cave", null)], nowhere)).toEqual([]);
    // Plus de 300 commandes dans le mois : le montant dit sur combien de commandes il porte (C08-219).
    const [cut] = fromOrderGaps([row("Marée", "10"), row("Cave", "0")], () => null, true);
    expect(nb(cut!.detail)).toContain("10,00 € HT payés en trop sur vos 2 dernières commandes");
  });

  it("demande d'avoir jamais envoyée : « à envoyer », pas « à relancer »", () => {
    const row = (id: string, status: string) => ({
      id,
      supplierName: "Marée",
      status,
      totalHt: Money.of("10"),
      days: 9,
      place: null,
    });
    expect(fromCredits([row("a", "open"), row("b", "sent")]).map((t) => [t.title, nb(t.detail), t.action])).toEqual([
      ["Demande d'avoir à envoyer", "Marée · 10,00 € HT · prête depuis 9 j, jamais envoyée", "Envoyer"],
      ["Avoir à relancer", "Marée · 10,00 € HT · attendu depuis 9 j", "Relancer"],
    ]);
    const many = (...s: string[]) => fromCredits(s.map((x, i) => row(String(i), x)))[0]!;
    expect(many("open", "open", "open", "open").title).toBe("4 demandes d'avoir à envoyer");
    const mixed = many("sent", "partial", "sent", "open");
    expect([mixed.title, nb(mixed.detail)]).toEqual([
      "4 avoirs à relancer",
      "40,00 € HT en attente · dont 1 demande jamais envoyée",
    ]);
    expect(fromCredits([])).toEqual([]);
  });

  it("allergènes : seuls les plats incomplets comptent, sans urgence", () => {
    const [t] = fromAllergens([
      { name: "Velouté", undeclared: ["Crème"] },
      { name: "Tarte", undeclared: [] },
    ]);
    expect([t!.title, t!.detail, t!.level]).toEqual(["Allergènes à compléter : 1 plat", "Velouté", "temps"]);
    expect(fromAllergens([{ name: "Tarte", undeclared: [] }])).toEqual([]);
  });
});
