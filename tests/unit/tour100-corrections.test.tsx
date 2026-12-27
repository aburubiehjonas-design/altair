import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ChiffresFiche } from "@/app/(app)/reputation/fiche/fiche-chiffres";
import { RepartitionNotes, VersNoteSuivante } from "@/app/(app)/reputation/fiche/fiche-avis";
import type { Fiche } from "@/app/(app)/reputation/fiche/fiche-commun";
import { lignesAnnuaire, lignesTrouvees } from "@/app/(app)/administratif/annuaire/annuaire-lignes";
import { computeShiftCostStrip } from "@/lib/finance/shift-cost";
import { missingFigure } from "@/lib/reports/closing";
import type { LecturesSemaine } from "@/lib/services/team/planning-semaine-lectures";
import { ligneSalarie } from "@/lib/services/team/planning-semaine-salaries";
import { weekDates } from "@/lib/team/planning";

vi.mock("server-only", () => ({}));

/** Semaine du 28/12/2026 : augmentation au 1er janvier, un vendredi. */
const jours = weekDates("2026-12-28");
const contrat = (id: string, taux: string | null, startDate: string, endDate: string | null) => ({
  id,
  employeeId: "s1",
  kind: "cdi",
  hourlyRateGross: taux,
  monthlyGross: null,
  weeklyHours: "35",
  timeMeasure: "heures",
  startDate,
  endDate,
  parentContractId: id === "c2" ? "c1" : null,
});
const service = (date: string) => ({
  id: date,
  employeeId: "s1",
  date,
  startTime: "10:00",
  endTime: "18:00",
  breakMinutes: 0,
  validatedAt: null,
  meals: 0,
});
const semaine = (nouveauTaux: string | null) =>
  ligneSalarie(
    { id: "s1", firstName: "Ana", lastName: "Fictive" } as LecturesSemaine["emps"][number],
    jours,
    {
      contracts: [contrat("c1", "12.00", "2026-01-01", "2026-12-31"), contrat("c2", nouveauTaux, "2027-01-01", null)],
      shiftRows: [service("2026-12-30"), service("2027-01-01")],
      idleShifts: new Set<string>(),
      allAbsences: [],
    } as unknown as LecturesSemaine,
    [],
  );

it("coût de la semaine : chaque service au taux de son jour (C12-166)", () => {
  // 8 h à 12 € puis 8 h à 15 € ; l'ancien calcul prenait 16 h à 12 € (192 €).
  expect(semaine("15.00").cost?.toFixed(2)).toBe("216.00");
  // Nouveau contrat sans salaire : le coût manque, il n'est pas valorisé à l'ancien taux.
  expect(semaine(null).cost).toBeNull();
});

it("bande de coût : le taux d'un autre jour de la semaine est respecté (C12-166)", () => {
  const cout = (rateByDay?: Record<string, string>) =>
    computeShiftCostStrip({
      days: jours,
      establishmentId: "e",
      budgets: new Map(),
      shifts: ["2026-12-30", "2027-01-01"].map((date) => ({
        id: date,
        employeeId: "s1",
        date,
        startTime: "10:00",
        minutes: 480,
      })),
      employees: [{ id: "s1", rate: "15.00", rateByDay, weeklyMinutes: 2100 }],
      versions: [],
    } as unknown as Parameters<typeof computeShiftCostStrip>[0]).week.cost;
  expect(Number(cout())).toBe(240);
  expect(Number(cout({ "2026-12-30": "12.00" }))).toBe(216);
});

it("annuaire : le métier se trouve aussi par le nom de la personne, le numéro avec +33 (C12-165)", () => {
  const c = (id: string, trade: string, phone: string | null) =>
    ({ id, name: `Société ${id}`, trade, phone, email: null, note: null, contactName: null }) as never;
  const rows = lignesAnnuaire(
    [c("a", "plomberie", "06 12 34 56 78"), c("b", "electricite", null), c("d", "serrurerie", "01 99 00 45 10")],
    [],
  );
  const ids = (mot: string) => lignesTrouvees(rows, mot, "tous").map((r) => r.id);
  expect(ids("plombier")).toEqual(["a"]);
  expect(ids("Électricien")).toEqual(["b"]);
  expect(ids("serrurier")).toEqual(["d"]);
  expect(ids("plomberie société")).toEqual(["a"]);
  expect(ids("+33 6 12")).toEqual(["a"]);
  expect(ids("0612")).toEqual(["a"]);
  expect(ids("boulanger")).toEqual([]);
  expect(ids("")).toHaveLength(3);
});

it("fiche Google : la note absente dit pourquoi, les grands nombres ont leur espace (C12-167)", () => {
  const o = { period: { from: "2026-11-28", to: "2026-12-25" }, sources: ["Google"], isDemo: false, formula: "a" };
  const f = {
    rating: null,
    counter: null,
    kpis: [],
    starsCount: 1250,
    stars: [{ stars: 5, count: 1250, pct: 100 }],
    responseRate: missingFigure("t", "Taux", "percent", "Raison", o),
  } as unknown as Fiche;
  expect(renderToStaticMarkup(<ChiffresFiche f={f} linked={false} />)).toContain(
    'data-manque="Aucun avis Google enregistré."',
  );
  const texte = (h: string) => h.replace(/[\u00a0\u202f]/g, " ");
  expect(texte(renderToStaticMarkup(<RepartitionNotes f={f} />))).toContain(">1 250<");
  const suivante = {
    ...f,
    rating: { average: 4.2, total: 9000, source: "altair", at: null },
    counter: { shown: 4.2, next: 4.3, needed: 1200, atMonthStart: 1300, change: -100, monthsAtPace: null },
  } as unknown as Fiche;
  expect(texte(renderToStaticMarkup(<VersNoteSuivante f={suivante} />))).toContain("il en fallait 1 300");
});
