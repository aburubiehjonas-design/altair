import { describe, expect, it } from "vitest";
import {
  habitualOutflows,
  plannedOver,
  readUntil,
  upcomingPurchases,
  type HabitualFlow,
  type PastTx,
  type PlannedOutflow,
} from "@/lib/bank/habitual";

/** Tour 160 : bornes des sorties habituelles, montants et dates calculés à la main. */
const tx = (date: string, amount: string, category: string): PastTx => ({ date, amount, category, invoiced: false });
const lu = (date: string) => tx(date, "10.00", "ventes_cb");
const loyer = (date: string, montant = "1000.00") => tx(date, `-${montant}`, "loyer");
const energie = (date: string, montant = "100.00") => tx(date, `-${montant}`, "energie");
const DEBUT = lu("2026-09-01");
const prevu = (txs: PastTx[], today: string, end: string) =>
  habitualOutflows(txs, today, end, new Set()).map((f) => [f.date, f.amount]);

describe("jusqu'où la banque est lue", () => {
  it("quatre jours sans rien : fermeture ; de 5 à 31 : relevé en retard ; au-delà on ne remonte pas", () => {
    expect(readUntil(["2026-11-30"], "2026-12-05")).toBe("2026-12-05");
    expect(readUntil(["2026-11-29"], "2026-12-05")).toBe("2026-11-30");
    expect(readUntil(["2026-11-03"], "2026-12-05")).toBe("2026-11-04");
    expect(readUntil(["2026-11-02"], "2026-12-05")).toBe("2026-12-05");
  });
});

describe("loyer payé en avance", () => {
  const novembre = (premier: PastTx, second: PastTx) =>
    prevu([DEBUT, { ...premier, date: "2026-10-05" }, premier, second], "2026-12-10", "2026-12-31");
  it("même loyer à 5 % près : le second de novembre est celui de décembre", () => {
    expect(novembre(loyer("2026-11-05", "950.00"), loyer("2026-11-30"))).toEqual([]);
    expect(novembre(loyer("2026-11-05", "1050.00"), loyer("2026-11-30"))).toEqual([]);
    expect(novembre(loyer("2026-11-05", "949.99"), loyer("2026-11-30"))).toHaveLength(2);
    expect(novembre(loyer("2026-11-05", "1050.01"), loyer("2026-11-30"))).toHaveLength(2);
  });
  it("à partir du 25 et au moins 14 jours après le premier", () => {
    expect(novembre(loyer("2026-11-11"), loyer("2026-11-25"))).toEqual([]);
    expect(novembre(loyer("2026-11-12"), loyer("2026-11-25"))).not.toEqual([]);
  });
  it("un loyer en deux fois le 1er et le 15 reste deux échéances", () => {
    const deux = ["2026-10-01", "2026-10-15", "2026-11-01", "2026-11-15"].map((d) => loyer(d, "500.00"));
    expect(prevu([DEBUT, ...deux], "2026-12-01", "2026-12-31")).toEqual([
      ["2026-12-01", "-500.00"],
      ["2026-12-15", "-500.00"],
    ]);
  });
  it("deux factures d'énergie par mois ne sont pas une avance", () => {
    const deux = ["2026-10-05", "2026-10-28", "2026-11-05", "2026-11-28"].map((d) => energie(d));
    expect(prevu([DEBUT, ...deux], "2026-12-03", "2026-12-31")).toEqual([
      ["2026-12-05", "-100.00"],
      ["2026-12-28", "-100.00"],
    ]);
  });
  it("une place de parking à 100 € à côté du loyer ne trompe pas", () => {
    const parking = [loyer("2026-10-01", "100.00"), loyer("2026-11-01", "100.00")];
    const avance = [loyer("2026-10-05"), loyer("2026-11-05"), loyer("2026-11-30")];
    expect(prevu([DEBUT, ...parking, ...avance], "2026-12-10", "2026-12-31")).toEqual([]);
    // Loyer payé le 28 : rien d'avance. Les 100 € (9 % du mois) rejoignent la grosse échéance.
    const le28 = [loyer("2026-10-28"), loyer("2026-11-28")];
    expect(prevu([DEBUT, ...parking, ...le28], "2026-12-02", "2026-12-31")).toEqual([["2026-12-28", "-1100.00"]]);
  });
  it("décembre payé avant le 25 : le second de novembre était un rattrapage", () => {
    const base = [DEBUT, loyer("2026-10-05"), loyer("2026-11-05"), loyer("2026-11-30")];
    // Novembre 2 000 €, octobre 1 000 € : 1 500 € par mois ; décembre a reçu 1 000 €, il reste 500 €.
    expect(prevu([...base, loyer("2026-12-05")], "2026-12-10", "2026-12-31")).toEqual([["2026-12-30", "-500.00"]]);
    expect(prevu([...base, loyer("2026-12-24")], "2026-12-28", "2026-12-31")).toEqual([["2026-12-30", "-500.00"]]);
    expect(prevu([...base, loyer("2026-12-25")], "2026-12-28", "2026-12-31")).toEqual([]);
  });
});

