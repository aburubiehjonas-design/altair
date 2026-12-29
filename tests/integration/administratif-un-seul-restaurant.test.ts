/**
 * Administratif : un compte qui n'a qu'un restaurant ne lit et n'écrit rien dans un autre de la même société (audit 360°,
 * chantier 05, tour 63). Mêmes rôle et droits que la direction, seul le restaurant change. Données fictives.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, count, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveActivity } from "@/lib/services/administratif/administratif-activity";
import { directorySummary, emergencySheet, saveContact } from "@/lib/services/administratif/administratif-annuaire";
import { adminBoard, lastMonths } from "@/lib/services/administratif/administratif-board";
import {
  depositPiece,
  documentExtras,
  editDocument,
  setDocumentDates,
} from "@/lib/services/administratif/administratif-documents";
import { adminDossier } from "@/lib/services/administratif/administratif-dossier";
import { safetyTrainings } from "@/lib/services/administratif/administratif-formations";
import { saveObjectiveSendings } from "@/lib/services/administratif/administratif-objectifs-envois";
import {
  archiveJobSheet,
  getJobSheet,
  listJobSheets,
  saveJobSheet,
} from "@/lib/services/administratif/administratif-postes";
import {
  addAccident,
  cancelAccident,
  eraseOldAccidents,
} from "@/lib/services/administratif/administratif-registre-accidents";
import {
  addSafetyDevice,
  archiveSafetyDevice,
  updateSafetyDevice,
} from "@/lib/services/administratif/administratif-registre-equipements";
import { controlByCode } from "@/lib/administratif/catalogue";
import { fillPostingFields, listPostings, markPostingsPosted } from "@/lib/services/compliance/compliance-postings";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { cancelRegisterEntry } from "@/lib/services/compliance/registers-corrections";
import { readDocumentFile } from "@/lib/services/finance/business-docs-lecture";
import { setDocumentArchived } from "@/lib/services/finance/business-docs";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const PDF = { fileName: "bail.pdf", bytes: new Uint8Array(Buffer.from("%PDF-1.4 fictif")) };
const sheet = { title: "Plongeur", team: "Cuisine", positions: [], mission: "Laver", sections: {} };
const device = { kind: "extincteur" as const, location: "Bar", detail: "", installedOn: null };
const accident = {
  occurredOn: T,
  occurredTime: "00:00",
  personName: "Personne Fictive",
  place: "Cuisine",
  circumstances: "Coupure légère",
  injury: "Doigt",
};
const entry = { kind: "controle" as const, topic: "extincteurs", performedOn: T };
let owner: AccessContext, limited: AccessContext, other: string;
const ids = {} as Record<"doc" | "sheet" | "device" | "accident" | "entry", string>;

beforeAll(async () => {
  await resetTestDatabase();
  owner = (await makeTenant("Deux Restaurants")).ctx;
  const co = await createCompany(owner, { legalName: "Deux SAS" });
  const mine = (await createEstablishment(owner, { companyId: co.id, name: "Bistrot À Moi" })).id;
  other = (await createEstablishment(owner, { companyId: co.id, name: "Bistrot D'à Côté" })).id;
  limited = { ...owner, establishmentIds: [mine] };
  const establishmentId = other;
  ids.doc = (await depositPiece(owner, { establishmentId, piece: "bail" }, PDF)).id;
  ids.sheet = (await saveJobSheet(owner, { ...sheet, establishmentId })).id;
  ids.device = (await addSafetyDevice(owner, { ...device, establishmentId })).id;
  ids.accident = (await addAccident(owner, { ...accident, establishmentId }, T)).id;
  ids.entry = (await addRegisterEntry(owner, { ...entry, establishmentId }, T)).id;
  // Le même compte écrit bien chez lui : un refus plus bas ne vient donc pas d'une saisie incomplète.
  const home = { establishmentId: mine };
  await depositPiece(limited, { ...home, piece: "bail" }, PDF);
  await saveJobSheet(limited, { ...sheet, ...home });
  await addSafetyDevice(limited, { ...device, ...home });
  await addAccident(limited, { ...accident, ...home }, T);
  await addRegisterEntry(limited, { ...entry, ...home }, T);
});
afterAll(async () => {
  await pool.end();
});

const traces = async () =>
  (
    await db
      .select({ n: count() })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, owner.organizationId))
  )[0]!.n;

describe("un seul restaurant", () => {
  it("n'écrit rien dans l'autre, ni par le restaurant envoyé, ni par le numéro d'un de ses papiers", async () => {
    const establishmentId = other;
    const before = await traces();
    const writes: Record<string, () => Promise<unknown>> = {
      deposit: () => depositPiece(limited, { establishmentId, piece: "bail" }, PDF),
      dates: () => setDocumentDates(limited, ids.doc, { expiresOn: "2030-01-01" }),
      edit: () => editDocument(limited, ids.doc, { title: "Pris", reminderDays: "30" }),
      archive: () => setDocumentArchived(limited, ids.doc, true),
      contact: () =>
        saveContact(limited, { establishmentId, name: "Froid Fictif", trade: "froid", phone: "01 99 00 45 30" }),
      sheet: () => saveJobSheet(limited, { ...sheet, title: "Autre", establishmentId }),
      sheetById: () => saveJobSheet(limited, { ...sheet, establishmentId: limited.establishmentIds![0]! }, ids.sheet),
      sheetOut: () => archiveJobSheet(limited, ids.sheet),
      device: () => addSafetyDevice(limited, { ...device, establishmentId }),
      deviceById: () => updateSafetyDevice(limited, ids.device, device),
      deviceOut: () => archiveSafetyDevice(limited, ids.device),
      accident: () => addAccident(limited, { ...accident, establishmentId }, T),
      accidentOut: () => cancelAccident(limited, ids.accident, "Essai de refus"),
      erase: () => eraseOldAccidents(limited, establishmentId),
      entry: () => addRegisterEntry(limited, { ...entry, establishmentId }, T),
      entryOut: () => cancelRegisterEntry(limited, ids.entry, "Essai de refus"),
      activity: () => saveActivity(limited, establishmentId, { terrace: "oui" }),
      sendings: () =>
        saveObjectiveSendings(limited, establishmentId, { week: false, review: false, plan: false, recipients: [] }, T),
      wall: () => markPostingsPosted(limited, establishmentId, null, T),
      fill: () => fillPostingFields(limited, establishmentId, []),
    };
    for (const [name, write] of Object.entries(writes))
      await expect(write(), name).rejects.toThrow(PermissionDeniedError);
    expect(await traces()).toBe(before);
    const [doc] = await db
      .select({ title: schema.businessDocuments.title, archivedAt: schema.businessDocuments.archivedAt })
      .from(schema.businessDocuments)
      .where(and(eq(schema.businessDocuments.id, ids.doc), eq(schema.businessDocuments.establishmentId, other)));
    expect(doc).toMatchObject({ archivedAt: null });
    expect(doc!.title).not.toBe("Pris");
  });

  it("n'y lit rien non plus", async () => {
    const reads: Record<string, () => Promise<unknown>> = {
      board: () => adminBoard(limited, other),
      dossier: () =>
        adminDossier(limited, {
          establishmentId: other,
          pieces: ["bail"],
          period: lastMonths(3),
          control: controlByCode("urssaf")!,
          author: "Test",
        }),
      extras: () => documentExtras(limited, other),
      file: () => readDocumentFile(limited, ids.doc),
      directory: () => directorySummary(limited, other),
      urgent: () => emergencySheet(limited, other),
      sheets: () => listJobSheets(limited, other),
      sheet: () => getJobSheet(limited, ids.sheet),
      trainings: () => safetyTrainings(limited, other, T),
      postings: () => listPostings(limited, other),
    };
    for (const [name, read] of Object.entries(reads)) await expect(read(), name).rejects.toThrow(PermissionDeniedError);
  });
});
