/** v0.267 : acomptes (demande du salarié, décision), saisies sur salaire, repas AN par jour dans l'export du mois. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { monthPlanningData, monthPlanningPdf, monthPlanningXlsx } from "@/lib/services/team/planning-export-mois";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { loadAccessContext } from "@/lib/services/core/access";
import {
  PayrollDeductionError,
  createDeduction,
  decideAdvance,
  deleteDeduction,
  listDeductions,
  markAdvancePaid,
  monthDeductions,
  myAdvances,
  requestAdvance,
} from "@/lib/services/team/payroll-deductions";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { testPngDataUrl } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lina: string, tom: string, linaCtx: AccessContext;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Acompte");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Acompte SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Acompte Paris" })).id;
  const contract = {
    kind: "cdi",
    startDate: "2026-01-05",
    position: "Serveur",
    weeklyHours: "35",
    hourlyRateGross: "13",
  } as const;
  lina = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      email: "lina@exemple.test",
      contract,
    })
  ).id;
  tom = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Tom",
      birthName: "Fictif",
      contract: { ...contract, position: "Chef de partie" },
    })
  ).id;
  const g = await grantEmployeeAccess(A.ctx, lina);
  const s = await acceptInvite(g.token!, "MotDePasse-Essai-1", { ip: "203.0.113.9", userAgent: "vitest" });
  linaCtx = (await loadAccessContext(s.userId, A.org.id))!;
});
afterAll(async () => {
  await pool.end();
});

describe("acomptes et saisies sur salaire", () => {
  it("le salarié demande, la direction accepte ; une seule demande en attente par mois", async () => {
    const r = await requestAdvance(linaCtx, { month: "2026-12", amount: "300", note: "Loyer" });
    expect(r.status).toBe("demande");
    await expect(requestAdvance(linaCtx, { month: "2026-12", amount: "100" })).rejects.toThrow(PayrollDeductionError);
    await expect(requestAdvance(linaCtx, { month: "2026-12", amount: "0" })).rejects.toThrow();
    expect((await myAdvances(linaCtx)).map((a) => a.status)).toEqual(["demande"]);
    const l = await listDeductions(A.ctx, est, "2026-12");
    expect(l.pending).toHaveLength(1);
    await expect(decideAdvance({ ...A.ctx, role: "manager" }, r.id, true)).rejects.toThrow(PermissionDeniedError);
    await expect(decideAdvance(B.ctx, r.id, true)).rejects.toThrow(PayrollDeductionError);
    const unread = async () =>
      (
        await db
          .select()
          .from(schema.notifications)
          .where(and(eq(schema.notifications.kind, "acompte_demande"), isNull(schema.notifications.readAt)))
      ).length;
    const before = await unread();
    await decideAdvance(A.ctx, r.id, true);
    expect([before, await unread()]).toEqual([1, 0]);
    await expect(decideAdvance(A.ctx, r.id, false)).rejects.toThrow(/déjà/);
    expect((await myAdvances(linaCtx))[0]!.status).toBe("accepte");
    const log = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "payroll.acompte.accept")));
    expect(log).toHaveLength(1);
  });

  it("acompte accordé puis supprimé : jamais s'il vient d'être versé, et le salarié est prévenu (C02-123)", async () => {
    const annonces = () =>
      db
        .select({ title: schema.notifications.title, body: schema.notifications.body })
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, linaCtx.userId), eq(schema.notifications.title, "Acompte annulé")));
    const r = await requestAdvance(linaCtx, { month: "2027-01", amount: "120" });
    await decideAdvance(A.ctx, r.id, true);
    // Un collègue note le versement pendant que l'autre page affiche encore « à verser ».
    await markAdvancePaid(A.ctx, r.id, "2027-01-10");
    await expect(deleteDeduction(A.ctx, r.id, db, { unpaidOnly: true })).rejects.toThrow(/noté versé/);
    expect((await myAdvances(linaCtx)).some((a) => a.id === r.id)).toBe(true);
    expect(await annonces()).toEqual([]);
    await markAdvancePaid(A.ctx, r.id, null);
    await deleteDeduction(A.ctx, r.id, db, { unpaidOnly: true });
    expect((await myAdvances(linaCtx)).some((a) => a.id === r.id)).toBe(false);
    expect(await annonces()).toEqual([
      {
        title: "Acompte annulé",
        body: "120 € sur la paie de janvier 2027 : il ne sera pas déduit de votre paie",
      },
    ]);
  });

  it("acompte versé : le salarié l'apprend, une seule fois ; versement annulé, l'annonce n'est plus à lire (tour 116)", async () => {
    const annonces = (userId: string, body: string) =>
      db
        .select({ body: schema.notifications.body, readAt: schema.notifications.readAt })
        .from(schema.notifications)
        .where(
          and(
            eq(schema.notifications.userId, userId),
            eq(schema.notifications.title, "Acompte versé"),
            eq(schema.notifications.body, body),
          ),
        );
    const premier = "80 € sur la paie de janvier 2027, versé le 12/01/2027";
    const r = await requestAdvance(linaCtx, { month: "2027-01", amount: "80" });
    await decideAdvance(A.ctx, r.id, true);
    await markAdvancePaid(A.ctx, r.id, "2027-01-12");
    await markAdvancePaid(A.ctx, r.id, "2027-01-12");
    expect((await annonces(linaCtx.userId, premier)).map((n) => n.readAt)).toEqual([null]);
    await markAdvancePaid(A.ctx, r.id, null);
    expect((await annonces(linaCtx.userId, premier)).filter((n) => n.readAt === null)).toEqual([]);
    await markAdvancePaid(A.ctx, r.id, "2027-01-14");
    expect(await annonces(linaCtx.userId, "80 € sur la paie de janvier 2027, versé le 14/01/2027")).toHaveLength(1);
    expect((await myAdvances(linaCtx)).find((a) => a.id === r.id)?.paidOn).toBe("2027-01-14");
    await markAdvancePaid(A.ctx, r.id, null);
    await deleteDeduction(A.ctx, r.id, db, { unpaidOnly: true });
  });

  it("versement annulé après lecture : le salarié l'apprend ; supprimé : une seule alerte non lue, « annulé » (C16-308)", async () => {
    const N = schema.notifications;
    const bells = () =>
      db
        .select({ title: N.title, readAt: N.readAt })
        .from(N)
        .where(
          and(
            eq(N.userId, linaCtx.userId),
            eq(N.kind, "acompte_reponse"),
            sql`${N.body} like '65 € sur la paie de février 2027%'`,
          ),
        )
        .orderBy(N.createdAt);
    const r = await requestAdvance(linaCtx, { month: "2027-02", amount: "65" });
    await decideAdvance(A.ctx, r.id, true);
    await markAdvancePaid(A.ctx, r.id, "2027-02-12");
    // « Acceptée », jamais ouverte, est remplacée par « versé ».
    expect((await bells()).filter((n) => !n.readAt).map((n) => n.title)).toEqual(["Acompte versé"]);
    await db
      .update(N)
      .set({ readAt: new Date() })
      .where(and(eq(N.userId, linaCtx.userId), eq(N.title, "Acompte versé")));
    await markAdvancePaid(A.ctx, r.id, null);
    expect((await bells()).filter((n) => !n.readAt).map((n) => n.title)).toEqual(["Versement de l'acompte annulé"]);
    await deleteDeduction(A.ctx, r.id, db, { unpaidOnly: true });
    expect((await bells()).filter((n) => !n.readAt).map((n) => n.title)).toEqual(["Acompte annulé"]);
  });

  it("saisie sur salaire sur une période, totaux du mois au centime", async () => {
    await expect(
      createDeduction(A.ctx, {
        establishmentId: est,
        employeeId: tom,
        kind: "saisie",
        monthFrom: "2026-11",
        amount: "152,40",
      }),
    ).rejects.toThrow(/Créancier/);
    const sz = await createDeduction(A.ctx, {
      establishmentId: est,
      employeeId: tom,
      kind: "saisie",
      monthFrom: "2026-11",
      monthTo: "2027-03",
      amount: "152,40",
      creditor: "Trésor public",
    });
    await createDeduction(A.ctx, {
      establishmentId: est,
      employeeId: lina,
      kind: "acompte",
      monthFrom: "2026-12",
      amount: "50,05",
    });
    const m = await monthDeductions(A.ctx, [est], "2026-12");
    expect(m.get(lina)).toEqual({ acompte: 35005n, saisie: 0n });
    expect(m.get(tom)).toEqual({ acompte: 0n, saisie: 15240n });
    expect((await monthDeductions(A.ctx, [est], "2027-04")).size).toBe(0);
    await expect(
      createDeduction(B.ctx, {
        establishmentId: est,
        employeeId: tom,
        kind: "acompte",
        monthFrom: "2026-12",
        amount: "10",
      }),
    ).rejects.toThrow();
    await deleteDeduction(A.ctx, sz.id);
    expect((await monthDeductions(A.ctx, [est], "2026-12")).get(tom)).toBeUndefined();
    await createDeduction(A.ctx, {
      establishmentId: est,
      employeeId: tom,
      kind: "saisie",
      monthFrom: "2026-12",
      amount: "152,40",
      creditor: "Trésor public",
    });
  });

  it("export du mois : repas par jour et nombre du mois, colonnes acompte et saisie (direction seulement)", async () => {
    const s1 = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: lina,
      date: "2026-12-07",
      startTime: "11:00",
      endTime: "15:00",
      meals: 1,
    });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: lina,
      date: "2026-12-08",
      startTime: "11:00",
      endTime: "15:00",
    });
    await updateShift(A.ctx, s1.id, {
      establishmentId: est,
      employeeId: lina,
      date: "2026-12-07",
      startTime: "11:00",
      endTime: "15:00",
      meals: "2",
    });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: tom,
      date: "2026-12-09",
      startTime: "18:00",
      endTime: "23:00",
      meals: 1,
    });
    const data = await monthPlanningData(A.ctx, est, "2026-12");
    const rows = data.groups.flatMap((g) => g.rows);
    const l = rows.find((r) => r.name === "Lina Exemple")!,
      t = rows.find((r) => r.name === "Tom Fictif")!;
    expect(l.cells[6]!.meals).toBe(2);
    expect(l.cells[7]!.meals).toBeUndefined();
    expect(l.meals).toBe(2);
    expect(l.acompte).toBe("350,05 €");
    expect(t.saisie).toBe("152,40 €");
    expect(t.meals).toBe(1);
    // Responsable sans droit aux montants : pas de colonnes Acompte / Saisie.
    const mgr = await monthPlanningData({ ...A.ctx, role: "manager" }, est, "2026-12");
    expect(mgr.groups.flatMap((g) => g.rows).every((r) => r.acompte === undefined)).toBe(true);
    const x = await monthPlanningXlsx(A.ctx, est, "2026-12");
    const sheet = strFromU8(unzipSync(x.bytes)["xl/worksheets/sheet1.xml"]!);
    const pdf = await monthPlanningPdf(A.ctx, est, "2026-12");
    expect(Buffer.from(pdf.bytes).subarray(0, 4).toString()).toBe("%PDF");
    for (const s of [
      "Repas AN (nb)",
      "Acompte",
      "Saisie sur salaire",
      "350,05 €",
      "152,40 €",
      "4h 🍽",
      "Règles de paie",
    ])
      expect(sheet).toContain(s);
  });
});

describe("signature du planning par semaine ou par mois (v0.272)", () => {
  it("envoi par le responsable, signature tracée une fois puis d'un clic, mois qui couvre la semaine, re-signature, journal de preuve", async () => {
    const S = {
      ...(await import("@/lib/services/team/planning-signatures")),
      ...(await import("@/lib/services/team/planning-signatures-salarie")),
      ...(await import("@/lib/services/team/planning-signatures-commun")),
    };
    const PNG = testPngDataUrl(200, 80);
    const meta = { ip: "203.0.113.7", userAgent: "Test/1.0 (iPhone)" };
    const monday = "2027-01-04";
    const sh = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: lina,
      date: "2027-01-05",
      startTime: "11:00",
      endTime: "15:00",
    });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: tom,
      date: "2027-01-06",
      startTime: "18:00",
      endTime: "23:00",
    });
    expect(S.periodBounds("mois", "2027-02-14")).toEqual({ start: "2027-02-01", end: "2027-02-28" });
    expect(S.periodBounds("semaine", "2027-01-07")).toEqual({ start: monday, end: "2027-01-10" });

    let st = await S.weekSignatures(A.ctx, est, monday);
    expect(st.get(lina)!.status).toBe("non_envoye");
    // Pas encore envoyée : impossible de signer.
    await expect(S.signMyPeriod(linaCtx, "semaine", monday, PNG, meta)).rejects.toThrow(S.PlanningSignatureError);
    const c = await S.signatureCandidates(A.ctx, est, "semaine", "2027-01-08");
    expect(c.candidates.find((x) => x.id === tom)!).toMatchObject({ canSign: false, accessToFix: true }); // pas d'accès Mon planning
    await expect(S.sendForSignature(A.ctx, est, "semaine", monday, [tom])).rejects.toThrow(/Aucun salarié/);
    expect((await S.sendForSignature(A.ctx, est, "semaine", monday, [lina, tom])).sent).toBe(1);
    expect((await S.weekSignatures(A.ctx, est, monday)).get(lina)!.status).toBe("envoye");
    const pending = await S.myPendingSignatures(linaCtx);
    expect(pending[0]!.days).toHaveLength(7);
    expect(pending[0]!.days[1]!.text).toBe("11:00 – 15:00");
    expect(pending[0]!.total).toBe("4h");

    // Première signature : tracé obligatoire, puis gardé.
    expect(await S.mySignatureOnFile(linaCtx)).toBeNull();
    await expect(S.signMyPeriod(linaCtx, "semaine", monday, null, meta)).rejects.toThrow(/Tracez/);
    // Horaires changés depuis l'ouverture de la page : rien n'est signé (appli Planning, tour 10).
    await expect(S.signMyPeriod(linaCtx, "semaine", monday, PNG, meta, undefined, "ancienne")).rejects.toThrow(
      /viennent d'être modifiés/,
    );
    await S.signMyPeriod(linaCtx, "semaine", monday, PNG, meta, undefined, pending[0]!.hash);
    expect(await S.mySignatureOnFile(linaCtx)).not.toBeNull();
    st = await S.weekSignatures(A.ctx, est, monday);
    expect(st.get(lina)!.status).toBe("signe");

    // Modification : à re-signer, puis un clic suffit (signature gardée).
    await updateShift(A.ctx, sh.id, {
      establishmentId: est,
      employeeId: lina,
      date: "2027-01-05",
      startTime: "11:30",
      endTime: "15:00",
    });
    expect((await S.weekSignatures(A.ctx, est, monday)).get(lina)!.status).toBe("a_resigner");
    await S.sendForSignature(A.ctx, est, "semaine", monday, [lina]);
    // C16-204 : la relance remplace la demande encore non lue.
    await S.sendForSignature(A.ctx, est, "semaine", monday, [lina]);
    const N = schema.notifications;
    const toSign = await db
      .select({ href: N.href })
      .from(N)
      .where(and(eq(N.userId, linaCtx.userId), eq(N.kind, "planning"), isNull(N.readAt)));
    expect(toSign.filter((n) => n.href?.startsWith("/mon-planning/signer?periode=semaine"))).toHaveLength(1);
    await S.signMyPeriod(linaCtx, "semaine", monday, null, meta);
    expect((await S.weekSignatures(A.ctx, est, monday)).get(lina)!.status).toBe("signe");

    // Mois : la semaine du 11 au 17 janvier est couverte par la signature de janvier.
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: lina,
      date: "2027-01-12",
      startTime: "10:00",
      endTime: "15:00",
    });
    expect((await S.weekSignatures(A.ctx, est, "2027-01-11")).get(lina)!.status).toBe("non_envoye");
    await S.sendForSignature(A.ctx, est, "mois", "2027-01-20", [lina]);
    await S.signMyPeriod(linaCtx, "mois", "2027-01-01", null, meta);
    const viaMonth = (await S.weekSignatures(A.ctx, est, "2027-01-11")).get(lina)!;
    expect(viaMonth.status).toBe("signe");
    expect(viaMonth.via).toBe("mois");

    // Journal de preuve.
    const log = await S.signatureLog(A.ctx, lina);
    expect(log).toHaveLength(2);
    expect(log[0]!.ip).toBe("203.0.113.7");
    expect(log[0]!.userAgent).toContain("iPhone");
    expect(log[0]!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(log.map((l) => l.label)).toContain("mois de janvier 2027");
    await expect(S.weekSignatures(B.ctx, est, monday)).rejects.toThrow();
  });
});