describe("échéances du mois", () => {
  const deuxMois = (a: [string, string], b: [string, string]) =>
    ["2026-10", "2026-11"].flatMap((m) => [energie(`${m}-${a[0]}`, a[1]), energie(`${m}-${b[0]}`, b[1])]);
  it("un paiement de 15 % du mois garde sa ligne", () => {
    const txs = [DEBUT, ...deuxMois(["05", "850.00"], ["20", "150.00"])];
    expect(prevu(txs, "2026-12-01", "2026-12-31")).toEqual([
      ["2026-12-05", "-850.00"],
      ["2026-12-20", "-150.00"],
    ]);
  });
  it("le centime qui ne se partage pas : le total du mois reste exact", () => {
    const txs = [DEBUT, energie("2026-10-05", "1000.02")];
    txs.push(energie("2026-11-05", "500.00"), energie("2026-11-20", "500.00"));
    // Moyenne 1 000,01 € : 500,005 arrondi à 500,01 pour l'une, le reste pour la première des deux.
    expect(prevu(txs, "2026-12-01", "2026-12-31")).toEqual([
      ["2026-12-05", "-500.00"],
      ["2026-12-20", "-500.01"],
    ]);
  });
  it("mois en cours payé à 80 % : réglé ; en dessous, le reste va aux dernières échéances", () => {
    const une = [DEBUT, energie("2026-10-05"), energie("2026-11-05")];
    expect(prevu([...une, energie("2026-12-05", "80.00")], "2026-12-10", "2026-12-31")).toEqual([]);
    expect(prevu([...une, energie("2026-12-05", "79.99")], "2026-12-10", "2026-12-31")).toEqual([
      ["2026-12-10", "-20.01"],
    ]);
    const deux = [DEBUT, ...deuxMois(["05", "500.00"], ["20", "500.00"])];
    // 420 € payés : il manque 80 €, moins de 20 % de l'échéance, ils rejoignent la suivante.
    expect(prevu([...deux, energie("2026-12-05", "420.00")], "2026-12-08", "2026-12-31")).toEqual([
      ["2026-12-20", "-580.00"],
    ]);
    // 400 € payés : il manque juste 20 %, comptés dès aujourd'hui.
    expect(prevu([...deux, energie("2026-12-05", "400.00")], "2026-12-08", "2026-12-31")).toEqual([
      ["2026-12-08", "-100.00"],
      ["2026-12-20", "-500.00"],
    ]);
  });
  it("payé aujourd'hui : réglé ; salaire versé le 8 : celui du mois même", () => {
    const energies = ["2026-10-10", "2026-11-10", "2026-12-10"].map((d) => energie(d));
    expect(prevu([DEBUT, ...energies], "2026-12-10", "2026-12-31")).toEqual([]);
    const salaires = ["2026-10-08", "2026-11-08"].map((d) => tx(d, "-1000.00", "salaires"));
    expect(prevu([DEBUT, ...salaires], "2026-12-20", "2026-12-31")).toEqual([["2026-12-20", "-1000.00"]]);
  });
  it("échéance du jour : pas en retard ; de la veille : en retard", () => {
    const txs = [DEBUT, energie("2026-10-10"), energie("2026-11-10")];
    const ligne = { amount: "-100.00", category: "energie" };
    const [jour] = habitualOutflows(txs, "2026-12-10", "2026-12-31", new Set());
    expect(jour).toEqual({ ...ligne, date: "2026-12-10", label: jour!.label });
    const [retard] = habitualOutflows(txs, "2026-12-11", "2026-12-31", new Set());
    expect(retard).toEqual({ ...ligne, date: "2026-12-11", label: jour!.label, late: true });
  });
  it("horizon qui s'arrête le jour même de l'échéance : comptée", () => {
    expect(prevu([DEBUT, loyer("2026-10-01"), loyer("2026-11-01")], "2026-12-20", "2027-01-01")).toEqual([
      ["2026-12-20", "-1000.00"],
      ["2027-01-01", "-1000.00"],
    ]);
  });
});

