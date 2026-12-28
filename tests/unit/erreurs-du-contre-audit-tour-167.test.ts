import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { Money } from "@/lib/finance/money";
import { labelMatcher, labelSimilarity } from "@/lib/finance/document-match";
import { pct } from "@/lib/finance/operating-result-commun";
import { objectivesFromTarget } from "@/lib/finance/planning-objectives";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { monthSummaries } from "@/lib/finance/sales-history";
import { sigFigure } from "@/lib/finance/sig";
import { comparisonBaseForItem } from "@/lib/finance/supplier-offers";
import { isFresh, treasuryText, type TreasuryAlert } from "@/lib/finance/treasury-reminders";
import { parseLabelText } from "@/lib/haccp/label-text";
import { oilProblem } from "@/lib/haccp/offline-actions";
import { addClosure } from "@/lib/haccp/opening";
import { texteEntreDeuxReleves } from "@/lib/haccp/panne-sonde";
import { fasterAdvice, type SpeedSupplier } from "@/lib/purchasing/best-supplier";
import { sameCart } from "@/lib/purchasing/cart-sync";
import { expressLine } from "@/lib/purchasing/express-count";
import { habitByItem, habitsFromGroups, type Habit } from "@/lib/purchasing/order-habits";
import { supplierFromSender } from "@/lib/purchasing/price-list-inbox";
import { parseReceptionDraft } from "@/lib/purchasing/reception-draft";
import { shownNames } from "@/lib/purchasing/unpriced-note";
import { contentInName } from "@/lib/purchasing/written-content";
import { NO_ZONE, compareZones } from "@/lib/stock/storage-zones";
import { reviewsDue } from "@/lib/team/development";
import { dpaeContractNature } from "@/lib/team/dpae";
import { kioskStatus } from "@/lib/team/emargement";
import { legalOvers } from "@/lib/team/heures-legales";
import { internshipWarnings } from "@/lib/team/internships";
import { nameScore, normalizeText } from "@/lib/team/payslip-split";
import { registerCsv } from "@/lib/team/register-csv";
import { workPermitsSchema } from "@/lib/team/work-permits-schema";

/**
 * Erreurs glissées au hasard par le contre-audit du 28/12/2026 (graine 91827364) et qu'aucun essai ne voyait. Chaque attendu
 * vient de la règle écrite dans le code ou de la loi citée, pas du résultat rendu. Données fictives uniquement.
 */
const d = (v: string) => new Decimal(v);

