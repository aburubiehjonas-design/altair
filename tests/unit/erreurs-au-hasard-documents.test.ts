/** Endroits non vus par le deuxième tirage du tour 166 : liens, expéditeurs, contrats, stages, achats. Données fictives. */
import { describe, expect, it } from "vitest";
import { matchTransaction } from "@/lib/bank/cash-rules";
import { depreciationExpenses } from "@/lib/finance/depreciation";
import { shareOfSplit } from "@/lib/finance/payroll-cost-commun";
import { receptionLineControl } from "@/lib/finance/reception-control";
import { premiumSegments } from "@/lib/finance/shift-cost";
import { conseilContrat } from "@/lib/haccp/hors-pack";
import { filterHub } from "@/lib/haccp/hub";
import { personnelStatus } from "@/lib/haccp/personnel";
import { createPrintToken, PRINT_LINK_TTL_MS, readPrintToken } from "@/lib/haccp/print-link";
import { feeText } from "@/lib/purchasing/delivery-fee-text";
import { senderAuthenticated } from "@/lib/purchasing/price-list-inbox";
import { receptionDoubt } from "@/lib/purchasing/typing-doubts";
import { amendmentChanges } from "@/lib/team/documents";
import { dpaeContractNature } from "@/lib/team/dpae";
import { suggestReal } from "@/lib/team/emargement";
import { exitLeftText } from "@/lib/team/exit-left";
import { changeSince } from "@/lib/team/grid-memory";
import { internshipWarnings, presenceHours } from "@/lib/team/internships";
import { runningNightShift } from "@/lib/team/night-shift";
import { endReasonHint, noticePeriod, type EndingContract } from "@/lib/team/notice-period";
import { needsCheck } from "@/lib/team/payslip-split";

describe("preuves", () => {
  it("lien d'impression : valable dix minutes, puis refusé ; refusé aussi si une lettre change", () => {
    const cle = { ALTAIR_ENCRYPTION_KEY: "ab".repeat(32) };
    const t0 = new Date("2026-12-28T10:00:00Z");
    const jeton = createPrintToken({ org: "o1", ids: ["e1", "e2"] }, t0, cle);
    const lu = (ms: number, t = jeton, k = cle) => readPrintToken(t, new Date(t0.getTime() + ms), k);
    expect(PRINT_LINK_TTL_MS).toBe(600_000);
    expect(lu(600_000)).toMatchObject({ org: "o1", ids: ["e1", "e2"], copies: null });
    expect(lu(600_001)).toBeNull();
    expect(lu(0, `${jeton[0] === "A" ? "B" : "A"}${jeton.slice(1)}`)).toBeNull();
    expect(lu(0, jeton, { ALTAIR_ENCRYPTION_KEY: "cd".repeat(32) })).toBeNull();
  });
  it("expéditeur d'une mercuriale : prouvé pour son domaine, jamais pour un autre", () => {
    const de = "Prix <tarifs@fournisseur.test>";
    const prouve = (resultat: string) => senderAuthenticated(`mx.google.com; ${resultat}`, de);
    expect(prouve("dmarc=pass (p=REJECT) header.from=fournisseur.test")).toBe(true);
    expect(prouve("dmarc=pass header.from=pirate.test")).toBe(false);
    expect(prouve("dmarc=fail header.from=fournisseur.test")).toBe(false);
    // Un contrôle ne se lit qu'avec son propre champ : « header.from » ne prouve rien pour SPF ni DKIM.
    expect(prouve("spf=pass header.from=fournisseur.test smtp.mailfrom=pirate.test")).toBe(false);
    expect(prouve("dkim=pass header.from=fournisseur.test header.d=pirate.test")).toBe(false);
    expect(prouve("dkim=pass header.d=fournisseur.test")).toBe(true);
    expect(prouve("spf=pass smtp.mailfrom=envoi@fournisseur.test")).toBe(true);
  });
  it("page de bulletin à regarder : une suite ou un doute, rien d'autre", () => {
    expect(["suite", "verifier", "nir", "nom", ""].map(needsCheck)).toEqual([true, true, false, false, false]);
  });
});

