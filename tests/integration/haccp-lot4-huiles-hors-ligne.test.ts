import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { listOilChecks, recordOilCheck } from "@/lib/services/haccp/haccp-huiles";
import { oilFromForm } from "@/lib/haccp/offline-actions";
import { makeTenant, resetTestDatabase } from "./helpers";

/** HX-18 (audit HACCP v0.610) : contrôle d'huile saisi en mode avion puis envoyé, sans doublon. */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, fryer: string;
const now = new Date("2026-12-15T15:00:00Z");
const all = { from: "2020-01-01", to: "2030-12-31" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Friture");
  B = await makeTenant("Voisin");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Frit SAS" })).id,
      name: "Friterie",
    })
  ).id;
  fryer = (
    await saveEquipment(A.ctx, null, { establishmentId: est, name: "Friteuse 1", kind: "friteuse", tempTracked: false })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("HX-18 : contrôle d'huile hors ligne", () => {
  it("saisie gardée sur l'appareil, envoyée deux fois (réponse perdue) : un seul contrôle, à l'heure de l'appareil", async () => {
    const fd = new FormData();
    fd.set("equipmentId", fryer);
    fd.set("kind", "controle");
    fd.set("temperature", "172");
    fd.set("polarPct", "28");
    fd.set("correctiveAction", "Huile changée");
    const a = oilFromForm(
      fd,
      est,
      "Friteuse 1",
      () => "44444444-4444-4444-8444-444444444444",
      new Date("2026-12-15T11:30:00Z"),
    )!;
    expect(a.label).toBe("Huile : Friteuse 1 172 °C 28 %");
    const p = a.payload as Extract<typeof a.payload, { kind: "huile" }>;
    const send = () =>
      recordOilCheck(
        A.ctx,
        {
          establishmentId: a.establishmentId,
          equipmentId: p.equipmentId,
          kind: p.checkKind as "controle",
          temperature: p.temperature,
          polarPct: p.polarPct,
          correctiveAction: p.correctiveAction,
          comment: p.comment,
          offline: { at: a.at, clientRef: a.id },
        },
        db,
        now,
      );
    const first = await send();
    const again = await send();
    expect(again.id).toBe(first.id);
    expect(first.conform).toBe(false);
    const rows = await listOilChecks(A.ctx, [est], all);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.check.checkedAt.toISOString()).toBe("2026-12-15T11:30:00.000Z");
    const { rows: audit } = await pool.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'oil_check.record' AND organization_id = $1`,
      [A.org.id],
    );
    expect(audit[0].n).toBe(1);
    // K-808 : l'écart ouvre une seule action corrective suivie, même envoyé deux fois.
    const { rows: ca } = await pool.query(
      `SELECT source, source_id, title FROM haccp_corrective_actions WHERE organization_id = $1`,
      [A.org.id],
    );
    expect(ca).toHaveLength(1);
    expect(ca[0]).toMatchObject({ source: "huile", source_id: first.id });
    expect(ca[0].title).toContain("Friteuse 1");
  });
  it("tour 12 (v0.880) : envoi en ligne parti malgré le délai, puis copie gardée renvoyée : un seul contrôle", async () => {
    const ref = "77777777-7777-4777-8777-777777777777";
    const base = { establishmentId: est, equipmentId: fryer, kind: "changement" as const };
    const online = await recordOilCheck(A.ctx, { ...base, clientRef: ref }, db, now);
    const kept = await recordOilCheck(
      A.ctx,
      { ...base, offline: { at: "2026-12-15T14:59:00.000Z", clientRef: ref } },
      db,
      now,
    );
    expect(kept.id).toBe(online.id);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM oil_checks WHERE client_ref = $1`, [ref]);
    expect(rows[0].n).toBe(1);
    // Identifiant illisible : ignoré (contrôle enregistré sans identifiant d'appareil).
    const bad = await recordOilCheck(A.ctx, { ...base, clientRef: "pas-un-uuid" }, db, now);
    expect(bad.clientRef).toBeNull();
  });
  it("heure future refusée ; même identifiant d'appareil dans une autre organisation : refusé (établissement)", async () => {
    const base = { establishmentId: est, equipmentId: fryer, kind: "changement" as const };
    await expect(
      recordOilCheck(
        A.ctx,
        { ...base, offline: { at: "2026-12-15T16:00:00.000Z", clientRef: "55555555-5555-4555-8555-555555555555" } },
        db,
        now,
      ),
    ).rejects.toThrow(/futur/);
    await expect(
      recordOilCheck(
        B.ctx,
        { ...base, offline: { at: "2026-12-15T14:00:00.000Z", clientRef: "44444444-4444-4444-8444-444444444444" } },
        db,
        now,
      ),
    ).rejects.toThrow();
  });
  it("chantier HACCP 23/12 : responsable jusqu'à 72 h comme les autres registres ; action « ok » refusée", async () => {
    const base = { establishmentId: est, equipmentId: fryer, kind: "changement" as const };
    const late = await recordOilCheck(
      A.ctx,
      { ...base, offline: { at: "2026-12-14T09:00:00.000Z", clientRef: "66666666-6666-4666-8666-666666666666" } },
      db,
      now,
    );
    expect(late.checkedAt.toISOString()).toBe("2026-12-14T09:00:00.000Z");
    await expect(
      recordOilCheck(A.ctx, {
        establishmentId: est,
        equipmentId: fryer,
        kind: "controle",
        polarPct: "28",
        correctiveAction: "ok",
      }),
    ).rejects.toThrow(/Action corrective/);
  });
  it("en ligne, sans identifiant : comme avant", async () => {
    const r = await recordOilCheck(A.ctx, { establishmentId: est, equipmentId: fryer, kind: "filtrage" });
    expect(r.clientRef).toBeNull();
    expect(r.conform).toBe(true);
  });
});
