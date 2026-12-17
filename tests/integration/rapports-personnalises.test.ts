import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { addDocument } from "@/lib/services/finance/business-docs";
import { addSchedule, customizeReport, managementReport, runDueSchedules } from "@/lib/services/steering/reports";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-12-01";
const NOV = { from: "2026-11-01", to: "2026-11-30" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Personnalisés");
  const co = await createCompany(A.ctx, { legalName: "Perso SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Perso" })).id;
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;couverts",
      "2026-11-02;T1;Cuisine;110,00;10;2",
      "2026-11-03;T2;Boissons;24,00;20;",
    ].join("\n"),
    today: "2026-11-30",
  });
  expect(r.ok).toBe(true);
  await addDocument(
    A.ctx,
    { establishmentId: est, category: "assurance", title: "Assurance multirisque", expiresOn: "2026-12-10" },
    null,
  );
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "perso@example.com", senderName: "Le Perso", appUrl: "http://localhost:3000" },
  });
});
afterAll(async () => {
  await pool.end();
});

describe("REPORT-CUSTOM-001 et 002 : indicateurs, ordre, public", () => {
  it("garde les indicateurs choisis dans l'ordre choisi ; les sections suivent leur premier indicateur", async () => {
    const full = await managementReport(A.ctx, est, NOV, TODAY);
    const r = customizeReport(full, ["echeances", "covers", "revenueHt"], null);
    expect(r.sections.map((s) => s.key)).toEqual(["echeances", "resultat"]);
    expect(r.sections[1]!.lines.map((l) => l.key)).toEqual(["covers", "revenueHt"]);
    expect(r.sections[1]!.table).toBeUndefined();
    expect(r.sections[1]!.lines[1]!.raw).toBe("120.00");
    // Aucun choix ni public : rapport complet inchangé.
    expect(customizeReport(full, null, null).sections).toHaveLength(full.sections.length);
  });

  it("public « équipe » : jamais de résultat ni de charges, même si on les coche ; « cuisine » : food cost et échéances", async () => {
    const full = await managementReport(A.ctx, est, NOV, TODAY);
    const equipe = customizeReport(full, ["operatingResult", "chargesHt", "revenueHt", "charges_categories"], "equipe");
    expect(equipe.sections.flatMap((s) => s.lines.map((l) => l.key))).toEqual(["revenueHt"]);
    expect(equipe.sections.some((s) => s.table)).toBe(false);
    const cuisine = customizeReport(full, null, "cuisine");
    expect(cuisine.sections.flatMap((s) => s.lines.map((l) => l.key))).toEqual(["covers", "foodCostRatio"]);
    expect(cuisine.sections.map((s) => s.key)).toContain("echeances");
    expect(() => customizeReport(full, ["tresorerie"], "equipe")).toThrow(/Aucun des indicateurs/);
  });
});

describe("REPORT-CUSTOM-003 : envoi déclenché par un seuil", () => {
  it("validation : indicateur chiffré, sens, valeur ; personnalisation réservée au rapport de gestion", async () => {
    await expect(
      addSchedule(A.ctx, {
        frequency: "monthly",
        recipients: "a@example.com",
        conditionIndicator: "tresorerie",
        conditionOp: "lt",
        conditionValue: "10",
      }),
    ).rejects.toThrow(/indicateur chiffré/);
    await expect(
      addSchedule(A.ctx, {
        frequency: "monthly",
        recipients: "a@example.com",
        conditionIndicator: "revenueHt",
        conditionOp: "lt",
        conditionValue: "beaucoup",
      }),
    ).rejects.toThrow(/valeur chiffrée/);
    await expect(
      addSchedule(A.ctx, { frequency: "monthly", recipients: "a@example.com", indicators: "covers,inconnu" }),
    ).rejects.toThrow(/inconnu/);
    await expect(
      addSchedule(A.ctx, {
        kind: "fermeture",
        establishmentId: est,
        frequency: "daily",
        weekdays: ["1"],
        recipients: "a@example.com",
        audience: "equipe",
      }),
    ).rejects.toThrow(/gestion uniquement/);
    const s = await addSchedule(A.ctx, {
      frequency: "monthly",
      recipients: "a@example.com",
      indicators: "covers, revenueHt",
      audience: "equipe",
      conditionIndicator: "revenueHt",
      conditionOp: "gt",
      conditionValue: "1 000,50 €",
    });
    expect([s.indicators, s.audience, s.sendCondition]).toEqual([
      ["covers", "revenueHt"],
      "equipe",
      { indicator: "revenueHt", op: "gt", value: "1000.50" },
    ]);
    await db.delete(schema.reportSchedules).where(eq(schema.reportSchedules.id, s.id));
  });

  it("condition non remplie : pas d'envoi, période marquée traitée, journalisé ; remplie : rapport personnalisé envoyé", async () => {
    const no = await addSchedule(A.ctx, {
      name: "Alerte CA bas",
      establishmentId: est,
      frequency: "monthly",
      recipients: "bas@example.com",
      conditionIndicator: "revenueHt",
      conditionOp: "lt",
      conditionValue: "100",
    });
    const missing = await addSchedule(A.ctx, {
      name: "Alerte food cost",
      establishmentId: est,
      frequency: "monthly",
      recipients: "fc@example.com",
      conditionIndicator: "foodCostRatio",
      conditionOp: "gt",
      conditionValue: "30",
    });
    const yes = await addSchedule(A.ctx, {
      name: "Point équipe",
      establishmentId: est,
      frequency: "monthly",
      recipients: "salle@example.com",
      indicators: "covers,revenueHt,operatingResult",
      audience: "equipe",
      conditionIndicator: "revenueHt",
      conditionOp: "gt",
      conditionValue: "100",
    });
    expect(await runDueSchedules(TODAY, null)).toEqual({ sent: 1, skipped: 2 });
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.ctx.organizationId), eq(schema.emailOutbox.kind, "rapport")));
    expect(mails.map((m) => m.toEmail)).toEqual(["salle@example.com"]);
    expect(mails[0]!.text).toContain("Couverts");
    expect(mails[0]!.text).not.toMatch(/Résultat estimé|Charges|Assurance/);
    expect(mails[0]!.text).toContain("public=equipe");
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "report.skipped_condition"));
    expect(audit.map((a) => a.entityId).sort()).toEqual([no.id, missing.id].sort());
    const fc = audit.find((a) => a.entityId === missing.id)!;
    expect((fc.after as { value: string | null }).value).toBeNull();
    // Période déjà traitée : rien ne repart au passage suivant.
    expect(await runDueSchedules(TODAY, null)).toEqual({ sent: 0, skipped: 0 });
    expect(
      (await db.select().from(schema.reportSchedules).where(eq(schema.reportSchedules.id, yes.id)))[0]!.lastPeriodFrom,
    ).toBe("2026-11-01");
  });
});
