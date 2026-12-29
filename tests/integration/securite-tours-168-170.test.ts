/** Audit 360°, chantier 06, tours 168 à 170 : un geste annulé remet vraiment tout comme avant. */
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import * as duerp from "@/lib/services/compliance/compliance-duerp";
import * as duerpModele from "@/lib/services/compliance/compliance-duerp-modele";
import * as duerpVersions from "@/lib/services/compliance/compliance-duerp-versions";
import * as duerpSaisie from "@/lib/services/compliance/compliance-duerp-saisie";
import { depositPiece, editDocument, setDocumentDates } from "@/lib/services/administratif/administratif-documents";
import { registerOverdue } from "@/lib/services/administratif/administratif-registre";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
let ctx: Awaited<ReturnType<typeof makeTenant>>["ctx"], est: string;
beforeEach(async () => {
  await resetTestDatabase();
  ctx = (await makeTenant("Tours 168")).ctx;
  const company = await createCompany(ctx, { legalName: "Fictif SAS" });
  est = (await createEstablishment(ctx, { companyId: company.id, name: "Bistrot Fictif" })).id;
});

describe("document unique : un geste annulé n'est pas un changement (C06-373)", () => {
  const R = schema.duerpRisks;
  const state = async () => (await duerp.getDuerp(ctx, est)).state;
  const draft = async () => (await duerp.duerpReminders(ctx.organizationId, est, addDays(T, 20), db)).draft;
  beforeEach(async () => {
    await duerpModele.loadDuerpTemplate(ctx, est);
    await duerpVersions.publishDuerp(ctx, est, { note: "Création", authorName: "N" });
  });

  it("risque ou unité supprimé puis remis : toujours à jour, rien à publier", async () => {
    const [unit] = (await duerp.getDuerp(ctx, est)).units;
    await duerpSaisie.archiveDuerpRisk(ctx, unit!.risks[0]!.id);
    expect(await state()).toBe("a_publier");
    expect(await draft()).toBe("modifie");
    await duerpSaisie.restoreDuerpRisk(ctx, unit!.risks[0]!.id);
    expect(await state()).toBe("a_jour");
    expect(await draft()).toBeNull();
    await duerpSaisie.archiveDuerpUnit(ctx, unit!.id);
    expect(await state()).toBe("a_publier");
    await duerpSaisie.restoreDuerpUnit(ctx, unit!.id);
    expect(await state()).toBe("a_jour");
    expect(await draft()).toBeNull();
  });

  it("un vrai changement reste à publier, même minuscule, et l'action nommée ne change pas d'un affichage à l'autre", async () => {
    const d = await duerp.getDuerp(ctx, est);
    const [a, b] = d.units[0]!.risks;
    await db.update(R).set({ existingMeasures: "Gants", updatedAt: new Date() }).where(eq(R.id, a!.id));
    expect(await state()).toBe("a_publier");
    expect(await draft()).toBe("modifie");
    const due = addDays(T, 5);
    for (const [r, action] of [
      [a!, "Première"],
      [b!, "Seconde"],
    ] as const)
      await db.update(R).set({ plannedAction: action, actionDue: due, actionStatus: "a_faire" }).where(eq(R.id, r.id));
    const named = async () =>
      (await duerp.duerpReminders(ctx.organizationId, est, T, db, 30)).soon.map((x) => x.action);
    const first = await named();
    await db
      .update(R)
      .set({ updatedAt: sql`now()` })
      .where(eq(R.id, a!.id));
    expect(await named()).toEqual(first);
  });
});

describe("rapport corrigé dans Documents (C06-374)", () => {
  const E = schema.registerEntries;
  const lines = () =>
    db
      .select({ on: E.performedOn, due: E.nextDueOn, organism: E.organism })
      .from(E)
      .where(and(eq(E.organizationId, ctx.organizationId), isNull(E.cancelledAt)));
  const deposit = async (issuedOn: string, expiresOn: string | null) => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const file = { fileName: "gaz.pdf", mime: "application/pdf", bytes: Buffer.from(await pdf.save()) };
    await depositPiece(ctx, { establishmentId: est, piece: "gaz", issuedOn, expiresOn }, file);
    const [d] = await db
      .select()
      .from(schema.businessDocuments)
      .where(eq(schema.businessDocuments.organizationId, ctx.organizationId));
    return d!;
  };

  it("échéance mal tapée puis effacée : elle quitte aussi le registre et ses rappels", async () => {
    const on = addDays(T, -40);
    const d = await deposit(on, null);
    const [avant] = await lines();
    await setDocumentDates(ctx, d.id, { issuedOn: on, expiresOn: addDays(T, 3) });
    expect((await lines())[0]!.due).toBe(addDays(T, 3));
    await setDocumentDates(ctx, d.id, { issuedOn: on, expiresOn: null });
    expect(await lines()).toEqual([avant]);
    expect(await registerOverdue(ctx.organizationId, est, addDays(T, 10), db)).toEqual([]);
  });

  it("date du rapport et échéance corrigées ensemble : la nouvelle date fait foi", async () => {
    const d = await deposit(addDays(T, -300), addDays(T, 3));
    await setDocumentDates(ctx, d.id, { issuedOn: addDays(T, -40), expiresOn: null });
    const [l] = await lines();
    expect(l!.on).toBe(addDays(T, -40));
    expect(l!.due).not.toBe(addDays(T, 3));
  });

  it("organisme effacé de la fiche du document : la ligne ne le garde pas", async () => {
    const d = await deposit(addDays(T, -40), null);
    const fiche = { title: d.title, issuedOn: d.issuedOn, expiresOn: null, reminderDays: "" };
    await editDocument(ctx, d.id, { ...fiche, party: "Gaz Fictif" });
    expect((await lines())[0]!.organism).toBe("Gaz Fictif");
    await editDocument(ctx, d.id, { ...fiche, party: "" });
    expect((await lines())[0]!.organism).toBeNull();
  });

  it("ce qui a été noté à la main reste, le document ne l'a jamais dit", async () => {
    const on = addDays(T, -40);
    await addRegisterEntry(
      ctx,
      {
        establishmentId: est,
        kind: "controle",
        topic: "gaz",
        performedOn: on,
        nextDueOn: addDays(T, 90),
        organism: "Main",
      },
      T,
    );
    const d = await deposit(on, null);
    await setDocumentDates(ctx, d.id, { issuedOn: addDays(T, -41), expiresOn: null });
    expect(await lines()).toEqual([{ on: addDays(T, -41), due: addDays(T, 90), organism: "Main" }]);
  });
});
