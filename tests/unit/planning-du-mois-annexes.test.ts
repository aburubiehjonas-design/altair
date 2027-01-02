/** Pages « Signatures » et « Règles de paie » du planning du mois : où chaque chose est écrite sur le papier (tour 161). */
import { describe, expect, it } from "vitest";
import type { MonthGridInput, MonthGridRow, MonthGridSignature } from "@/lib/team/planning-month-grille";
import { renderMonthPlanningPdf } from "@/lib/team/planning-month-pdf";
import { chevauchements, horsMarges, lirePlaces, type Mot } from "../aides/pdf-mots";
import { testPng } from "../fixtures/png";

const JOURS = Array.from({ length: 30 }, (_, i) => ({ day: i + 1, weekday: "L", weekend: false, holiday: null }));
const salarie = (n: number, signature?: MonthGridSignature, style = "work"): MonthGridRow => ({
  name: `Fictif Personne${String(n).padStart(2, "0")}`,
  contract: "35h",
  cells: JOURS.map((_, i) => ({ text: i ? "7h" : "", style: i ? "work" : style })),
  hours: "210h",
  workedDays: 29,
  signature,
});
const planning = (rows: MonthGridRow[]): MonthGridInput => ({
  establishment: "Brasserie Fictive",
  monthLabel: "novembre 2026",
  status: "Publié",
  generatedAt: "01/12/2026 à 10:00",
  days: JOURS,
  groups: [{ name: "Salle", rows }],
  totalHours: "210h",
});
const signe = (periodes = 1, png: Uint8Array | null = null): MonthGridSignature => ({
  status: "signe",
  label: "Signé",
  png,
  periods: Array.from({ length: periodes }, (_, i) => ({
    label: `Période ${i + 1}`,
    signedAt: `0${i + 1}/12 à 09:00`,
  })),
});
const GAUCHE = 18;
const feuille = async (rows: MonthGridRow[], titre: string) => {
  const lu = await lirePlaces(await renderMonthPlanningPdf(planning(rows)));
  const nums = [...new Set(lu.mots.filter((m) => m.texte.startsWith(titre)).map((m) => m.page))];
  return {
    ...lu,
    nums,
    mots: lu.mots.filter((m) => nums.includes(m.page)),
    images: lu.images.filter((i) => nums.includes(i.page)),
  };
};
const trouve = (mots: Mot[], texte: string) => mots.find((m) => m.texte === texte)!;

