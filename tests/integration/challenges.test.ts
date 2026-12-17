import { readFileSync } from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, setWeekPublished, validateShift } from "@/lib/services/team/planning";
import { importSalesFile } from "@/lib/services/finance/sales";
import {
  challengeBoard,
  challengeRecords,
  createChallenge,
  deleteChallenge,
  listChallenges,
  runChallengeClosing,
} from "@/lib/services/team/challenges";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (fixture partagée avec sales-v2.test.ts) : Julie (plat, vin, café), Marc (burger, bières).
const FIXTURE = readFileSync(path.join(import.meta.dirname, "../fixtures/ventes-v2.csv"), "utf8");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, julie: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const contract = {
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "12",
};
const base = { name: "Challenge", fromDay: "2026-11-01", toDay: "2026-11-30" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Challenges");
  B = await makeTenant("ChallengesVoisin");
  const co = await createCompany(A.ctx, { legalName: "Challenges SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  julie = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Julie",
      birthName: "Martin",
      contract,
    })
  ).id;
  await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Marc",
    birthName: "Durand",
    contract,
  });
  const s = await createShift(A.ctx, {
    establishmentId: est,
    employeeId: julie,
    date: "2026-11-02",
    startTime: "10:00",
    endTime: "17:00",
  });
  await validateShift(A.ctx, s.id, {});
  await setWeekPublished(A.ctx, est, "2026-11-02", true);
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes-v2.csv",
    content: FIXTURE,
    today: "2026-11-29",
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
});
afterAll(async () => {
  await pool.end();
});

