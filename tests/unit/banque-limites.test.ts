/** Relevé de banque et sorties habituelles, juste à la limite de chaque règle (C12-319). */
import { describe, expect, it } from "vitest";
import {
  habitualOutflows,
  plannedOver,
  readUntil,
  upcomingPurchases,
  type HabitualFlow,
  type PastTx,
} from "@/lib/bank/habitual";
import {
  MAX_STATEMENT_ROWS,
  parseAmount,
  parseBankDate,
  parseCsvStatement,
  parseOfxStatement,
  parseStatement,
  sha256,
} from "@/lib/bank/statement";

const csv = (...lignes: string[]) => parseCsvStatement(lignes.join("\n"));
const montants = (r: ReturnType<typeof csv>) => r.rows.map((x) => Number(x.amount));

describe("montants et dates du relevé", () => {
  it("parenthèses et signe à la fin : aucun chiffre perdu", () => {
    expect(Number(parseAmount("(12,34)"))).toBe(-12.34);
    expect(Number(parseAmount("12,34-"))).toBe(-12.34);
    expect(Number(parseAmount("+12,30"))).toBe(12.3);
    expect(Number(parseAmount("1.234,56"))).toBe(1234.56);
    expect(Number(parseAmount("1,234.56"))).toBe(1234.56);
  });
  it("jour inexistant refusé, jour, mois et année vérifiés", () => {
    expect(parseBankDate("29/02/2028")).toBe("2028-02-29");
    for (const faux of ["29/02/2027", "31/04/2027", "01/13/2027", "00/01/2027"])
      expect(() => parseBankDate(faux)).toThrow("inexistante");
  });
});

describe("relevé CSV", () => {
  it("colonne Sens : débit en sortie, crédit en entrée, autre chose refusé", () => {
    const r = csv(
      "Date;Libellé;Montant;Sens",
      "01/12/2026;A;10,00;D",
      "02/12/2026;B;11,00;Débit",
      "03/12/2026;C;12,00;-",
      "04/12/2026;D;-13,00;débit",
      "05/12/2026;E;14,00;C",
      "06/12/2026;F;15,00;Crédit",
      "07/12/2026;G;16,00;+",
      "08/12/2026;H;17,00;X",
    );
    expect(montants(r)).toEqual([-10, -11, -12, -13, 14, 15, 16]);
    expect(r.errors.map((e) => e.line)).toEqual([9]);
  });
  it("en-tête : date, libellé et un montant, débit seul ou crédit seul compris", () => {
    expect(montants(csv("Date;Libellé;Débit", "01/12/2026;Loyer;900,00"))).toEqual([-900]);
    expect(montants(csv("Date;Libellé;Crédit", "01/12/2026;Ventes;900,00"))).toEqual([900]);
    expect(csv("Date;Montant", "01/12/2026;900,00").errors[0]!.message).toContain("En-têtes non reconnus");
    expect(csv("Libellé;Montant", "Loyer;900,00").rows).toEqual([]);
  });
  it("la première colonne compte aussi, date de valeur et solde lus", () => {
    const r = csv("Montant;Solde;Date;Date de valeur;Libellé", "-5,00;95,00;01/12/2026;02/12/2026;Café");
    expect(r.rows[0]).toMatchObject({ bookingDate: "2026-12-01", valueDate: "2026-12-02", label: "Café" });
    expect(Number(r.rows[0]!.amount)).toBe(-5);
    expect(Number(r.rows[0]!.balanceAfter)).toBe(95);
  });
  it("libellé en première colonne, à la suite d'un second, coupé à 300 caractères", () => {
    const r = csv("Libellé;Date;Montant;Libellé", `Loyer;01/12/2026;-5,00;${"x".repeat(400)}`);
    expect(r.rows[0]!.label).toBe(`Loyer · ${"x".repeat(292)}`);
    expect([r.periodFrom, r.periodTo]).toEqual(["2026-12-01", "2026-12-01"]);
  });
  it("période : du premier au dernier jour, même dans le désordre", () => {
    const r = csv("Date;Libellé;Montant", "05/12/2026;B;1,00", "01/12/2026;A;1,00", "03/12/2026;C;1,00");
    expect([r.periodFrom, r.periodTo]).toEqual(["2026-12-01", "2026-12-05"]);
  });
  it("empreinte d'une ligne : la même qu'aux imports passés, sinon tout serait compté deux fois", () => {
    const r = csv("Date;Libellé;Montant", "01/12/2026;Café Noir;-5,00", "01/12/2026;Café Noir;-5,00");
    const cle = `2026-12-01|${r.rows[0]!.amount}|café noir`;
    expect(r.rows.map((x) => x.rowHash)).toEqual([sha256(`${cle}|1`), sha256(`${cle}|2`)]);
  });
  it("trop de lignes : refusé, juste au-dessus de la limite seulement", () => {
    const lignes = (n: number) =>
      ["Date;Libellé;Montant", ...Array.from({ length: n }, () => "01/12/2026;Café;-5,00")].join("\n");
    expect(parseCsvStatement(lignes(MAX_STATEMENT_ROWS)).errors).toEqual([]);
    expect(parseCsvStatement(lignes(MAX_STATEMENT_ROWS + 1)).errors[0]!.message).toContain("découpez le relevé");
    // Lignes vides : la lecture s'arrête avant la fin du fichier, le relevé ne passe pas pour complet.
    const creux = `Date;Libellé;Montant\n01/12/2026;Café;-5,00\n${"\n".repeat(3 * MAX_STATEMENT_ROWS)}`;
    expect(parseCsvStatement(creux).errors[0]!.message).toContain("découpez le relevé");
  });
  it("une erreur par ligne, 200 au plus", () => {
    const r = csv("Date;Libellé;Montant", ...Array.from({ length: 250 }, () => "01/12/2026;Café;abc"));
    expect(r.errors).toHaveLength(200);
  });
});