describe("mois lus en partie", () => {
  it("un mois lu à partir du 5 compte, à partir du 6 non", () => {
    const txs = [energie("2026-10-10"), energie("2026-11-10")];
    expect(prevu([lu("2026-10-05"), ...txs], "2026-12-01", "2026-12-31")).toEqual([["2026-12-10", "-100.00"]]);
    expect(prevu([lu("2026-10-06"), ...txs], "2026-12-01", "2026-12-31")).toEqual([]);
  });
  it("novembre lu jusqu'au 30 sans la sortie : arrêtée ; jusqu'au 29 : encore attendue", () => {
    const txs = [DEBUT, energie("2026-09-05"), energie("2026-10-05")];
    expect(prevu([...txs, lu("2026-11-30")], "2026-12-02", "2026-12-31")).toEqual([]);
    expect(prevu([...txs, lu("2026-11-29")], "2026-12-02", "2026-12-31")).toEqual([
      ["2026-12-02", "-100.00"],
      ["2026-12-05", "-100.00"],
    ]);
  });
  it("sept jours de retard : l'échéance passée est due aujourd'hui ; huit : plus", () => {
    const txs = [DEBUT, energie("2026-09-05"), energie("2026-10-05"), lu("2026-11-25")];
    expect(prevu(txs, "2026-12-02", "2026-12-04")).toEqual([["2026-12-02", "-100.00"]]);
    expect(prevu(txs, "2026-12-03", "2026-12-04")).toEqual([]);
  });
  it("80 % du mois déjà vus : ce mois sert de repère", () => {
    const txs = [DEBUT, energie("2026-09-05"), energie("2026-10-05"), energie("2026-11-05", "80.00"), lu("2026-11-20")];
    expect(prevu(txs, "2026-12-02", "2026-12-31")).toEqual([["2026-12-05", "-90.00"]]);
  });
});

describe("sorties trimestrielles", () => {
  const txs = [lu("2026-06-01"), loyer("2026-07-01", "9000.00"), loyer("2026-10-01", "9300.00")];
  it("cinq échéances au plus, tous les trois mois", () => {
    const dates = prevu(txs, "2026-12-20", "2028-12-31").map(([d]) => d);
    expect(dates).toEqual(["2027-01-01", "2027-04-01", "2027-07-01", "2027-10-01", "2028-01-01"]);
  });
  it("le jour de l'échéance : prévue, pas en retard, même si l'horizon s'arrête là", () => {
    const f = habitualOutflows(txs, "2027-01-01", "2027-01-01", new Set());
    expect(f).toEqual([{ date: "2027-01-01", amount: "-9300.00", category: "loyer", label: f[0]!.label }]);
  });
  it("banque lue 31 jours après l'échéance sans la voir : arrêtée ; 30 jours : en retard", () => {
    expect(prevu([...txs, lu("2027-02-01")], "2027-02-05", "2027-02-28")).toEqual([]);
    expect(prevu([...txs, lu("2027-01-31")], "2027-02-05", "2027-02-28")).toEqual([["2027-02-05", "-9300.00"]]);
  });
  it("une facture d'énergie tous les trois mois n'est pas prolongée", () => {
    expect(prevu([lu("2026-06-01"), energie("2026-07-01"), energie("2026-10-01")], "2026-12-20", "2027-01-31")).toEqual(
      [],
    );
  });
});