describe("Achats", () => {
  const vite: SpeedSupplier = {
    delivery: "2026-12-10",
    chosen: null,
    francoReached: false,
    francoEur: d("100"),
    francoOther: false,
  };
  const lent: SpeedSupplier = { ...vite, delivery: "2026-12-14", francoReached: true };
  const ligne = (itemId: string, supplierId: string, ht: string, ailleurs?: string) => ({
    itemId,
    name: itemId,
    supplierId,
    amountHt: d(ht),
    alternatives: ailleurs ? [{ supplierId: "vite", amountHt: d(ailleurs) }] : [],
  });
  const chez = new Map([
    ["vite", vite],
    ["lent", lent],
  ]);
  it("plus rapide ailleurs : ce que le panier a déjà chez l'autre fournisseur compte pour son franco", () => {
    // 60 € déjà au panier + 45 € déplacés = 105 € : le franco de 100 € est atteint.
    expect(fasterAdvice([ligne("Lait", "vite", "60"), ligne("Beurre", "lent", "40", "45")], chez)).toMatchObject([
      { itemId: "Beurre", to: "vite", reason: "plus_tard" },
    ]);
    // 50 € + 45 € = 95 € : il manque 5 €, rien n'est proposé.
    expect(fasterAdvice([ligne("Lait", "vite", "50"), ligne("Beurre", "lent", "40", "45")], chez)).toEqual([]);
  });
  it("mercuriale reçue d'une boîte gratuite : jamais attribuée au seul fournisseur qui en a une aussi", () => {
    const fiches = [{ id: "a", email: "primeur.fictif@gmail.com", orderEmail: null }];
    expect(supplierFromSender(fiches, "inconnu.fictif@gmail.com")).toBeNull();
    expect(supplierFromSender(fiches, "primeur.fictif@gmail.com")?.id).toBe("a");
  });
  it("deux paniers de même longueur ne sont pareils que si toutes les lignes le sont", () => {
    const l = (itemId: string, amount: string) => ({ itemId, supplierId: "s", amount });
    expect(sameCart([l("a", "1"), l("b", "2")], [l("b", "2"), l("a", "1")])).toBe(true);
    expect(sameCart([l("a", "1"), l("b", "2")], [l("a", "1"), l("b", "3")])).toBe(false);
  });
  it("réception reprise : la note, la date et le lot saisis reviennent", () => {
    const brouillon = JSON.stringify({ done: ["l1"], extra: { l1: { note: "carton ouvert", lot: "A12" }, l2: {} } });
    expect(parseReceptionDraft(brouillon, ["l1", "l2"])?.extra).toEqual({
      l1: { note: "carton ouvert", kind: undefined, dlc: undefined, lot: "A12" },
    });
  });
  it("habitude en colis : jamais arrondie en dessous de la quantité habituelle", () => {
    const g = { itemId: "i", supplierId: "s", days: ["2026-12-01", "2026-12-08", "2026-12-15"], pack: "6" };
    // 15 unités par colis de 6 = 2,5 colis : trois colis.
    expect(habitsFromGroups([{ ...g, quantities: ["15", "15", "15"] }], "2026-12-20")[0]?.usual).toBe("3");
  });
  it("deux habitudes à égalité : la première rencontrée est gardée", () => {
    const h = (supplierId: string) => ({ itemId: "i", supplierId, orders: 3, lastDay: "2026-12-15" }) as Habit;
    expect(habitByItem([h("premier"), h("second")]).get("i")?.supplierId).toBe("premier");
  });
  it("cinq noms tiennent sans « et 0 autre »", () => {
    expect(shownNames(["a", "b", "c", "d", "e"])).toBe("a, b, c, d, e");
    expect(shownNames(["a", "b", "c", "d", "e", "f"])).toBe("a, b, c, d, e et 1 autre");
  });
  it("contenance écrite au tout début du nom", () => {
    expect(contentInName("5kg tomates", "kg")).toBe(contentInName("Tomates 5kg rondes", "kg"));
    expect(contentInName("5kg tomates", "kg")).toMatch(/^5/);
  });
  it("produit compté au kilo : comparé au kilo, quoi que dise son nom", () => {
    expect(comparisonBaseForItem({ name: "Glace vanille bac 5 L", unit: "kg" })).toEqual(
      comparisonBaseForItem({ name: "Glace", unit: "kg" }),
    );
  });
  it("comptage express : l'écart en euros s'arrête au centime", () => {
    const c = { itemId: "i", name: "Riz", unit: "kg", expected: "10", unitCost: "1.235", purchased: "0" };
    // 1 kg de plus à 1,235 € : 1,24 €.
    expect(expressLine(c, "11").gapValue).toMatch(/^1\.24$/);
  });
  it("zones de rangement : « sans zone » vient toujours après les autres", () => {
    expect(compareZones(NO_ZONE, "Zinc")).toBeGreaterThan(0);
    expect(compareZones("Zinc", NO_ZONE)).toBeLessThan(0);
  });
  it("libellés : un pourcentage commun suffit, deux pourcentages différents contredisent", () => {
    const commun = labelSimilarity("Crème liquide 35%", "CREME LIQUIDE 35% LOT 12%");
    const contraire = labelSimilarity("Crème liquide 35%", "CREME LIQUIDE 15% LOT 12%");
    expect(commun).toBeGreaterThan(contraire * 1.9);
    // Le même produit, le document et la commande échangés.
    expect(labelSimilarity("CREME LIQUIDE 35% LOT 12%", "Crème liquide 35%")).toBe(commun);
  });
  it("libellé fait seulement d'un nombre : retrouvé à l'identique", () => {
    expect(labelMatcher([{ name: "Riz" }, { name: "1664" }])("1664")).toEqual({ item: { name: "1664" }, score: 1 });
  });
});

