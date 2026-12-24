import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier, updateSupplier } from "@/lib/services/purchasing/purchases";
import { changedByOther, OPENED_SINCE } from "@/lib/services/core/edit-conflict";
import { createUser } from "@/lib/services/core/auth";
import { depositPiece, editDocument } from "@/lib/services/administratif/administratif-documents";
import { saveContact, type ContactInput } from "@/lib/services/administratif/administratif-annuaire";
import { saveJobSheet, type JobSheetInput } from "@/lib/services/administratif/administratif-postes";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audits jamais faits, tour 11 : deux personnes sur la même fiche. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A;
let supplier: string, marie: string, est: string;
const form = (ms?: number) => {
  const f = new FormData();
  if (ms !== undefined) f.set(OPENED_SINCE, String(ms));
  return f;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Conflit");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Conflit SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Conflit" })).id;
  supplier = (await createSupplier(A.ctx, { name: "Primeur fictif" } as never)).id;
  marie = await createUser({
    email: "marie.conflit@test.local",
    displayName: "Marie Fictive",
    password: "Essai-Local-2026",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("fiche modifiée par deux personnes en même temps", () => {
  const what = () => ({ entityType: "supplier", entityId: supplier, action: "supplier.update" });

  it("ma propre modification ne me bloque pas", async () => {
    await updateSupplier(A.ctx, supplier, { name: "Primeur fictif", notes: "moi" } as never);
    expect(await changedByOther(A.ctx, what(), form(60_000))).toBeNull();
  });

  it("prévient quand une autre personne a enregistré depuis l'ouverture, une seule fois", async () => {
    await updateSupplier({ ...A.ctx, userId: marie }, supplier, { name: "Primeur fictif", notes: "Marie" } as never);
    expect(await changedByOther(A.ctx, what(), form(60_000))).toMatch(
      /^Marie Fictive a modifié cette fiche à \d\d:\d\d/,
    );
    // Le deuxième envoi compte depuis le premier : la personne a été prévenue, sa version passe.
    expect(await changedByOther(A.ctx, what(), form(0))).toBeNull();
  });

  it("fiche ouverte après la modification, ou formulaire sans durée : rien", async () => {
    expect(await changedByOther(A.ctx, what(), form())).toBeNull();
    expect(await changedByOther(A.ctx, what(), form(-5))).toBeNull();
  });

  it("une autre société ne voit rien", async () => {
    expect(await changedByOther(B.ctx, what(), form(60_000))).toBeNull();
  });

  it("Administratif : document, contact et fiche de poste (v0.983)", async () => {
    const deMarie = { ...A.ctx, userId: marie };
    const doc = await depositPiece(
      A.ctx,
      { establishmentId: est, piece: "bail" },
      { fileName: "bail.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% bail fictif\n") },
    );
    const contact = {
      establishmentId: est,
      name: "Plomberie Fictive",
      trade: "plomberie",
      phone: "01 99 00 45 10",
    } as ContactInput;
    const c = await saveContact(A.ctx, contact);
    const sheet = {
      establishmentId: est,
      title: "Commis fictif",
      team: "Cuisine",
      positions: [],
      mission: "Aider en cuisine",
      sections: {},
    } as unknown as JobSheetInput;
    const j = await saveJobSheet(A.ctx, sheet);
    const cases = [
      { entityType: "document", entityId: doc.id, action: "document.update" },
      { entityType: "directory_contact", entityId: c.id, action: "directory_contact.update" },
      { entityType: "job_sheet", entityId: j.id, action: "job_sheet.update" },
    ];
    for (const w of cases) expect(await changedByOther(A.ctx, w, form(60_000)), w.action).toBeNull();
    await editDocument(deMarie, doc.id, { title: "Bail commercial", reminderDays: 30 });
    await saveContact(deMarie, { ...contact, phone: "01 99 00 45 11" }, c.id);
    await saveJobSheet(deMarie, { ...sheet, mission: "Aider partout" }, j.id);
    for (const w of cases) expect(await changedByOther(A.ctx, w, form(60_000)), w.action).toMatch(/^Marie Fictive a/);
  });
});
