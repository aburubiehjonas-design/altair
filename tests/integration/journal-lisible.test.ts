import { JOURNAL_MODULES } from "@/lib/compliance/journal-labels";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/lib/db/pool";
import { writeAudit } from "@/lib/services/core/audit";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  exportAuditLogCsv,
  listAuditLog,
  parseAuditFilters,
  rowHistory,
} from "@/lib/services/compliance/audit-journal";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Réglages lot 3 (RG-15) : le journal se lit en français, se filtre par module et nomme les objets.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est1: string, est2: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Journal lisible");
  const co = await createCompany(A.ctx, { legalName: "Lisible SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Café du Port" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie du Quai" })).id;
  const base = { organizationId: A.org.id, userId: A.userId };
  await writeAudit(db, {
    ...base,
    action: "establishment.update",
    entityType: "establishment",
    entityId: est1,
    before: { name: "Café", phone: "0102030405" },
    after: { name: "Café du Port", phone: "0102030405" },
  });
  await writeAudit(db, {
    ...base,
    action: "purchase_order.send",
    entityType: "purchase_order",
    entityId: "6f0c6a7e-0000-4000-8000-000000000001",
    establishmentId: est2,
    after: { number: "BC-42" },
  });
  await writeAudit(db, {
    ...base,
    action: "haccp.temperature.record",
    entityType: "temperature_reading",
    establishmentId: est1,
  });
  await writeAudit(db, { ...base, action: "zz_inconnu.faire", entityType: "zz" });
});
afterAll(async () => {
  await pool.end();
});

describe("journal lisible", () => {
  it("chaque ligne en mots, avec module, nom de l'objet et informations changées", async () => {
    const { rows } = await listAuditLog(A.ctx, {});
    const est = rows.find((r) => r.action === "establishment.update")!;
    expect(est).toMatchObject({
      label: "Fiche de l'établissement modifiée",
      module: "compte",
      moduleLabel: "Compte et accès",
      entityLabel: "Établissement",
      entityName: "Café du Port",
    });
    expect(est.summary).toBe("Fiche de l'établissement modifiée · Modifié : nom");
    const po = rows.find((r) => r.action === "purchase_order.send")!;
    expect(po).toMatchObject({ label: "Commande fournisseur envoyée", module: "achats", entityName: "BC-42" });
    const unknown = rows.find((r) => r.action === "zz_inconnu.faire")!;
    expect(unknown).toMatchObject({ label: "Action technique", known: false, module: "autres" });
  });

  it("filtre par module (adresse ?module=), « autres » = codes non rangés", async () => {
    const achats = await listAuditLog(A.ctx, parseAuditFilters({ module: "achats" }));
    expect(achats.rows.map((r) => r.action)).toEqual(["purchase_order.send"]);
    const haccp = await listAuditLog(A.ctx, { module: "haccp" });
    expect(haccp.rows.map((r) => r.action)).toEqual(["haccp.temperature.record"]);
    const autres = await listAuditLog(A.ctx, { module: "autres" });
    expect(autres.rows.map((r) => r.action)).toContain("zz_inconnu.faire");
    expect(autres.rows.some((r) => r.action.startsWith("purchase_order"))).toBe(false);
    expect(parseAuditFilters({ module: "n'importe quoi" }).module).toBeNull();
  });

  it("chaque code se range dans un seul module, le même au filtre et à l'écran (C10-163)", async () => {
    const N = await makeTenant("Journal modules");
    // Un code sans point, un voisin d'un vrai début et une majuscule : jamais rangés à la place d'un autre.
    const codes = ["clock", "clock.in", "clockx.in", "Clock.in", "purchase.item.create", "haccp_x.y", "zz"];
    await db.transaction(async (tx) => {
      for (const action of codes)
        await writeAudit(tx, { organizationId: N.org.id, userId: N.userId, action, entityType: "zz" });
    });
    const vus: string[] = [];
    for (const m of [...JOURNAL_MODULES.map((x) => x.code), "autres" as const]) {
      const { rows } = await listAuditLog(N.ctx, { module: m });
      expect(rows.filter((r) => r.module !== m).map((r) => r.action)).toEqual([]);
      vus.push(...rows.map((r) => r.action));
    }
    const { total } = await listAuditLog(N.ctx, {});
    expect(vus).toHaveLength(total);
    expect(vus).toEqual(expect.arrayContaining(codes));
  });

  it("dates à l'envers : remises dans l'ordre ; la ligne « modifié par » d'une fiche nomme l'assistance (C07-032)", async () => {
    expect(parseAuditFilters({ du: "2026-12-20", au: "2026-12-01" })).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-20",
    });
    const D = await makeTenant("Journal assistance");
    const id = crypto.randomUUID();
    await db.transaction((tx) =>
      writeAudit(tx, {
        organizationId: D.org.id,
        userId: D.userId,
        action: "supplier.update",
        entityType: "supplier",
        entityId: id,
        source: "assistance",
      }),
    );
    expect((await rowHistory(D.ctx, "supplier", id))!.last!.who).toMatch(/^Équipe ALTAIR \(pour /);
  });

  it("directeur limité à un établissement : seulement ses événements, même filtrés par module", async () => {
    const manager: AccessContext = { ...A.ctx, role: "director", establishmentIds: [est1] };
    expect((await listAuditLog(manager, { module: "achats" })).total).toBe(0);
    const seen = await listAuditLog(manager, {});
    expect(seen.rows.every((r) => r.establishmentId === est1)).toBe(true);
  });

  it("export CSV : module et phrase lisible à côté du code", async () => {
    const out = await exportAuditLogCsv(A.ctx, { module: "achats" });
    const lines = out.body.replace(/^\uFEFF/, "").split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(";Achats;Commande fournisseur envoyée;purchase_order.send;Commande fournisseur;BC-42;");
  });
});