describe("contrats", () => {
  const cdi = (since: string, category = "employe"): EndingContract => ({
    kind: "cdi",
    category,
    startDate: since,
    endDate: null,
    since,
  });
  it("préavis d'un cadre : 1 mois avant six mois, 3 mois ensuite", () => {
    const p = (since: string) => noticePeriod("licenciement", cdi(since, "cadre"), "2026-12-01")?.label;
    expect([p("2026-10-01"), p("2026-01-01"), p("2020-01-01")]).toEqual(["1 mois", "3 mois", "3 mois"]);
  });
  it("la dispense de préavis n'est rappelée que pour une démission", () => {
    const h = (reason: string) => endReasonHint(reason, cdi("2020-01-01"), "2026-12-01");
    expect(h("demission")).toContain("Une dispense accordée");
    expect(h("retraite")).not.toContain("dispense");
  });
  it("CDD rompu pour un CDI : un jour par semaine entière du contrat", () => {
    const cdd = { ...cdi("2026-11-02"), kind: "cdd", endDate: "2026-12-20" };
    // Du 2 novembre au 20 décembre : 49 jours, soit 7 semaines entières.
    expect(endReasonHint("demission", cdd, "2026-12-01")).toContain(
      "Préavis : 7 jours ouvrés, donc dernier jour vers le 10/12/2026",
    );
  });
  it("nature écrite sur la déclaration d'embauche", () => {
    expect(["cdi", "cdd", "extra", "saisonnier", "apprentissage"].map((k) => dpaeContractNature(k).label)).toEqual([
      "Contrat à durée indéterminée (CDI)",
      "Contrat à durée déterminée (CDD)",
      "Contrat à durée déterminée d'usage (extra)",
      "Contrat à durée déterminée saisonnier",
      "Contrat d'apprentissage (à durée déterminée)",
    ]);
  });
  it("avenant : un seul des deux salaires écrits change, la rémunération est dite", () => {
    const c = {
      kind: "cdi",
      position: "Serveuse",
      category: "employe",
      weeklyHours: "35",
      hourlyRateGross: "13",
      monthlyGross: null,
      startDate: "2026-01-01",
    } as never;
    const lignes = (o: object) => amendmentChanges(c, { ...(c as object), ...o } as never).join(" ");
    expect(lignes({})).toBe("");
    expect(lignes({ hourlyRateGross: "14" })).toContain("Rémunération : 14,00");
  });
  it("stage : heures de présence, gratification absente ou trop basse", () => {
    // Du lundi 2 au vendredi 13 novembre : dix jours ouvrés, deux semaines de 35 h.
    expect([presenceHours("2026-11-02", "2026-11-13", "35"), presenceHours("2026-11-02", "2026-11-13", "0")]).toEqual([
      70,
      null,
    ]);
    expect(presenceHours("2026-11-02", "2026-11-13", "0.5")).toBe(1);
    const avis = (hourlyRateGross: string | null) =>
      internshipWarnings(
        { startDate: "2026-02-02", endDate: "2026-06-30", weeklyHours: "35", hourlyRateGross, monthlyGross: null },
        "2026-03-01",
        true,
      ).join(" ");
    expect(avis(null)).toContain("sans gratification notée");
    expect(avis("1")).toContain("sous le minimum");
    expect(avis("9")).toBe("");
  });
});