describe("flux prévus et habitudes", () => {
  const flux = (category: string | null, amount: string, startDate: string, recurrence = "once"): PlannedOutflow => ({
    category,
    amount,
    startDate,
    recurrence,
    endDate: null,
  });
  const habitude = (category: HabitualFlow["category"], date: string, amount: string, late?: true): HabitualFlow => ({
    category,
    date,
    amount,
    label: "",
    ...(late && { late }),
  });
  const sur = (...plans: PlannedOutflow[]) => plannedOver(plans, "2026-12-10", "2027-12-31");

  it("seules les sorties datées et rangées comptent", () => {
    const p = sur(
      flux("loyer", "1000.00", "2026-12-20"),
      flux("energie", "-100.00", "2026-11-20"),
      flux(null, "-1.00", "2026-12-20"),
    );
    expect(p.categories).toEqual(new Set());
    expect(sur(flux("energie", "-100.00", "2026-12-20")).categories).toEqual(new Set(["energie"]));
  });
  it("un flux qui revient dès ce mois-ci remplace l'habitude tout de suite, dès janvier plus tard", () => {
    expect(sur(flux("loyer", "-1000.00", "2026-12-20", "monthly")).replaced).toEqual(new Set(["loyer"]));
    expect(sur(flux("loyer", "-1000.00", "2027-01-05", "monthly")).replaced).toEqual(new Set());
  });
  it("aucune habitude ce mois-là : rien à dire", () => {
    const p = sur(flux("loyer", "-1000.00", "2026-12-20"));
    const janvier = habitude("loyer", "2027-01-05", "-1000.00");
    expect(p.keep([janvier])).toEqual([janvier]);
    expect(p.notes).toEqual([]);
  });
  it("80 % du montant habituel suffit à le remplacer, un centime de moins non", () => {
    const h = [habitude("loyer", "2026-12-15", "-1000.00")];
    expect(sur(flux("loyer", "-800.00", "2026-12-15")).keep(h)).toEqual([]);
    expect(sur(flux("loyer", "-799.99", "2026-12-15")).keep(h)).toEqual(h);
  });
  it("acompte et solde : un flux de l'acompte à 20 % près ne remplace que lui", () => {
    const acompte = habitude("salaires", "2026-12-15", "-400.00");
    const solde = habitude("salaires", "2026-12-28", "-1600.00");
    const garde = (montant: string) => sur(flux("salaires", montant, "2026-12-15")).keep([acompte, solde]);
    expect(garde("-320.00")).toEqual([solde]);
    expect(garde("-480.00")).toEqual([solde]);
    expect(garde("-319.99")).toEqual([acompte, solde]);
    expect(garde("-480.01")).toEqual([acompte, solde]);
  });
  it("le message dit ce qui n'a pas encore été vu en banque, et se tait si les deux sont saisis", () => {
    const h = [habitude("energie", "2026-12-10", "-500.00", true), habitude("energie", "2026-12-28", "-500.00")];
    const p = sur(flux("energie", "-1000.00", "2026-12-28"));
    expect(p.keep(h)).toEqual([]);
    expect(p.notes[0]).toContain("pas encore vus en banque");
    const conseil = (montant: string) => {
      const q = sur(flux("loyer", montant, "2026-12-15"));
      q.keep([habitude("loyer", "2026-12-15", "-1000.00")]);
      return q.notes[0]!.includes("paiement en plus");
    };
    expect(conseil("-1799.99")).toBe(true);
    expect(conseil("-1800.00")).toBe(false);
  });
  it("à une autre date, un montant à 80 % est signalé comme un doublon possible", () => {
    const notes = (montant: string) => {
      const p = sur(flux("salaires", montant, "2026-12-12"));
      const h = [habitude("salaires", "2026-12-28", "-2000.00")];
      expect(p.keep(h)).toEqual(h);
      return p.notes.length;
    };
    expect(notes("-1600.00")).toBe(1);
    expect(notes("-1599.99")).toBe(0);
  });
  it("même échéance à sept jours près, ou sortie en retard sans date", () => {
    const h = [habitude("salaires", "2026-12-28", "-2000.00")];
    expect(sur(flux("salaires", "-2000.00", "2026-12-21")).keep(h)).toEqual([]);
    expect(sur(flux("salaires", "-2000.00", "2026-12-20")).keep(h)).toEqual(h);
    const retard = [habitude("energie", "2026-12-10", "-500.00", true)];
    expect(sur(flux("energie", "-500.00", "2026-12-28")).keep(retard)).toEqual([]);
    // Une seule des deux échéances ressemble au flux : le doublon possible est dit.
    const p = sur(flux("salaires", "-400.00", "2026-12-21"));
    const deux = [habitude("salaires", "2026-12-12", "-400.00"), habitude("salaires", "2026-12-31", "-1600.00")];
    expect(p.keep(deux)).toEqual(deux);
    expect(p.notes).toHaveLength(1);
  });
  it("un flux qui revient à partir de janvier laisse décembre et remplace janvier", () => {
    const [decembre, janvier] = ["2026-12-15", "2027-01-15"].map((d) => habitude("loyer", d, "-1000.00"));
    expect(sur(flux("loyer", "-900.00", "2027-01-05", "monthly")).keep([decembre!, janvier!])).toEqual([decembre]);
  });
  it("flux qui revient bien plus petit que l'habitude : comparé sur janvier, février et mars entiers", () => {
    const h = ["2027-01-01", "2027-02-15", "2027-03-31"].map((d) => habitude("loyer", d, "-1000.00"));
    const autour = [habitude("loyer", "2026-12-31", "-900.00"), habitude("loyer", "2027-04-01", "-900.00")];
    const dit = (montant: string, until = "2027-03-31") =>
      sur(
        flux("loyer", montant, "2026-12-05", "monthly"),
        flux("loyer", "-900.00", "2027-02-10"),
        flux("energie", "-900.00", "2026-12-05", "monthly"),
      )
        .smaller([...h, ...autour], until)
        .map((x) => x.replace(/\s/g, " "))
        .filter((x) => x.startsWith("Loyer"));
    expect(dit("-500.00")).toHaveLength(1);
    expect(dit("-500.00")[0]).toContain("500,00 € par mois saisis dans Flux prévus remplacent 1 000,00 € habituels");
    expect(dit("-800.00")).toEqual([]);
    expect(dit("-500.00", "2027-03-30")).toEqual([]);
  });
});

