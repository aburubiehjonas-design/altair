import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import {
  DrawnSignatureError,
  parseDrawnSignature,
  pngSize,
  withEmployerSignature,
} from "@/lib/documents/drawn-signature";
import { renderPdf } from "@/lib/documents/pdf";
import { dossierCompletion, dossierItems, type DossierInput } from "@/lib/team/dossier";
import { finalSettlementDoc, settlementTotal } from "@/lib/team/templates";
import { hm, monthDays, timesheetDays, timesheetTotals } from "@/lib/team/timesheet";
import { nextReminderAt } from "@/lib/services/team/signatures-rappels";
import type { Employer, Person } from "@/lib/team/documents";
import { testPng, testPngDataUrl } from "../fixtures/png";

// Données fictives uniquement.
const em: Employer = {
  companyName: "Fictive SAS",
  legalForm: "SAS",
  siren: "123456789",
  siret: null,
  apeCode: null,
  establishmentName: "Fictive Paris",
  address: "1 rue Exemple, 75000 Paris",
  city: "Paris",
  representativeName: "Alex Exemple",
  representativeTitle: "Gérant",
  urssaf: null,
  pensionFund: null,
  healthInsurer: null,
  welfareFund: null,
  occupationalHealth: null,
};
const p: Person = {
  gender: "F",
  firstName: "Léa",
  lastName: "Fictive",
  birthName: "Fictive",
  birthDate: null,
  birthPlace: null,
  birthCountry: null,
  nationality: null,
  address: null,
  workPermitType: null,
  workPermitNumber: null,
  workPermitExpiry: null,
};
const text = (b: ReturnType<typeof finalSettlementDoc>) => JSON.stringify(b);

describe("Reçu pour solde de tout compte", () => {
  it("total en décimal exact, détail des seules lignes saisies, mention des six mois", () => {
    const amounts = { salaire: new D("1234.56"), conges: new D("0.1"), autres: new D("0.2") };
    expect(settlementTotal(amounts)!.toFixed(2)).toBe("1234.86");
    expect(settlementTotal({})).toBeNull();
    const t = text(
      finalSettlementDoc(
        em,
        p,
        { hiredOn: "2026-01-05", endDate: "2026-10-31", position: "Serveuse", contractKind: "cdi", amounts },
        new Date("2026-11-02T10:00:00Z"),
      ),
    );
    expect(t).toMatch(/1\s234,86/u);
    expect(t).toContain("mille-deux-cent-trente-quatre euros et quatre-vingt-six centimes");
    expect(t).not.toContain("Indemnité de licenciement");
    expect(t).toContain("six mois");
    expect(t).toContain("soussignée");
  });
  it("sans montant : projet à compléter, toutes les lignes en blanc, rien d'inventé", () => {
    const t = text(
      finalSettlementDoc(
        em,
        p,
        { hiredOn: "2026-01-05", endDate: "2026-10-31", position: "Serveuse", contractKind: "extra", amounts: {} },
        new Date(),
      ),
    );
    expect(t).toContain("Projet");
    expect(t).toContain("Indemnité de licenciement");
    expect(t).toContain("durée déterminée d'usage");
    expect(t).not.toMatch(/\d,\d{2}\s€/u);
  });
});

