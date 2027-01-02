/** Audit 360°, chantier 06, tour 112 : travaux, personnes chargées de la sécurité et consignes au registre. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { db, pool } from "@/lib/db/pool";
import { REGISTER_CHOICES } from "@/lib/admin/safety";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { adminBoard } from "@/lib/services/administratif/administratif-board";
import { registerDigest, registerOverdue, safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { safetyRegisterPdf } from "@/lib/services/administratif/administratif-registre-pdf";
import {
  fireInstructions,
  listPostings,
  markPostingsPosted,
  savePosting,
} from "@/lib/services/compliance/compliance-postings";
import { addControlVisit, addRegisterEntry, alreadyThatDay } from "@/lib/services/compliance/registers";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = "2026-12-23";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const works = (title: string, o: Partial<Parameters<typeof addRegisterEntry>[1]> = {}) =>
  addRegisterEntry(
    A.ctx,
    { establishmentId: est, kind: "controle", topic: "travaux", title, performedOn: "2026-11-02", ...o },
    T,
  );
const pdf = async () =>
  (await extractText(await getDocumentProxy(await safetyRegisterPdf(A.ctx, est, T)), { mergePages: true })).text;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Legal");
  B = await makeTenant("LegalVoisin");
  const co = await createCompany(A.ctx, { legalName: "Legal SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("travaux au registre (C06-281)", () => {
  it("nature obligatoire, sans échéance ni contrôle à refaire", async () => {
    await expect(works("")).rejects.toThrow(/nature des travaux/);
    const row = await works("Cloison déplacée en salle", {
      organism: "Bâtiment Fictif",
      observations: "Suivi par Camille Fictif, architecte",
    });
    expect(row).toMatchObject({ title: "Cloison déplacée en salle", nextDueOn: null });
    const r = await safetyRegister(A.ctx, est, T);
    expect(r.entries.map((e) => e.title)).toContain("Cloison déplacée en salle");
    expect(r.due.some((l) => l.topic === "travaux")).toBe(false);
    expect(await registerOverdue(A.ctx.organizationId, est, T, db)).toEqual([]);
  });

  it("deux chantiers le même jour ne sont pas un doublon, le même écrit deux fois l'est", async () => {
    expect(await alreadyThatDay(A.ctx, [await works("Nouvelle enseigne")])).toEqual([]);
    expect(await alreadyThatDay(A.ctx, [await works("Nouvelle enseigne")])).toEqual(["Nouvelle enseigne"]);
  });

  it("des travaux seuls ne rendent pas le registre « Prêt » devant la commission (C06-283)", async () => {
    const secu = async () => (await adminBoard(A.ctx, est, { only: ["secu"] })).pieces.find((x) => x.code === "secu")!;
    expect(await registerDigest(A.ctx.organizationId, est, db)).toMatchObject({ last: null });
    expect(await secu()).toMatchObject({
      state: "verifier",
      detail: "Travaux notés, aucun contrôle ni exercice",
      source: "registre",
    });
    await addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "controle", topic: "commission_securite", performedOn: "2026-01-12" },
      T,
    );
    // La date annoncée est celle du contrôle, pas celle des travaux plus récents.
    expect(await secu()).toMatchObject({ state: "pret", detail: "Tenu dans ALTAIR, dernière ligne du 12/01/2026" });
  });

  it("jamais cochés avec un contrôle ni avec un entretien", async () => {
    expect(REGISTER_CHOICES.map((t) => t.code)).not.toContain("travaux");
    await expect(
      addControlVisit(A.ctx, { establishmentId: est, topic: "gaz", performedOn: "2026-10-01" }, ["travaux"], T),
    ).rejects.toThrow(/se note à part/);
  });

  it("une partie à eux dans le PDF, hors du tableau des contrôles", async () => {
    const text = await pdf();
    const [before, after] = text.split("Travaux d'aménagement et de transformation");
    expect(before).not.toContain("Cloison déplacée");
    expect(after).toContain("Cloison déplacée en salle");
    expect(after).toContain("Bâtiment Fictif");
    expect(after).toContain("Camille Fictif, architecte");
  });
});

describe("consignes et personnes chargées de la sécurité (C06-282)", () => {
  it("rien d'écrit : consignes types annoncées comme telles, le reste manquant", async () => {
    const f = await fireInstructions(A.ctx, est);
    expect(f.proposed).toBe(true);
    expect(f.lines.every((l) => l.value === null)).toBe(true);
    const text = await pdf();
    expect(text).toContain("Consignes types proposées par ALTAIR");
    expect(text).toMatch(/Dirige l'évacuation\s+Donnée manquante/);
  });

  it("écrit une fois sur l'affiche, repris par le registre ; une affiche posée sans ces lignes reste à jour", async () => {
    const save = (values: Record<string, string>) =>
      savePosting(A.ctx, { establishmentId: est, code: "incendie", values });
    const poster = async () =>
      (await listPostings(A.ctx, est, undefined, {}, T)).postings.find((p) => p.model.code === "incendie")!;
    await save({ rassemblement: "Trottoir fictif" });
    await markPostingsPosted(A.ctx, est, "incendie", T);
    expect(await poster()).toMatchObject({ onWall: true, outdated: false, missing: [] });

    await save({
      consignes: "Sortez par la cour.",
      rassemblement: "Trottoir fictif",
      evacuation: "Responsable de salle",
      handicap: "Un serveur accompagne chaque personne en fauteuil",
    });
    expect(await poster()).toMatchObject({ onWall: false, outdated: true });
    const text = await pdf();
    expect(text).not.toContain("Consignes types");
    expect(text).toContain("Sortez par la cour.");
    expect(text).toMatch(/Dirige l'évacuation\s+Responsable de salle/);
    expect(text).toMatch(/personne en fauteuil/);
    expect(text).toMatch(/Appelle les pompiers\s+Donnée manquante/);
  });

  it("jamais lu par un autre compte", async () => {
    await expect(fireInstructions(B.ctx, est)).rejects.toThrow();
  });
});