describe("planning et départ", () => {
  it("service de nuit : en cours jusqu'à son heure de fin, y compris sur 24 heures", () => {
    const s = (startTime: string, endTime: string, date = "2026-11-09") => [{ date, startTime, endTime }];
    const vu = (l: ReturnType<typeof s>, h: string) => runningNightShift(l, "2026-11-10", h) !== null;
    expect([vu(s("18:30", "02:00"), "01:59"), vu(s("18:30", "02:00"), "02:00")]).toEqual([true, false]);
    expect([vu(s("08:00", "16:00"), "00:10"), vu(s("18:30", "02:00", "2026-11-10"), "00:10")]).toEqual([false, false]);
    expect(vu(s("07:00", "07:00"), "06:00")).toBe(true);
  });
  it("heures proposées : pause pointée d'une minute reprise, sinon la pause prévue", () => {
    const at = (h: string) => new Date(`2026-11-10T${h}:00Z`);
    const prevu = { startTime: "10:00", endTime: "15:00", breakMinutes: 30 } as never;
    const reel = (breakMinutes: number) =>
      suggestReal(prevu, [
        {
          start: at("09:00"),
          end: at("14:00"),
          breakMinutes,
          workedMinutes: 300 - breakMinutes,
          openBreak: false,
          breaks: [],
        },
      ]);
    expect(reel(1)).toMatchObject({ start: "10:00", end: "15:00", breakMinutes: 1, breakClocked: true });
    expect(reel(0)).toMatchObject({ breakMinutes: 30, breakClocked: false });
  });
  it("départ : chaque compteur restant est dit, même une minute", () => {
    const x = { cp: { days: "12.50", toConfirm: false }, restMin: 1, holidayHalves: 4, holidayUnknown: 0 };
    expect(exitLeftText(x)).toMatch(/congés restants, .* de repos compensateur, 2 jours de férié/);
    expect(exitLeftText({ ...x, cp: null, restMin: 0, holidayHalves: 0 })).toBe("");
  });
  it("annuler : un shift ajouté seul, ou retiré seul, se retient", () => {
    const shift = { id: "s1", date: "2026-11-10" } as never;
    const avec = new Map([["s1", shift]]),
      sans = new Map<string, never>();
    const change = (before: Map<string, never>, now: Map<string, never>) =>
      changeSince({ before, shown: "e", until: 10 } as never, "e", now as never, 1);
    expect(change(sans, avec)).toEqual({ before: [], after: [shift] });
    expect(change(avec, sans)).toEqual({ before: [shift], after: [] });
    expect(change(avec, avec)).toBeNull();
  });
});