describe("page « Signatures des salariés »", () => {
  it("chaque état est écrit dans sa colonne, sous son titre", async () => {
    const etat = (status: MonthGridSignature["status"], label = "x", periods?: MonthGridSignature["periods"]) => ({
      status,
      label,
      periods,
    });
    const f = await feuille(
      [
        salarie(1, signe(2)),
        salarie(2, etat("partiel", "3 jours sur 5", [{ label: "Période 9", signedAt: "09/12 à 09:00" }])),
        salarie(3, etat("a_resigner")),
        salarie(4, etat("non_signe")),
        salarie(5, etat("aucun")),
        salarie(6),
      ],
      "Signatures des salariés",
    );
    expect(f.nums).toHaveLength(1);
    const etats = ["Signés en entier", "Signés en partie", "Modifiés après signature", "Non signés"];
    const colonne = trouve(f.mots, "Horaires du mois").x;
    [...etats, "Aucune journée au planning", "3 jours sur 5"].forEach((t) =>
      expect(trouve(f.mots, t).x, t).toBeCloseTo(colonne, 1),
    );
    etats.forEach((t, i) =>
      expect(trouve(f.mots, t).y, t).toBeCloseTo(trouve(f.mots, `Fictif Personne0${i + 1}`).y, 1),
    );
    const periodes = f.mots.find((m) => m.texte.startsWith("Périodes signées"))!.x;
    expect(
      f.mots.filter((m) => m.texte.startsWith("Période ")).map((m) => [m.texte, Math.round(m.x - periodes)]),
    ).toEqual([
      ["Période 1 : 01/12 à 09:00", 0],
      ["Période 2 : 02/12 à 09:00", 0],
      ["Période 9 : 09/12 à 09:00", 0],
    ]);
    // Rien de signé : un tiret, trois fois. Sans suivi de signature : pas de ligne.
    expect(f.mots.filter((m) => m.texte === "-" && Math.abs(m.x - periodes) < 0.5)).toHaveLength(3);
    expect(trouve(f.mots, "Fictif Personne06")).toBeUndefined();
    expect(chevauchements(f.mots)).toEqual([]);
    expect(horsMarges(f, GAUCHE)).toEqual([]);
  });

  it("treize salariés par page, la suite est titrée, rien ne touche le bas de page", async () => {
    // 461 points sous l'en-tête de la première page, 467 sur les suivantes, 34 par salarié : 13 lignes chacune.
    const f = await feuille(
      Array.from({ length: 27 }, (_, i) => salarie(i + 1, signe())),
      "Signatures des salariés",
    );
    const parPage = f.nums.map((n) => f.mots.filter((m) => m.page === n && m.texte.startsWith("Fictif")).length);
    expect(parPage).toEqual([13, 13, 1]);
    expect(f.mots.filter((m) => m.texte === "Signatures des salariés (suite)")).toHaveLength(2);
    const corps = f.mots.filter((m) => m.y > GAUCHE + 1);
    expect(Math.min(...corps.map((m) => m.y))).toBeGreaterThan(GAUCHE + 30);
    expect(f.mots.filter((m) => m.texte.startsWith("Signature tracée par")).map((m) => m.page)).toEqual(f.nums);
    // Chaque page a ses titres de colonnes et son numéro, sur le vrai nombre de pages (C02-319).
    expect(f.mots.filter((m) => m.texte === "Horaires du mois").map((m) => m.page)).toEqual(f.nums);
    const pieds = f.mots.filter((m) => m.texte.startsWith("ALTAIR ·"));
    expect(pieds.map((m) => m.texte)).toEqual(
      f.nums.map((n) => `ALTAIR · 01/12/2026 à 10:00 · ${n}/${f.pages.length}`),
    );
    for (const pied of pieds) expect(Math.abs(pied.fin - (f.pages[0]!.l - GAUCHE))).toBeLessThan(2);
    expect(chevauchements(f.mots)).toEqual([]);
    expect(horsMarges(f, GAUCHE)).toEqual([]);
  });

  it("beaucoup de périodes : la ligne grandit, le salarié suivant vient dessous", async () => {
    const f = await feuille([salarie(1, signe(8)), salarie(2, signe())], "Signatures des salariés");
    const [a, b] = ["Fictif Personne01", "Fictif Personne02"].map((n) => trouve(f.mots, n).y);
    expect(a! - b!).toBeCloseTo(8 * 10 + 10, 1);
    expect(chevauchements(f.mots)).toEqual([]);
  });

  it("la signature tracée est entière, centrée dans sa case, sans être déformée ; jamais sans journée au planning", async () => {
    const f = await feuille(
      [
        salarie(1, signe(1, testPng(300, 100))),
        salarie(2, signe(6, testPng(100, 300))),
        salarie(3, { ...signe(1, testPng(300, 100)), status: "aucun" }),
      ],
      "Signatures des salariés",
    );
    expect(f.images).toHaveLength(2);
    const [large, haute] = f.images as [(typeof f.images)[0], (typeof f.images)[0]];
    // Case de 120 × 34 : la hauteur commande (26 points). Case de 120 × 70 : 62 points de haut.
    expect([large.l, large.h].map((v) => v.toFixed(1))).toEqual(["78.0", "26.0"]);
    expect([haute.l, haute.h].map((v) => v.toFixed(1))).toEqual(["20.7", "62.0"]);
    const milieu = f.pages[0]!.l - GAUCHE - 60;
    for (const i of f.images) expect(i.x + i.l / 2).toBeCloseTo(milieu, 1);
    const ligne = trouve(f.mots, "Fictif Personne01").y + 13;
    expect(ligne - (large.y + large.h)).toBeCloseTo(4, 1);
    expect(large.y - (ligne - 34)).toBeCloseTo(4, 1);
  });
});