describe("Finance", () => {
  it("part des ventes : aucune sans vente ou avec plus de remboursements que de ventes", () => {
    expect(pct(Money.of("10"), Money.of("0"))).toBeNull();
    expect(pct(Money.of("10"), Money.of("-5"))).toBeNull();
    expect(pct(Money.of("10"), Money.of("40"))).toBe("25.00");
  });
  it("budget de salaires d'un planning : au centime", () => {
    // 333,33 € × 33,33 % = 111,0988… €
    expect(objectivesFromTarget("333.33", "33.33", null)).toMatchObject({ cost: "111.10" });
  });
  it("une date qui n'existe pas est refusée, même si le mois seul déborde", () => {
    for (const x of ["2026-02-30", "2026-04-31", "2026-13-01", "2026-01-00"])
      expect(() => addMonthsClamped(x, 1), x).toThrow(/inexistante/);
  });
  const alerte = (topic: TreasuryAlert["topic"], ref: string): TreasuryAlert => ({ topic, refs: [ref], text: "Texte" });
  it("rappel de trésorerie : la même famille se tait sept jours, pas un de plus", () => {
    const le = (iso: string) => new Date(`${iso}T09:00:00Z`);
    for (const t of ["fournisseur", "client"] as const) {
      const deja = [{ topic: t, refs: ["f1"], at: le("2026-12-01") }];
      expect(isFresh(alerte(t, "f2"), deja, le("2026-12-07")), t).toBe(false);
      expect(isFresh(alerte(t, "f2"), deja, le("2026-12-08")), t).toBe(true);
    }
  });
  it("une seule alerte de trésorerie est son propre titre, deux sont comptées", () => {
    expect(treasuryText([alerte("tva", "a")], "Test").title).toBe("Texte");
    expect(treasuryText([alerte("tva", "a"), alerte("client", "b")], "Test").title).toMatch(/2 points/);
  });
  it("chiffre du comptable : le mot d'explication suit la présence d'écritures", () => {
    const mois = { from: "2026-11-01", to: "2026-11-30" };
    expect(sigFigure(null, "resultatNet", "Résultat net", mois).warnings).toEqual([
      "Aucune écriture dans Pennylane sur la période.",
    ]);
  });
  it("ventes d'une année sur l'autre : pas d'évolution si une partie du mois d'avant est incomplète", () => {
    const l = (month: string, label: string, amountHt: string, importedAt: string) => ({
      ...({ month, kind: "category", label, amountHt } as Parameters<typeof monthSummaries>[0][number]),
      amountTtc: null,
      vat: null,
      fileName: "fictif.csv",
      importedAt: new Date(importedAt),
    });
    const avant = [
      l("2025-11", "Plats", "100", "2025-11-15T10:00:00Z"),
      l("2025-11", "Vins", "100", "2025-12-02T10:00:00Z"),
    ];
    const cette = l("2026-11", "Plats", "300", "2026-12-02T10:00:00Z");
    const evolution = (rows: Parameters<typeof monthSummaries>[0]) =>
      monthSummaries(rows).find((m) => m.month === "2026-11")!.growth;
    expect(evolution([cette, ...avant]).value).toBeNull();
    expect(evolution([cette, ...avant]).warnings.join()).toMatch(/année précédente a été importé avant sa fin/);
    expect(evolution([cette, avant[1]!]).value).not.toBeNull();
  });
});

describe("HACCP", () => {
  it("frigo hors plage : la durée part du dernier relevé bon", () => {
    const bon = { at: new Date("2026-12-10T08:00:00Z"), temperature: "3" };
    const x = { at: new Date("2026-12-10T09:30:00Z"), avant: bon, apres: null, close: false };
    expect(texteEntreDeuxReleves(x)).toMatch(/1 h 30 plus tôt\. Pas encore de relevé revenu/);
    expect(texteEntreDeuxReleves({ ...x, avant: null, close: true })).toBe(
      "Aucun relevé dans la plage avant celui-ci.",
    );
  });
  it("huile : 100 % de composés polaires se saisit, 101 % non", () => {
    const f = (polarPct: string) => {
      const x = new FormData();
      x.set("kind", "controle");
      x.set("polarPct", polarPct);
      x.set("correctiveAction", "Bain d'huile vidé et remplacé");
      return x;
    };
    expect(oilProblem(f("100"), "180", "25")).toBeNull();
    expect(oilProblem(f("101"), "180", "25")).toMatch(/entre 0 et 100/);
  });
  it("fermeture : une date illisible est refusée", () => {
    const bonne = { from: "2026-12-24", to: "2026-12-26", label: null };
    expect(addClosure([], bonne)).toEqual([bonne]);
    expect(() => addClosure([], { ...bonne, from: "24/12/2026" })).toThrow("Dates invalides.");
    expect(() => addClosure([], { ...bonne, to: "demain" })).toThrow("Dates invalides.");
  });
  it("étiquette : une date limite d'il y a plus d'un an, ou à plus de six ans, n'est pas proposée", () => {
    const lue = (date: string) => parseLabelText(`DLC ${date}`, "2026-12-28").dlc;
    expect(lue("28/12/2025")).toBe("2025-12-28");
    expect(lue("27/12/2025")).toBeNull();
    expect(lue("28/12/2032")).toBe("2032-12-28");
    expect(lue("29/12/2032")).toBeNull();
  });
});