describe("achats et finance", () => {
  it("contrôle d'une livraison : facturé en trop, livré juste, livré en moins", () => {
    const c = (received: string, invoiced: string) => {
      const r = receptionLineControl({ ordered: "10", received, invoiced, tolerancePct: "0" });
      return [r.status, r.creditSuggestions.erreurQuantite.toFixed(), r.creditSuggestions.manquant.toFixed()];
    };
    expect([c("10", "12"), c("10", "10"), c("8", "8"), c("8", "10")]).toEqual([
      ["ecart", "2", "0"],
      ["ok", "0", "0"],
      ["ecart", "0", "2"],
      ["ecart", "2", "0"],
    ]);
  });
  it("prix reçu trois fois plus haut ou plus bas : question, même sous un euro", () => {
    const q = (orderedPrice: string, receivedPrice: string) =>
      receptionDoubt([{ name: "Citron", unit: "kg", ordered: "10", received: "10", orderedPrice, receivedPrice }]);
    expect(q("0.30", "0.90")).toContain("Citron");
    expect(q("0.90", "0.30")).toContain("Citron");
    expect([q("0.30", "0.89"), q("0", "5"), q("5", "0")]).toEqual([null, null, null]);
  });
  it("frais de livraison : paliers à partir d'un petit montant, pourcentage à deux décimales", () => {
    const f = (o: object) =>
      feeText({
        deliveryFeeMode: "tiers",
        deliveryFeeFixed: null,
        deliveryFeePercent: null,
        deliveryFeeTiers: null,
        ...o,
      });
    const paliers = (from: string) => ({ deliveryFeeTiers: [{ from, fee: "5" }] });
    expect(f(paliers("0"))).toBe("5\u00a0€ par livraison");
    expect(f(paliers("1"))).toMatch(/^de 0\s€ à 5\s€ selon le montant$/);
    expect(f({ deliveryFeeMode: "percent", deliveryFeePercent: "0.012345" })).toBe("1,23 % de la commande");
  });
  it("deux loyers au même tiers : la facture la plus proche de l'opération", () => {
    const facture = (ref: string, dueDate: string) =>
      ({
        ref,
        number: null,
        thirdParty: "Bailleur Fictif",
        label: null,
        date: dueDate,
        dueDate,
        amount: "1000.00",
        kind: "supplier",
      }) as never;
    const choix = (a: string, b: string) =>
      matchTransaction(
        { amount: "-1000.00", date: "2026-11-10", label: "VIR", category: null },
        [facture("a", a), facture("b", b)],
        [],
        new Set(),
      );
    expect(choix("2026-10-01", "2026-11-01")).toMatchObject({ kind: "invoice", invoice: { ref: "b" } });
    expect(choix("2026-11-01", "2026-10-01")).toMatchObject({ kind: "invoice", invoice: { ref: "a" } });
  });
  it("heures complémentaires partagées entre deux restaurants : le total suit ses deux parts", () => {
    const semaine = { complementary: 90, comp10: 60, comp25: 30, ot10: 0, ot20: 0, ot50: 0 };
    expect(shareOfSplit(semaine, 60, 120)).toEqual({ ...semaine, complementary: 45, comp10: 30, comp25: 15 });
    expect(shareOfSplit(semaine, 120, 120)).toBe(semaine);
  });
  it("contrat de 35 h, puis de 39 h : majorations à partir de 35 h", () => {
    const pct = (contrat: number) => premiumSegments(2040, 2400, contrat).map((s) => [s.minutes, s.pct, s.extra]);
    expect(pct(2100)).toEqual([
      [60, "0", false],
      [240, "10", true],
      [60, "20", true],
    ]);
    expect(pct(2340)).toEqual([
      [60, "0", false],
      [240, "10", false],
      [60, "20", true],
    ]);
  });
  it("dotation d'un bien : durée d'un mois acceptée, durée nulle ou montant nul écartés", () => {
    const d = (amountHt: string | null, usefulLifeMonths: number | null) =>
      depreciationExpenses(
        [{ id: "x", establishmentId: "e", acquiredOn: "2026-11-01", amountHt, usefulLifeMonths, disposedOn: null }],
        { from: "2026-11-01", to: "2026-11-30" },
      ).map((x) => [x.periodStart, x.periodEnd, Number(x.amountHt)]);
    expect(d("300", 1)).toEqual([["2026-11-01", "2026-11-30", 300]]);
    expect([d("300", 0), d("0", 1), d(null, 1), d("300", null)]).toEqual([[], [], [], []]);
  });
});

describe("hygiène", () => {
  it("contrat du dératiseur : un conseil différent pour chaque situation", () => {
    const c = (cas: "absent" | "bientot" | "echu", gere = true) => conseilContrat(cas, "dératiseur", gere);
    expect(c("absent")).toMatch(/^Ajoutez le contrat/);
    expect(c("bientot")).toMatch(/^Appelez votre dératiseur/);
    expect(c("echu")).toMatch(/^Renouvelez-le/);
    expect(new Set([c("absent", false), c("bientot", false)]).size).toBe(2);
  });
  it("personnel : règles signées = équipe moins ceux qui doivent encore signer", () => {
    const p = (employeeId: string, signedVersion: string | null) => ({
      employeeId,
      name: employeeId,
      training: null,
      signedVersion,
    });
    const s = personnelStatus(
      [p("a", "v2"), p("b", "v2"), p("c", "v1"), p("d", null)] as never,
      "2026-11-10",
      "v2" as never,
    );
    expect([s.signed, s.toSign.map((x) => [x.employeeId, x.resign])]).toEqual([
      2,
      [
        ["c", true],
        ["d", false],
      ],
    ]);
  });
  it("recherche sur l'accueil : un groupe sans résultat disparaît", () => {
    const groupe = (code: string, label: string) => ({
      code,
      title: code,
      items: [{ href: `/${label}`, label, hint: "", keywords: "" }],
    });
    const g = [groupe("froid", "Frigos"), groupe("menage", "Nettoyage")] as never;
    expect(filterHub(g, "nettoyage", "tout" as never).map((x) => x.code)).toEqual(["menage"]);
    expect(filterHub(g, "inconnu", "tout" as never)).toEqual([]);
  });
});