describe("relevé OFX", () => {
  const op = (jour: string, montant: string, id = "", nom = "Café") =>
    `<STMTTRN><DTPOSTED>${jour}<TRNAMT>${montant}${id && `<FITID>${id}`}<NAME>${nom}</STMTTRN>`;
  const ofx = (ops: string, fin = "", compte = "FR7612345") =>
    `<OFX><STMTRS><CURDEF>EUR<ACCTID>${compte}<BANKTRANLIST>${ops}</BANKTRANLIST>${fin}</STMTRS></OFX>`;

  it("identifiant de la banque : empreinte stable, le second emploi du même numéro reste une autre opération", () => {
    const r = parseOfxStatement(ofx(op("20261201", "-5.00", "A1") + op("20261202", "-6.00", "A1")));
    expect(r.rows[0]!.rowHash).toBe(sha256("fitid|A1"));
    expect(r.rows[1]!.rowHash).toBe(r.rows[1]!.altHash);
    expect(r.rows[1]!.rowHash).not.toBe(r.rows[0]!.rowHash);
  });
  it("opération à zéro ignorée ; numéro de la ligne illisible donné", () => {
    const r = parseOfxStatement(ofx(op("20261201", "0.00") + op("20261202", "abc") + op("20261203", "-7.00")));
    expect(r.rows.map((x) => [x.line, x.bookingDate])).toEqual([[3, "2026-12-03"]]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ line: 2 });
    expect(r.errors[0]!.message).toContain("opération 2 :");
    expect([r.periodFrom, r.periodTo]).toEqual(["2026-12-03", "2026-12-03"]);
  });
  it("aucune opération : dit, sans période", () => {
    const r = parseOfxStatement("<OFX></OFX>");
    expect(r.errors[0]!.message).toContain("Aucune opération");
    expect(r.periodFrom).toBeNull();
  });
  it("deux comptes : refusé ; un second compte sans opération ne gêne pas", () => {
    const un = ofx(op("20261201", "-5.00")),
      vide = ofx("", "", "FR7699999");
    expect(parseOfxStatement(un + ofx(op("20261201", "-5.00"), "", "FR7699999")).errors[0]!.message).toContain(
      "mélange 2 comptes",
    );
    expect(parseOfxStatement(un + vide).errors).toEqual([]);
  });
  it("solde de la banque : gardé du dernier jour lu à la fin de la période, ignoré au-delà", () => {
    const solde = (jour: string, fin = "") =>
      parseOfxStatement(
        ofx(op("20261210", "-5.00"), `${fin && `<DTEND>${fin}`}<LEDGERBAL><BALAMT>100.00<DTASOF>${jour}</LEDGERBAL>`),
      ).closing;
    expect(solde("20261210")).toMatchObject({ date: "2026-12-10" });
    expect(solde("20261209")).toBeNull();
    expect(solde("20261211")).toBeNull();
    expect(solde("20261215", "20261215")).toMatchObject({ date: "2026-12-15" });
    expect(solde("20261216", "20261215")).toBeNull();
    expect(parseOfxStatement(ofx(op("20261210", "-5.00"))).closing).toBeNull();
    // Solde sans date, ou date sans montant : aucun contrôle plutôt qu'un contrôle faux.
    for (const incomplet of ["<BALAMT>100.00", "<DTASOF>20261210"])
      expect(parseOfxStatement(ofx(op("20261210", "-5.00"), `<LEDGERBAL>${incomplet}</LEDGERBAL>`)).closing).toBeNull();
  });
  it("format reconnu au nom du fichier ou à son contenu", () => {
    const texte = ofx(op("20261201", "-5.00"));
    expect(parseStatement("releve.qfx", texte).format).toBe("ofx");
    expect(parseStatement("releve.txt", texte).format).toBe("ofx");
    expect(parseStatement("releve.csv", "Date;Libellé;Montant").format).toBe("csv");
  });
});