describe("Signature tracée", () => {
  it("accepte un PNG raisonnable, refuse le reste", () => {
    expect(parseDrawnSignature("")).toBeNull();
    expect(parseDrawnSignature(null)).toBeNull();
    expect(pngSize(parseDrawnSignature(testPngDataUrl())!)).toEqual({ width: 120, height: 40 });
    expect(() => parseDrawnSignature("data:image/jpeg;base64,AAAA")).toThrow(DrawnSignatureError);
    expect(() =>
      parseDrawnSignature(`data:image/png;base64,${Buffer.from("pas une image").toString("base64")}`),
    ).toThrow(DrawnSignatureError);
    expect(() => parseDrawnSignature(testPngDataUrl(10, 5))).toThrow(/illisible/);
  });
  it("la signature de l'employeur va dans sa colonne, quel que soit le côté", async () => {
    const png = testPng();
    const blocks = withEmployerSignature(
      [
        { kind: "signatures", left: ["Pour la Société", "Alex"], right: ["La Salariée"] },
        { kind: "signatures", left: ["La Salariée"], right: ["Pour la Société (pour accord)"] },
        { kind: "signatures", left: [], right: ["Alex", "Gérant", "Signature et cachet"] },
        { kind: "para", text: "x" },
      ],
      png,
    );
    expect(blocks.map((b) => (b.kind === "signatures" ? [!!b.leftImage, !!b.rightImage] : null))).toEqual([
      [true, false],
      [false, true],
      [false, true],
      null,
    ]);
    expect(withEmployerSignature(blocks.slice(3), null)).toEqual(blocks.slice(3));
    const pdf = await renderPdf(blocks, { title: "t", author: "a" });
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
  });
});

describe("Relances de signature", () => {
  it("3 puis 7 jours après l'envoi ou le dernier renvoi, 2 au plus", () => {
    const createdAt = new Date("2026-11-01T10:00:00Z");
    expect(nextReminderAt({ createdAt, events: [], remindersSent: 0 })!.toISOString()).toBe("2026-11-04T10:00:00.000Z");
    expect(nextReminderAt({ createdAt, events: [], remindersSent: 1 })!.toISOString()).toBe("2026-11-08T10:00:00.000Z");
    expect(
      nextReminderAt({
        createdAt,
        events: [{ at: "2026-11-05T09:00:00.000Z", event: "renvoi" }],
        remindersSent: 0,
      })!.toISOString(),
    ).toBe("2026-11-08T09:00:00.000Z");
    expect(nextReminderAt({ createdAt, events: [], remindersSent: 2 })).toBeNull();
  });
});

describe("Dossier salarié", () => {
  const base: DossierInput = {
    today: "2026-11-30",
    hasEmail: true,
    hasNir: true,
    hasIban: true,
    hasEmergency: true,
    nationality: "française",
    workPermitType: null,
    workPermitExpiry: null,
    medicalVisitDate: "2026-02-01",
    fileCategories: ["identite", "dpae"],
    signedKinds: ["contrat"],
    pendingKinds: [],
    hasContract: true,
    contractEnd: null,
  };
  it("complet : 100 %", () => {
    const items = dossierItems(base);
    expect(items.every((i) => i.status === "ok")).toBe(true);
    expect(dossierCompletion(items)).toEqual({ done: 8, total: 8, pct: 100 });
  });
  it("manquants, signature en attente, titre de travail, santé réservée, départ", () => {
    const items = dossierItems({
      ...base,
      hasIban: false,
      fileCategories: [],
      signedKinds: [],
      pendingKinds: ["contrat"],
      workPermitType: "Titre de séjour",
      workPermitExpiry: "2027-01-10",
      medicalVisitDate: undefined,
      contractEnd: "2026-11-15",
    });
    const by = Object.fromEntries(items.map((i) => [i.code, i.status]));
    expect(by).toMatchObject({
      contrat: "alerte",
      dpae: "manquant",
      identite: "manquant",
      titre: "alerte",
      iban: "manquant",
      visite: "reserve",
      stc: "manquant",
    });
    expect(dossierCompletion(items)).toEqual({ done: 3, total: 9, pct: 33 });
    expect(
      dossierItems({ ...base, workPermitType: "Titre", workPermitExpiry: "2026-11-01" }).find(
        (i) => i.code === "titre",
      )!.detail,
    ).toMatch(/Expiré/);
    expect(
      dossierItems({ ...base, workPermitType: "Titre", workPermitExpiry: "2027-06-01" }).find(
        (i) => i.code === "titre",
      )!.status,
    ).toBe("ok");
  });
});