it("grande équipe : la ligne TOTAL écrit le nombre de repos en entier (C02-319)", async () => {
  const repos = (n: number): MonthGridRow => ({
    ...salarie(n),
    cells: JOURS.map(() => ({ text: "R", style: "repos_hebdo" })),
  });
  const lu = await lirePlaces(
    await renderMonthPlanningPdf(planning(Array.from({ length: 50 }, (_, i) => repos(i + 1)))),
  );
  const total = lu.mots.find((m) => m.texte === "TOTAL")!;
  const ligne = lu.mots.filter((m) => m.page === total.page && Math.abs(m.y - total.y) < 0.6).map((m) => m.texte);
  // Deux totaux voisins peuvent être lus d'un seul tenant (« 1450 1500 ») : seul le nombre entier compte.
  expect(ligne.join(" ").split(" ")).toContain("1500");
  expect(ligne.join(" ")).not.toContain("..");
});

describe("page « Règles de paie »", () => {
  const ABSENCES =
    "conge_paye maladie accident_travail accident_trajet recuperation repos_comp_nuit recup_bande recup_ferie ferie formation examen visite_medicale evenement_familial sans_solde absence_justifiee absence_injustifiee chomage_partiel conge_parental conge_maternite conge_paternite conge_naissance maladie_pro temps_partiel_therapeutique conge_naissance_supp conge_adoption enfant_malade presence_parentale proche_aidant mise_a_pied greve noshow".split(
      " ",
    );
  it("un code, son nom, ses jours et sa règle sur la même ligne ; la suite est titrée", async () => {
    const f = await feuille(
      ABSENCES.map((a, i) => salarie(i + 1, undefined, a)),
      "Règles de paie",
    );
    expect(f.nums.length).toBeGreaterThan(1);
    expect(f.mots.filter((m) => m.texte === "Règles de paie des absences du mois")).toHaveLength(1);
    expect(f.mots.filter((m) => m.texte === "Règles de paie (suite)")).toHaveLength(f.nums.length - 1);
    const nom = trouve(f.mots, "Greve") ?? trouve(f.mots, "Grève");
    const rangee = f.mots.filter((m) => m.page === nom.page && Math.abs(m.y - nom.y) < 0.6).sort((a, b) => a.x - b.x);
    expect(rangee.slice(0, 3).map((m) => m.texte)).toEqual(["GR", "Grève", "1"]);
    expect(rangee).toHaveLength(4);
    const titre = (t: string) => trouve(f.mots, t);
    expect(rangee[1]!.x).toBeCloseTo(titre("Type").x, 1);
    expect(rangee[3]!.x).toBeCloseTo(titre("Règle à appliquer en paie").x, 1);
    const milieu = (m: Mot) => (m.x + m.fin) / 2;
    expect(milieu(rangee[2]!)).toBeCloseTo(milieu(titre("Jours")), 0);
    // Le code est centré dans son cadre de 28 points.
    expect(milieu(rangee[0]!)).toBeCloseTo(GAUCHE + 14, 0);
    expect(Math.min(...f.mots.filter((m) => m.y > GAUCHE + 1).map((m) => m.y))).toBeGreaterThan(GAUCHE + 30);
    expect(chevauchements(f.mots)).toEqual([]);
    expect(horsMarges(f, GAUCHE)).toEqual([]);
  });

  it("type absent du mois : aucun jour, écrit « - » ; demi-journée à la française", async () => {
    const demi = salarie(1);
    demi.cells[3] = { text: "4h", style: "work", half: "formation" };
    const f = await feuille([demi], "Règles de paie");
    const rangee = (code: string) => {
      const c = trouve(f.mots, code);
      return f.mots.filter((m) => Math.abs(m.y - c.y) < 0.6).sort((a, b) => a.x - b.x)[2]!.texte;
    };
    expect(rangee("CP")).toBe("-");
    expect(rangee("FO")).toBe("0,5");
  });
});