const tx = (date: string, amount: string, category: string | null = "loyer"): PastTx => ({
  date,
  amount,
  category,
  invoiced: false,
});
const lu = (date: string) => tx(date, "10.00", "ventes_cb");
const sorties = (txs: PastTx[], today: string, end: string) =>
  habitualOutflows(txs, today, end, new Set()).map((f) => [f.date, f.amount]);

describe("sorties habituelles, à la limite", () => {
  it("lecture en retard : de 5 à 31 jours, la moyenne s'arrête au dernier jour lu", () => {
    expect(readUntil(["2026-12-10"], "2026-12-15")).toBe("2026-12-15");
    expect(readUntil(["2026-12-10"], "2026-12-16")).toBe("2026-12-11");
    expect(readUntil(["2026-11-10"], "2026-12-12")).toBe("2026-11-11");
    expect(readUntil(["2026-11-10"], "2026-12-13")).toBe("2026-12-13");
  });

  /** Loyer d'octobre et de novembre, puis un second paiement en novembre : est-ce déjà celui de décembre ? */
  const avance = (premier: string, montant: string, second: string) =>
    sorties(
      [lu("2026-09-01"), tx("2026-10-05", "-1000.00"), tx(premier, montant), tx(second, "-1000.00")],
      "2026-12-03",
      "2026-12-31",
    ).length === 0;
  it("loyer payé en avance : à partir du 25, 14 jours après le premier, à 5 % près", () => {
    expect(avance("2026-11-05", "-1000.00", "2026-11-25")).toBe(true);
    expect(avance("2026-11-05", "-1000.00", "2026-11-24")).toBe(false);
    expect(avance("2026-11-11", "-1000.00", "2026-11-25")).toBe(true);
    expect(avance("2026-11-12", "-1000.00", "2026-11-25")).toBe(false);
    expect(avance("2026-11-05", "-950.00", "2026-11-30")).toBe(true);
    expect(avance("2026-11-05", "-1050.00", "2026-11-30")).toBe(true);
    expect(avance("2026-11-05", "-949.99", "2026-11-30")).toBe(false);
    expect(avance("2026-11-05", "-1050.01", "2026-11-30")).toBe(false);
  });

  it("loyer de janvier payé dès la fin décembre : plus annoncé, ni avant ni après le 1er janvier", () => {
    const prevus = (jour: string, today: string) =>
      sorties(
        [lu("2026-09-01"), ...["2026-10-05", "2026-11-05", "2026-12-05", jour].map((d) => tx(d, "-1000.00"))],
        today,
        "2027-02-10",
      ).map((x) => x[0]);
    expect(prevus("2026-12-30", "2026-12-31")).toEqual(["2027-02-05"]);
    expect(prevus("2026-12-30", "2027-01-02")).toEqual(["2027-02-05"]);
    // Rien payé en avance : janvier et février restent à venir.
    expect(prevus("2026-09-05", "2026-12-31")).toEqual(["2027-01-05", "2027-02-05"]);
  });

  it("mois compté s'il est lu depuis son 5e jour au plus tard", () => {
    const depuis = (jour: string) =>
      sorties([lu(jour), tx("2026-10-20", "-1000.00"), tx("2026-11-20", "-1000.00")], "2026-12-01", "2026-12-31");
    expect(depuis("2026-10-05")).toEqual([["2026-12-20", "-1000.00"]]);
    expect(depuis("2026-10-06")).toEqual([]);
  });

  const deuxFois = (a: string, b: string, paye?: string) =>
    sorties(
      [
        lu("2026-09-01"),
        ...["2026-10", "2026-11"].flatMap((m) => [
          tx(`${m}-05`, a, "charges_sociales"),
          tx(`${m}-20`, b, "charges_sociales"),
        ]),
        ...(paye ? [tx("2026-12-05", paye, "charges_sociales")] : []),
      ],
      "2026-12-10",
      "2026-12-31",
    );
  it("deux échéances par mois : la petite rejoint la grosse sous 15 % du mois", () => {
    expect(deuxFois("-150.00", "-850.00")).toEqual([
      ["2026-12-10", "-150.00"],
      ["2026-12-20", "-850.00"],
    ]);
    expect(deuxFois("-149.00", "-851.00")).toEqual([["2026-12-20", "-1000.00"]]);
  });
  it("mois payé en partie : le reste va aux dernières échéances, jamais perdu", () => {
    expect(deuxFois("-500.00", "-500.00", "-500.00")).toEqual([["2026-12-20", "-500.00"]]);
    expect(deuxFois("-500.00", "-500.00", "-450.00")).toEqual([["2026-12-20", "-550.00"]]);
    expect(deuxFois("-500.00", "-500.00", "-400.00")).toEqual([
      ["2026-12-10", "-100.00"],
      ["2026-12-20", "-500.00"],
    ]);
    // Payé à 80 % : réglé.
    expect(deuxFois("-500.00", "-500.00", "-800.00")).toEqual([]);
    expect(deuxFois("-500.00", "-500.00", "-799.99")).toEqual([["2026-12-20", "-200.01"]]);
  });
  it("échéance d'aujourd'hui : pas encore en retard", () => {
    const base = [lu("2026-09-01"), tx("2026-10-05", "-1000.00"), tx("2026-11-05", "-1000.00")];
    expect(habitualOutflows(base, "2026-12-05", "2026-12-31", new Set())[0]!.late).toBeUndefined();
    expect(habitualOutflows(base, "2026-12-06", "2026-12-31", new Set())[0]).toMatchObject({
      date: "2026-12-06",
      late: true,
    });
  });

  it("relevé arrêté avant la fin du mois : le mois d'avant sert de repère, le retard compte pendant 7 jours", () => {
    const arrete = (dernier: string, today: string) =>
      sorties(
        [lu("2026-08-30"), tx("2026-09-28", "-1000.00"), tx("2026-10-28", "-1000.00"), lu(dernier)],
        today,
        "2026-12-31",
      );
    expect(arrete("2026-11-27", "2026-12-04")).toEqual([
      ["2026-12-04", "-1000.00"],
      ["2026-12-28", "-1000.00"],
    ]);
    expect(arrete("2026-11-27", "2026-12-05")).toEqual([["2026-12-28", "-1000.00"]]);
    // Novembre lu jusqu'au bout sans loyer : il s'est arrêté.
    expect(arrete("2026-11-30", "2026-12-04")).toEqual([]);
  });

  it("trimestriel : arrêté si la banque est lue 31 jours après l'échéance sans la voir, cinq échéances au plus", () => {
    const trimestre = (dernier: string, end: string) =>
      sorties(
        [lu("2026-06-01"), tx("2026-07-05", "-900.00"), tx("2026-10-05", "-900.00"), lu(dernier)],
        "2027-02-05",
        end,
      );
    expect(trimestre("2027-02-05", "2027-04-30")).toEqual([]);
    expect(trimestre("2027-02-04", "2027-04-30")).toEqual([
      ["2027-02-05", "-900.00"],
      ["2027-04-05", "-900.00"],
    ]);
    expect(trimestre("2027-02-04", "2029-12-31")).toHaveLength(5);
  });
});

