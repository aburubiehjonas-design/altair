import { readFileSync } from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createShift, setWeekPublished, validateShift } from "@/lib/services/planning";
import { importSalesFile } from "@/lib/services/sales";
import { challengeBoard, challengeRecords, challengesDigest, createChallenge, deleteChallenge, listChallenges, myChallenges, runChallengeClosing, setChallengeStaffVisible, validateChallenge } from "@/lib/services/challenges";
import { createUser } from "@/lib/services/auth";
import { managementReport } from "@/lib/services/reports";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (fixture partagée avec sales-v2.test.ts) : Julie (plat, vin, café), Marc (burger, bières).
const FIXTURE = readFileSync(path.join(import.meta.dirname, "../fixtures/ventes-v2.csv"), "utf8");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, julie: string, marcUser: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const contract = { kind: "cdi" as const, startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "12" };
const base = { name: "Challenge", fromDay: "2026-11-01", toDay: "2026-11-30" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Challenges");
  B = await makeTenant("ChallengesVoisin");
  const co = await createCompany(A.ctx, { legalName: "Challenges SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  julie = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Julie", birthName: "Martin", contract })).id;
  const marc = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Marc", birthName: "Durand", contract })).id;
  // Marc a un compte salarié (application des salariés, V2 §12).
  marcUser = await createUser({ email: `marc-${Date.now()}@test.local`, displayName: "Marc Durand", password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId: marcUser, organizationId: A.org.id, role: "staff" });
  await db.update(schema.employees).set({ userId: marcUser }).where(eq(schema.employees.id, marc));
  const s = await createShift(A.ctx, { establishmentId: est, employeeId: julie, date: "2026-11-02", startTime: "10:00", endTime: "17:00" });
  await validateShift(A.ctx, s.id, {});
  await setWeekPublished(A.ctx, est, "2026-11-02", true);
  const r = await importSalesFile(A.ctx, { establishmentId: est, fileName: "ventes-v2.csv", content: FIXTURE, today: "2026-11-29" });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
});
afterAll(async () => { await pool.end(); });