describe("Challenges commerciaux (SALES-CHALLENGE-001 à 003)", () => {
  it("création : droits, validation, établissement d'une autre organisation refusé, audit", async () => {
    await expect(createChallenge(as("chef"), { ...base, establishmentId: est, metric: "quantite" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(
      createChallenge(A.ctx, { ...base, establishmentId: est, metric: "quantite", toDay: "2026-10-01" }),
    ).rejects.toThrow(/avant le début/);
    await expect(createChallenge(B.ctx, { ...base, establishmentId: est, metric: "quantite" })).rejects.toThrow();
    const c = await createChallenge(A.ctx, {
      ...base,
      name: "Bières de novembre",
      establishmentId: est,
      metric: "quantite",
      keywords: "bière",
      targetValue: "8",
      rewards: [{ rank: 1, label: "Une place de cinéma" }],
    });
    expect(c.preset).toBe("perso");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "challenge.create")));
    expect(audit).toHaveLength(1);
    expect(await listChallenges(B.ctx, [])).toEqual([]);
  });

  it("classement en direct : quantité par mot-clé, objectif collectif, récompense ; CA par heure avec heures validées", async () => {
    const [c] = await listChallenges(A.ctx, [est]);
    const { board, state } = await challengeBoard(A.ctx, c!.id, "2026-11-15");
    expect(state).toBe("en_cours");
    expect(board.rows.map((r) => [r.label, r.score, r.rank, r.reward])).toEqual([
      ["Marc", "4", 1, "Une place de cinéma"],
    ]);
    expect([board.total, board.progressPct]).toEqual(["4", "50.0"]);

    const h = await createChallenge(A.ctx, {
      ...base,
      name: "CA par heure",
      preset: "ca_heure",
      establishmentId: est,
      metric: "ca_heure",
    });
    const hb = (await challengeBoard(A.ctx, h.id, "2026-11-15")).board;
    const j = hb.rows.find((r) => r.label === "Julie")!;
    expect(j).toMatchObject({ employeeId: julie, minutes: 420, rank: 1 });
    expect(j.score).toBe("4.96"); // 34,69 € HT sur 7 h
    expect(hb.rows.find((r) => r.label === "Marc")!.score).toBeNull(); // Marc (relié, sans planning) : Donnée manquante, classé après
    expect(hb.warnings.join(" ")).toMatch(/sans heures connues/);
    await expect(challengeBoard(B.ctx, h.id, "2026-11-15")).rejects.toThrow();
    await expect(challengeBoard(as("chef"), h.id, "2026-11-15")).rejects.toThrow(PermissionDeniedError);
  });

  it("clôture le lendemain de la fin : classement figé, notification, records ; une seule fois", async () => {
    expect((await runChallengeClosing("2026-11-30")).closed).toBe(0);
    // TEC-007 : une erreur passagère (base indisponible) ne fige pas un classement vide ; réessai à la passe suivante.
    const failing = async () => {
      throw new Error("connexion perdue");
    };
    expect((await runChallengeClosing("2026-12-01", db, failing)).closed).toBe(0);
    expect((await listChallenges(A.ctx, [est])).every((x) => x.closedAt === null)).toBe(true);
    expect((await runChallengeClosing("2026-12-01")).closed).toBe(2);
    expect((await runChallengeClosing("2026-12-01")).closed).toBe(0);
    const [c] = (await listChallenges(A.ctx, [est])).filter((x) => x.name === "Bières de novembre");
    expect(c!.closedAt).not.toBeNull();
    expect(c!.results).toEqual([
      {
        rank: 1,
        label: "Marc",
        employeeId: expect.any(String),
        employeeName: "Marc Durand",
        score: "4",
        reward: "Une place de cinéma",
      },
    ]);
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.organizationId, A.org.id), eq(schema.notifications.userId, A.userId)));
    expect(notes.filter((n) => n.title.startsWith("Résultat :"))).toHaveLength(2);
    const records = await challengeRecords(A.ctx, [est]);
    expect(records.find((r) => r.preset === "ca_heure")).toMatchObject({ holder: "Julie Martin", score: "4.96" });
    await deleteChallenge(A.ctx, c!.id);
    expect((await listChallenges(A.ctx, [est])).map((x) => x.name)).toEqual(["CA par heure"]);
  });

  it("gros volume (TEC-001) : classement calculé en base au-delà du plafond du détail ligne à ligne, sans erreur", async () => {
    const { SALES_DETAIL_MAX_LINES } = await import("@/lib/services/finance/sales");
    const co = await createCompany(A.ctx, { legalName: "Volume SAS" });
    const est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Grande brasserie" })).id;
    const r = await importSalesFile(A.ctx, {
      establishmentId: est2,
      fileName: "ventes-v2.csv",
      content: FIXTURE,
      today: "2026-11-29",
    });
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    const [b] = await db
      .select({ id: schema.salesImportBatches.id })
      .from(schema.salesImportBatches)
      .where(eq(schema.salesImportBatches.establishmentId, est2));
    const n = SALES_DETAIL_MAX_LINES + 1; // impair : (n + 1) / 2 lignes avec quantité 2, (n - 1) / 2 sans quantité
    await pool.query(
      `INSERT INTO sales_entries (organization_id, establishment_id, batch_id, business_date, ticket_ref, amount_ht, vat_rate, vat_amount, amount_ttc, row_hash, server_name, product, quantity)
      SELECT $1, $2, $3, DATE '2026-12-01' + (g % 31), 'D-' || g, 10, 0.1, 1, 11, 'chall-volume-' || g, CASE WHEN g % 5 = 0 THEN ' Marc ' ELSE 'Marc' END, 'Bière pression', CASE WHEN g % 2 = 1 THEN 2 END
      FROM generate_series(1, $4::int) g`,
      [A.org.id, est2, b!.id, n],
    );
    const c = await createChallenge(A.ctx, {
      name: "Bières de décembre",
      fromDay: "2026-12-01",
      toDay: "2026-12-31",
      establishmentId: est2,
      metric: "quantite",
      keywords: "bière",
    });
    const { board } = await challengeBoard(A.ctx, c.id, "2026-12-15");
    expect(board.rows).toHaveLength(1);
    expect(board.rows[0]).toMatchObject({
      label: "Marc",
      rank: 1,
      lines: n,
      linesWithoutQuantity: (n - 1) / 2,
      score: String(n + 1 + (n - 1) / 2),
      ht: `${n * 10}.00`,
    });
    expect(board.matchedLines).toBe(n);
    expect(board.warnings.join(" ")).toMatch(new RegExp(`${(n - 1) / 2} ligne\\(s\\) sans quantité`));
    // Clôture du même challenge : pas d'erreur de volume, classement figé.
    expect((await runChallengeClosing("2027-01-01")).closed).toBe(1);
    const [done] = await listChallenges(A.ctx, [est2]);
    expect(done!.results).toEqual([
      expect.objectContaining({ rank: 1, label: "Marc", score: String(n + 1 + (n - 1) / 2) }),
    ]);
  }, 120_000);
});