describe("achats à venir : semaines comptées", () => {
  const achat = (date: string, montant = "700.00") => tx(date, `-${montant}`, "fournisseurs");
  // Huit lundis avant le lundi 30 novembre 2026.
  const huit = ["10-05", "10-12", "10-19", "10-26", "11-02", "11-09", "11-16", "11-23"].map((d) => achat(`2026-${d}`));
  const LU = lu("2026-11-29");
  const calcul = (txs: PastTx[], end: string, known: { date: string; amount: string }[] = []) =>
    upcomingPurchases(txs, known, "2026-11-30", end);
  it("ni un vieil achat ni celui d'aujourd'hui ne changent le rythme", () => {
    const attendu = { weekly: "700.00", weeks: 8 };
    expect(calcul([...huit, LU, achat("2026-08-20", "5600.00")], "2026-12-06")).toMatchObject(attendu);
    expect(calcul([...huit, LU, achat("2026-11-30", "5600.00")], "2026-12-06")).toMatchObject(attendu);
  });
  it("30 jours lus font quatre semaines entières ; aucun achat : pas d'estimation", () => {
    const quatre = calcul([lu("2026-10-31"), ...huit.slice(4), LU], "2026-12-06");
    expect(quatre).toMatchObject({ weekly: "700.00", weeks: 4 });
    expect(calcul([lu("2026-10-31"), LU], "2026-12-06")).toBeNull();
  });
  it("un seul jour, une semaine et un jour, facture due le dernier jour de la semaine", () => {
    const lignes = (end: string, known: { date: string; amount: string }[] = []) =>
      calcul([...huit, LU], end, known)!.flows.map((f) => [f.date, f.amount]);
    expect(lignes("2026-11-30")).toEqual([["2026-11-30", "-100.00"]]);
    expect(lignes("2026-12-07")).toEqual([
      ["2026-12-03", "-700.00"],
      ["2026-12-07", "-100.00"],
    ]);
    expect(lignes("2026-12-06", [{ date: "2026-12-06", amount: "300.00" }])).toEqual([["2026-12-03", "-400.00"]]);
  });
});