describe("Relevé d'heures", () => {
  const shift = (
    date: string,
    startTime: string,
    endTime: string,
    extra: Partial<Parameters<typeof timesheetDays>[1][number]> = {},
  ) => ({
    date,
    establishmentId: "a",
    startTime,
    endTime,
    breakMinutes: 0,
    actualStart: null,
    actualEnd: null,
    actualBreakMinutes: null,
    noShow: false,
    validatedAt: null,
    ...extra,
  });
  it("jour par jour : validé, pointé, planning, absence ; totaux par semaine du mois", () => {
    expect(monthDays("2026-02")).toHaveLength(28);
    const days = timesheetDays(
      "2026-11",
      [
        shift("2026-11-02", "10:00", "15:00", {
          validatedAt: new Date(),
          actualStart: "10:00",
          actualEnd: "14:30",
          actualBreakMinutes: 0,
        }),
        shift("2026-11-03", "18:00", "23:00"),
        shift("2026-11-04", "18:00", "23:30", { breakMinutes: 30 }),
      ],
      [
        { establishmentId: "a", day: "2026-11-03", kind: "in", at: new Date("2026-11-03T17:05:00Z"), status: "ok" },
        { establishmentId: "a", day: "2026-11-03", kind: "out", at: new Date("2026-11-03T22:35:00Z"), status: "ok" },
        {
          establishmentId: "a",
          day: "2026-11-05",
          kind: "in",
          at: new Date("2026-11-05T17:00:00Z"),
          status: "a_valider",
        },
      ],
      [{ date: "2026-11-06", kind: "conge_paye", part: "journee" }],
    );
    const d = (iso: string) => days.find((x) => x.date === iso)!;
    expect(d("2026-11-02")).toMatchObject({ minutes: 270, method: "validated", plannedMin: 300 });
    expect(d("2026-11-03")).toMatchObject({ minutes: 330, method: "clock", clocked: "18:05-23:35" });
    expect(d("2026-11-04")).toMatchObject({ minutes: 300, method: "planning", planned: "18:00-23:30 (pause 30 min)" });
    expect(d("2026-11-05").pendingClock).toBe(1);
    expect(d("2026-11-06").absence).toBe("CP");
    const t = timesheetTotals(days);
    expect(t).toMatchObject({
      plannedMin: 900,
      minutes: 900,
      pendingClock: 1,
      byMethod: { validated: 1, clock: 1, planning: 1 },
    });
    expect(t.weeks[0]).toMatchObject({ from: "2026-11-01", to: "2026-11-01", minutes: 0 });
    expect(t.weeks[1]).toMatchObject({ from: "2026-11-02", to: "2026-11-08", minutes: 900 });
    expect(t.weeks.at(-1)!.to).toBe("2026-11-30");
    expect(hm(-75)).toBe("-1 h 15");
  });

  it("deux restaurants le même jour : midi validé ici et soir pointé ailleurs s'additionnent (C02-291)", () => {
    const day = "2026-11-10";
    const at = (h: string) => new Date(`${day}T${h}:00Z`);
    const [d] = timesheetDays(
      "2026-11",
      [
        shift(day, "18:00", "22:00", { establishmentId: "b" }),
        shift(day, "10:00", "14:00", { validatedAt: at("20:00"), actualStart: "10:00", actualEnd: "14:30" }),
      ],
      [
        { establishmentId: "b", day, kind: "in", at: at("17:00"), status: "ok" },
        { establishmentId: "b", day, kind: "out", at: at("21:15"), status: "ok" },
      ],
      [],
    ).filter((x) => x.date === day);
    expect(d).toMatchObject({
      minutes: 270 + 255,
      plannedMin: 480,
      method: "clock",
      partial: true,
      planned: "10:00-14:00, 18:00-22:00",
      clocked: "18:00-22:15",
    });
  });
});