describe("flux prévus et sorties habituelles, à la limite", () => {
  const flux = (amount: string, startDate: string, recurrence = "once", category = "salaires") => ({
    category,
    amount,
    startDate,
    recurrence,
    endDate: null,
  });
  const habitude = (date: string, amount: string, late?: true): HabitualFlow => ({
    date,
    amount,
    category: "salaires",
    label: "Salaires (habituel)",
    ...(late && { late }),
  });
  const gardes = (plans: Parameters<typeof plannedOver>[0], ...flows: HabitualFlow[]) =>
    plannedOver(plans, "2026-12-10", "2027-04-30")
      .keep(flows)
      .map((f) => f.amount);

  it("un paiement saisi remplace l'habitude à 80 % du montant et à 7 jours près", () => {
    const h = habitude("2026-12-28", "-1000.00");
    expect(gardes([flux("-800.00", "2026-12-28")], h)).toEqual([]);
    expect(gardes([flux("-799.99", "2026-12-28")], h)).toEqual(["-1000.00"]);
    expect(gardes([flux("-1000.00", "2026-12-21")], h)).toEqual([]);
    expect(gardes([flux("-1000.00", "2026-12-20")], h)).toEqual(["-1000.00"]);
    // Déjà en retard : l'échéance n'a plus de date, seul le montant compte.
    expect(gardes([flux("-1000.00", "2026-12-20")], habitude("2026-12-10", "-1000.00", true))).toEqual([]);
  });
  it("salaire et prime saisis ensemble : à 180 % de l'habitude, on ne demande plus d'en ajouter", () => {
    const note = (prime: string) => {
      const p = plannedOver([flux("-1000.00", "2026-12-28"), flux(prime, "2026-12-28")], "2026-12-10", "2027-04-30");
      p.keep([habitude("2026-12-28", "-1000.00")]);
      return p.notes.join(" ");
    };
    expect(note("-800.00")).not.toContain("paiement en plus");
    expect(note("-799.99")).toContain("paiement en plus");
  });
  it("acompte et solde : un flux saisi ne remplace que l'échéance de son montant, à 20 % près", () => {
    const deux = [habitude("2026-12-15", "-300.00"), habitude("2026-12-28", "-1000.00")];
    const reste = (m: string) => gardes([flux(m, "2026-12-15")], ...deux);
    expect(reste("-360.00")).toEqual(["-1000.00"]);
    expect(reste("-240.00")).toEqual(["-1000.00"]);
    expect(reste("-360.01")).toEqual(["-300.00", "-1000.00"]);
    expect(reste("-239.99")).toEqual(["-300.00", "-1000.00"]);
  });
  it("un flux qui revient remplace l'habitude à partir de son premier mois", () => {
    const p = plannedOver([flux("-900.00", "2027-01-28", "monthly")], "2026-12-10", "2027-04-30");
    const flows = [habitude("2026-12-28", "-1000.00"), habitude("2027-01-28", "-1000.00")];
    expect(p.keep(flows).map((f) => f.date)).toEqual(["2026-12-28"]);
    expect([...p.replaced]).toEqual([]);
    expect([...plannedOver([flux("-900.00", "2026-12-28", "monthly")], "2026-12-10", "2027-04-30").replaced]).toEqual([
      "salaires",
    ]);
  });
  it("un flux qui revient bien plus petit que l'habitude est signalé, sous 80 %", () => {
    const habitudes = ["2027-01-28", "2027-02-28", "2027-03-28"].map((d) => habitude(d, "-1000.00"));
    const dit = (m: string, until = "2027-04-30") =>
      plannedOver([flux(m, "2026-12-28", "monthly")], "2026-12-10", "2027-04-30").smaller(habitudes, until);
    expect(dit("-800.00")).toEqual([]);
    expect(dit("-799.00")).toHaveLength(1);
    // Moins de trois mois entiers à comparer : rien n'est affirmé.
    expect(dit("-100.00", "2027-04-07")).toHaveLength(1);
    expect(dit("-100.00", "2027-04-06")).toEqual([]);
  });

  const achats = (jours: string[], known: { date: string; amount: string }[] = [], end = "2026-12-20") =>
    upcomingPurchases(
      jours.map((d) => tx(d, "-700.00", "fournisseurs")),
      known,
      "2026-12-14",
      end,
    );
  it("achats à venir : quatre semaines lues au moins, huit au plus, au prorata des jours", () => {
    const r = achats(["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-13"])!;
    expect(r).toMatchObject({ weeks: 4, weekly: "700.00" });
    expect(r.flows.map((f) => [f.date, f.amount])).toEqual([["2026-12-17", "-700.00"]]);
    expect(achats(["2026-11-17", "2026-11-23", "2026-12-13"])).toBeNull();
    // Le 18 octobre est hors des 56 jours, le 19 en fait partie.
    expect(achats(["2026-10-18", "2026-11-16", "2026-12-13"])!.weeks).toBe(4);
    expect(achats(["2026-10-19", "2026-11-16", "2026-12-13"])!.weeks).toBe(8);
    expect(achats(["2026-11-16", "2026-12-13"], [], "2026-12-15")!.flows).toMatchObject([
      { date: "2026-12-15", amount: "-100.00" },
    ]);
  });
  it("achats à venir : les factures connues jusqu'au dernier jour compris sont déduites", () => {
    const facture = (date: string) =>
      achats(["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-13"], [{ date, amount: "300.00" }])!.flows[0]!.amount;
    expect(facture("2026-12-20")).toBe("-400.00");
    expect(facture("2026-12-21")).toBe("-700.00");
    expect(
      achats(["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-13"], [{ date: "2026-12-14", amount: "700.00" }])!
        .flows,
    ).toEqual([]);
  });
});
