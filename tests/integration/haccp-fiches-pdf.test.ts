import { readFileSync } from "node:fs";
import { extractText } from "../aides/texte-pdf";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { checklistRunPdf, receptionPdf } from "@/lib/services/haccp/haccp-fiches-pdf";
import { saveChecklistTemplate, submitChecklist } from "@/lib/services/haccp/haccp-listes-controle";
import {
  cancelReceptionControl,
  createReceptionControl,
  savedLineReasons,
} from "@/lib/services/haccp/haccp-livraisons";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

/** Tour 84 de l'appli HACCP : « Imprimer / PDF » ouvre un vrai document, avec ce que montre la page. */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let reception: string, liste: string;

const read = async (f: { bytes: Uint8Array }) =>
  (await extractText(new Uint8Array(f.bytes), { mergePages: true })).text.replace(/\s+/g, " ");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fiches");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Fiches SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
  reception = (
    await createReceptionControl(A.ctx, {
      establishmentId: est,
      supplierName: "Marée fictive",
      decision: "accepte_reserve",
      correctiveAction: "Saumon isolé, avoir demandé au livreur",
      lines: [{ label: "Saumon frais", category: "frais", temperature: "9" }],
    })
  ).id;
  const t = await saveChecklistTemplate(A.ctx, null, {
    establishmentId: est,
    name: "Fermeture",
    items: ["Frigos fermés", "Gaz coupé"],
  });
  const photo = new Uint8Array(readFileSync("tests/fixtures/bon-de-livraison-photo.jpg"));
  liste = (
    await submitChecklist(
      A.ctx,
      { templateId: t.id, answers: [{ answer: "oui" }, { answer: "non", comment: "Vanne fermée par le responsable" }] },
      undefined,
      { 1: photo },
    )
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("raisons sous « Non conforme » (C01-339)", () => {
  it("température, date, emballage et étiquette sont dits ; rien pour une ligne conforme", () => {
    const at = new Date("2026-12-20T09:00:00Z");
    const l = { label: "Saumon", conform: false, temperature: "9", tempMax: "2", dlc: "2026-12-19" };
    expect(savedLineReasons({ ...l, packagingOk: false, labelOk: false }, at)).toEqual([
      "Température trop élevée",
      "DLC dépassée",
      "Emballage abîmé",
      "Étiquetage absent ou illisible",
    ]);
    expect(savedLineReasons({ ...l, conform: true, packagingOk: true, labelOk: true }, at)).toEqual([]);
  });
});

describe("fiches HACCP ouvertes depuis l'appli", () => {
  it("réception : fournisseur, produit, écart et action corrective", async () => {
    const f = await receptionPdf(A.ctx, reception, "Fiches");
    expect(f.fileName).toMatch(/^Réception Marée fictive \d\d-\d\d-\d{4}\.pdf$/);
    const t = await read(f);
    for (const x of [
      "Bistrot fictif",
      "Marée fictive",
      "Saumon frais",
      "9 °C",
      "Non conforme",
      "Température trop",
      "avoir demandé",
    ])
      expect(t).toContain(x);
    expect(t).not.toContain("annulé");
  });

  it("réception annulée : le document le dit, avec le motif", async () => {
    await cancelReceptionControl(A.ctx, reception, "Saisie en double");
    expect(await read(await receptionPdf(A.ctx, reception, "Fiches"))).toMatch(
      /Contrôle annulé le .* : Saisie en double/,
    );
  });

  it("liste de contrôle : réponses, remarque et photo de preuve", async () => {
    const f = await checklistRunPdf(A.ctx, liste, "Fiches");
    const t = await read(f);
    for (const x of [
      "Fermeture",
      "1. Frigos fermés",
      "Vanne fermée par le responsable",
      "1 oui · 1 non",
      "Photos de preuve : point 2",
    ])
      expect(t).toContain(x);
    expect(Buffer.from(f.bytes).includes("/DCTDecode")).toBe(true);
  });

  it("rien pour un autre restaurant, ni sans le droit", async () => {
    await expect(receptionPdf(B.ctx, reception, "Voisin")).rejects.toThrow(/introuvable/);
    await expect(checklistRunPdf(B.ctx, liste, "Voisin")).rejects.toThrow(/introuvable/);
    const nobody = { ...A.ctx, role: "employee" as const, permissions: new Set() } as unknown as typeof A.ctx;
    await expect(receptionPdf(nobody, reception, "Fiches")).rejects.toThrow(PermissionDeniedError);
    await expect(checklistRunPdf(nobody, liste, "Fiches")).rejects.toThrow(PermissionDeniedError);
  });
});