describe("Équipe", () => {
  it("bulletin : une fiche sans prénom ou sans nom n'est jamais reconnue par le nom", () => {
    const page = normalizeText("BULLETIN DE PAIE Dupont Claude");
    const c = { id: "1", firstName: "Claude", lastName: "Dupont", birthName: "" };
    expect(nameScore(page, c)).toBe(3);
    expect(nameScore(page, { ...c, firstName: "" })).toBe(0);
    expect(nameScore(page, { ...c, lastName: "" })).toBe(0);
  });
  it("borne : deux services saisis dans le désordre se lisent dans l'ordre de la journée", () => {
    const s = (startTime: string, endTime: string) => ({ startTime, endTime, breakMinutes: 0 });
    const services = [s("18:00", "22:00"), s("11:00", "14:00")] as unknown as Parameters<
      typeof kioskStatus
    >[0]["shifts"];
    // 11 h 40 à Paris : le service de midi a commencé, personne n'a pointé.
    expect(kioskStatus({ shifts: services, last: null, now: new Date("2026-12-10T10:40:00Z") })).toBe("en_retard");
  });
  it("journée pile à la durée maximale : aucun dépassement ; une minute de plus : un", () => {
    const jour = 11 * 60 + 30; // salle, convention HCR : 11 h 30
    const fait = (minutes: number) =>
      legalOvers("salle", null, [{ date: "2026-12-10", minutes, bounds: null, regime: "heures" }]).filter(
        (o) => o.kind === "jour",
      );
    expect(fait(jour)).toEqual([]);
    expect(fait(jour + 1)).toHaveLength(1);
  });
  it("entretien annuel : douze mois après le précédent, en retard le lendemain seulement", () => {
    const fait = [{ id: "e", kind: "annuel", status: "realise", doneOn: "2025-12-10", scheduledOn: null }];
    const annuel = (today: string) =>
      reviewsDue("2024-01-15", fait, today, { withAnnual: true }).find((r) => r.kind === "annuel");
    expect(annuel("2026-12-10")).toMatchObject({ dueOn: "2026-12-10", late: false });
    expect(annuel("2026-12-11")).toMatchObject({ late: true });
  });
  it("état des lieux des huit ans : en retard le lendemain du jour dû", () => {
    const etat = (today: string) => reviewsDue("2018-12-10", [], today).find((r) => r.kind === "etat_des_lieux");
    expect(etat("2026-12-10")).toMatchObject({ dueOn: "2026-12-10", late: false });
    expect(etat("2026-12-11")).toMatchObject({ late: true });
  });
  it("stage sans date de fin, ou fini avant de commencer : aucun calcul de gratification", () => {
    const s = { startDate: "2026-01-05", weeklyHours: "35", hourlyRateGross: null, monthlyGross: null };
    expect(internshipWarnings({ ...s, endDate: null }, "2026-12-10", true)).toEqual([]);
    expect(internshipWarnings({ ...s, endDate: "2025-12-31" }, "2026-12-10", true)).toEqual([]);
    expect(internshipWarnings({ ...s, endDate: "2026-06-30" }, "2026-12-10", true)).not.toEqual([]);
  });
  it("DPAE : un contrat de professionnalisation garde son nom", () => {
    expect(dpaeContractNature("professionnalisation")).toEqual({
      code: "CDD",
      label: "Contrat de professionnalisation (à durée déterminée)",
    });
  });
  it("autorisation de travail en attente : gardée même sans autre information ; une carte vide ne l'est pas", () => {
    expect(workPermitsSchema.parse([{ pending: true }])).toHaveLength(1);
    expect(workPermitsSchema.parse([{ type: "Carte de séjour" }])).toHaveLength(1);
    expect(workPermitsSchema.parse([{}])).toEqual([]);
  });
  it("registre du personnel : les stagiaires sont numérotés 1, 2, 3", () => {
    const stage = (lastName: string) =>
      ({
        e: { lastName, firstName: "Claude" },
        c: { kind: "stage", endDate: "2026-12-31", internTutor: "Tuteur fictif", internPlace: "Cuisine" },
        entryDate: "2026-10-01",
        lastEndDate: null,
        establishmentName: "Restaurant fictif",
        steps: [],
      }) as unknown as Parameters<typeof registerCsv>[0][number];
    const lignes = registerCsv([stage("Un"), stage("Deux"), stage("Trois")], false)
      .split("\r\n")
      .slice(-3);
    expect(lignes.map((l) => l.split(";").slice(0, 2).join(" "))).toEqual([
      "1 Un Claude",
      "2 Deux Claude",
      "3 Trois Claude",
    ]);
  });
});