describe("Challenges commerciaux (SALES-CHALLENGE-001 à 003)", () => {
  it("création : droits, validation, établissement d'une autre organisation refusé, audit", async () => {
    await expect(createChallenge(as("chef"), { ...base, establishmentId: est, metric: "quantite" })).rejects.toThrow(PermissionDeniedError);
    await expect(createChallenge(A.ctx, { ...base, establishmentId: est, metric: "quantite", toDay: "2026-10-01" })).rejects.toThrow(/avant le début/);
    await expect(createChallenge(B.ctx, { ...base, establishmentId: est, metric: "quantite" })).rejects.toThrow();
    const c = await createChallenge(A.ctx, { ...base, name: "Bières de novembre", establishmentId: est, metric: "quantite", keywords: "bière", targetValue: "8", rewards: [{ rank: 1, label: "Une place de cinéma" }] });
    expect(c.preset).toBe("perso");
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "challenge.create")));
    expect(audit).toHaveLength(1);
    expect(await listChallenges(B.ctx, [])).toEqual([]);
  });

  it("classement en direct : quantité par mot-clé, objectif collectif, récompense ; CA par heure avec heures validées", async () => {
    const [c] = await listChallenges(A.ctx, [est]);
    const { board, state } = await challengeBoard(A.ctx, c!.id, "2026-11-15");
    expect(state).toBe("en_cours");
    expect(board.rows.map((r) => [r.label, r.score, r.rank, r.reward])).toEqual([["Marc", "4", 1, "Une place de cinéma"]]);
    expect([board.total, board.progressPct]).toEqual(["4", "50.0"]);

    const h = await createChallenge(A.ctx, { ...base, name: "CA par heure", preset: "ca_heure", establishmentId: est, metric: "ca_heure" });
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
    const failing = async () => { throw new Error("connexion perdue"); };
    expect((await runChallengeClosing("2026-12-01", db, failing)).closed).toBe(0);
    expect((await listChallenges(A.ctx, [est])).every((x) => x.closedAt === null)).toBe(true);
    expect((await runChallengeClosing("2026-12-01")).closed).toBe(2);
    expect((await runChallengeClosing("2026-12-01")).closed).toBe(0);
    const [c] = (await listChallenges(A.ctx, [est])).filter((x) => x.name === "Bières de novembre");
    expect(c!.closedAt).not.toBeNull();
    expect(c!.validatedAt).toBeNull();
    expect(c!.results).toEqual([{ rank: 1, label: "Marc", employeeId: expect.any(String), employeeName: "Marc Durand", score: "4", reward: "Une place de cinéma" }]);
    const notesOf = async (u: string) => db.select().from(schema.notifications).where(and(eq(schema.notifications.organizationId, A.org.id), eq(schema.notifications.userId, u)));
    // V2 §12 : la clôture demande la validation finale ; aucune récompense annoncée avant.
    expect((await notesOf(A.userId)).filter((n) => n.title.startsWith("À valider :"))).toHaveLength(2);
    expect((await notesOf(marcUser)).filter((n) => n.title.includes("Résultat :"))).toHaveLength(0);
    // Correction de caisse après la clôture (une bière remboursée) : prise en compte à la validation.
    const [batch] = await db.select({ id: schema.salesImportBatches.id }).from(schema.salesImportBatches).where(eq(schema.salesImportBatches.establishmentId, est));
    await pool.query(`INSERT INTO sales_entries (organization_id, establishment_id, batch_id, business_date, ticket_ref, amount_ht, vat_rate, vat_amount, amount_ttc, row_hash, server_name, product, quantity, format_version)
      VALUES ($1, $2, $3, '2026-11-03', 'T-103-R', -5, 0.2, -1, -6, 'chall-remboursement', 'Marc', 'Bière', -1, 2)`, [A.org.id, est, batch!.id]);
    await expect(validateChallenge(as("chef"), c!.id, null)).rejects.toThrow(PermissionDeniedError);
    await validateChallenge(A.ctx, c!.id, "Vérifié avec la caisse");
    await expect(validateChallenge(A.ctx, c!.id, null)).rejects.toThrow(/déjà validé/);
    const [v] = (await listChallenges(A.ctx, [est])).filter((x) => x.name === "Bières de novembre");
    expect(v!.validatedAt).not.toBeNull();
    expect(v!.results![0]).toMatchObject({ rank: 1, label: "Marc", score: "3", reward: "Une place de cinéma" });
    expect((await notesOf(marcUser)).filter((n) => n.title.includes("Résultat : Bières de novembre"))).toHaveLength(1);
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "challenge.validate")));
    expect(audit).toHaveLength(1);
    const records = await challengeRecords(A.ctx, [est]);
    expect(records.find((r) => r.preset === "ca_heure")).toMatchObject({ holder: "Julie Martin", score: "4.96" });
    await deleteChallenge(A.ctx, c!.id);
    expect((await listChallenges(A.ctx, [est])).map((x) => x.name)).toEqual(["CA par heure"]);
  });

  it("application des salariés : visible, progression, classements jour / semaine / mois, confidentialité des montants (V2 §12)", async () => {
    const marcCtx: AccessContext = { userId: marcUser, organizationId: A.org.id, role: "staff", establishmentIds: null };
    const q = await createChallenge(A.ctx, { name: "Bières de la semaine", fromDay: "2026-11-02", toDay: "2026-11-08", establishmentId: est, metric: "quantite", keywords: "bière", rewards: [{ rank: 1, label: "Repas offert" }] });
    const t = await createChallenge(A.ctx, { name: "Ticket moyen", preset: "ticket_moyen", fromDay: "2026-11-02", toDay: "2026-11-08", establishmentId: est, metric: "ticket_moyen", keywords: "ignoré" });
    expect(t.keywords).toEqual([]);
    // Notification de lancement au salarié qui a un compte.
    const notes = await db.select().from(schema.notifications).where(and(eq(schema.notifications.organizationId, A.org.id), eq(schema.notifications.userId, marcUser)));
    expect(notes.filter((n) => n.title.includes("Nouveau challenge : Bières de la semaine") || n.title.includes("Nouveau challenge : Ticket moyen"))).toHaveLength(2);
    const list = await myChallenges(marcCtx, "2026-11-04");
    const beers = list.find((x) => x.id === q.id)!;
    expect(beers).toMatchObject({ state: "en_cours", timeLeft: "5 jours restants", illustration: "🎯", me: { rank: 1, score: "3", participants: 1 } }); // 4 bières − 1 remboursée
    expect(beers.rankings.map((r) => r.key)).toEqual(["challenge", "jour", "semaine", "mois"]);
    expect(beers.rankings.find((r) => r.key === "jour")!.lines).toEqual([]); // rien vendu le 04/11
    expect(beers.rankings.find((r) => r.key === "semaine")!.lines).toEqual([{ rank: 1, name: "Marc D.", me: true, score: "3" }]);
    // Ticket moyen : CA HT ÷ tickets distincts ; montant d'un collègue jamais montré au salarié.
    const tm = list.find((x) => x.id === t.id)!;
    const lines = tm.rankings[0]!.lines;
    expect(lines.find((l) => l.name === "Julie M.")).toMatchObject({ rank: 1, me: false, score: null });
    expect(lines.find((l) => l.me)).toMatchObject({ rank: 2, score: "9.39" }); // (13,18 + 15,00 + 5,00 − 5,00 remboursés) ÷ 3 tickets (le remboursement n'est pas un ticket)
    const b = await challengeBoard(A.ctx, t.id, "2026-11-04");
    expect(b.board.rows.map((r) => [r.label, r.score])).toEqual([["Julie", "34.69"], ["Marc", "9.39"]]);
    expect(b.rankings.map((r) => r.key)).toEqual(["jour", "semaine", "mois"]);
    // Masqué : disparaît de l'application.
    await setChallengeStaffVisible(A.ctx, t.id, false);
    expect((await myChallenges(marcCtx, "2026-11-04")).map((x) => x.id)).not.toContain(t.id);
    // Sans fiche salarié reliée : rien.
    expect(await myChallenges(A.ctx, "2026-11-04")).toEqual([]);
    // Rapport de la semaine : section « Challenges des serveurs ».
    const dig = await challengesDigest(A.ctx, [est], { from: "2026-11-02", to: "2026-11-08" }, "2026-11-09");
    expect(dig.find((d) => d.id === q.id)).toMatchObject({ podium: ["1. Marc Durand (3)"], status: "Terminé, à valider" });
    const rep = await managementReport(A.ctx, est, { from: "2026-11-02", to: "2026-11-08" }, "2026-11-09");
    expect(rep.sections.find((x) => x.key === "challenges")!.table!.rows.length).toBeGreaterThanOrEqual(2);
  });

  it("gros volume (TEC-001) : classement calculé en base au-delà du plafond du détail ligne à ligne, sans erreur", async () => {
    const { SALES_DETAIL_MAX_LINES } = await import("@/lib/services/sales");
    const co = await createCompany(A.ctx, { legalName: "Volume SAS" });
    const est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Grande brasserie" })).id;
    const r = await importSalesFile(A.ctx, { establishmentId: est2, fileName: "ventes-v2.csv", content: FIXTURE, today: "2026-11-29" });
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    const [b] = await db.select({ id: schema.salesImportBatches.id }).from(schema.salesImportBatches).where(eq(schema.salesImportBatches.establishmentId, est2));
    const n = SALES_DETAIL_MAX_LINES + 1; // impair : (n + 1) / 2 lignes avec quantité 2, (n - 1) / 2 sans quantité
    await pool.query(`INSERT INTO sales_entries (organization_id, establishment_id, batch_id, business_date, ticket_ref, amount_ht, vat_rate, vat_amount, amount_ttc, row_hash, server_name, product, quantity)
      SELECT $1, $2, $3, DATE '2026-12-01' + (g % 31), 'D-' || g, 10, 0.1, 1, 11, 'chall-volume-' || g, CASE WHEN g % 5 = 0 THEN ' Marc ' ELSE 'Marc' END, 'Bière pression', CASE WHEN g % 2 = 1 THEN 2 END
      FROM generate_series(1, $4::int) g`, [A.org.id, est2, b!.id, n]);
    const c = await createChallenge(A.ctx, { name: "Bières de décembre", fromDay: "2026-12-01", toDay: "2026-12-31", establishmentId: est2, metric: "quantite", keywords: "bière" });
    const { board } = await challengeBoard(A.ctx, c.id, "2026-12-15");
    expect(board.rows).toHaveLength(1);
    expect(board.rows[0]).toMatchObject({ label: "Marc", rank: 1, lines: n, linesWithoutQuantity: (n - 1) / 2, score: String((n + 1) + (n - 1) / 2), ht: `${n * 10}.00` });
    expect(board.matchedLines).toBe(n);
    expect(board.warnings.join(" ")).toMatch(new RegExp(`${(n - 1) / 2} ligne\\(s\\) sans quantité`));
    // Clôture du même challenge : pas d'erreur de volume, classement figé.
    expect((await runChallengeClosing("2027-01-01")).closed).toBe(3); // + les deux challenges de la semaine du 02/11
    const [done] = (await listChallenges(A.ctx, [est2]));
    expect(done!.results).toEqual([expect.objectContaining({ rank: 1, label: "Marc", score: String((n + 1) + (n - 1) / 2) })]);
  }, 120_000);
});
