import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createUser } from "@/lib/services/core/auth";
import {
  getQrEnabled,
  kioskQrToken,
  punchQr,
  qrOtherCompany,
  qrPunchInfo,
  setQrEnabled,
} from "@/lib/services/team/clock-qr";
import { getPhotoMode } from "@/lib/services/team/clock-preuves";
import { PermissionDeniedError, ROLE_PERMISSIONS, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

const SIG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, staff: AccessContext, other: AccessContext;
const NOW = new Date("2026-11-23T10:00:05+01:00");
const later = (s: number) => new Date(NOW.getTime() + s * 1000);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("QrPointage");
  B = await makeTenant("QrAutre");
  const co = await createCompany(A.ctx, { legalName: "QR SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot QR" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Annexe" })).id;
  const eva = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  const userId = await createUser({ email: "eva.qr@test.local", displayName: "Eva", password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role: "staff" });
  await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, eva));
  staff = { userId, organizationId: A.org.id, role: "staff", establishmentIds: [] };
  const lonelyId = await createUser({
    email: "sans.fiche@test.local",
    displayName: "Sans fiche",
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId: lonelyId, organizationId: A.org.id, role: "staff" });
  other = { userId: lonelyId, organizationId: A.org.id, role: "staff", establishmentIds: [] };
});
afterAll(async () => {
  await pool.end();
});

describe("pointage par QR code", () => {
  it("coupé par défaut ; activation par un responsable seulement", async () => {
    expect(await getQrEnabled(A.ctx, est)).toBe(false);
    expect(await kioskQrToken(A.ctx, est, NOW)).toBeNull();
    await expect(setQrEnabled(staff, est, true)).rejects.toThrow(PermissionDeniedError);
    await expect(setQrEnabled(B.ctx, est, true)).rejects.toThrow();
    await setQrEnabled(A.ctx, est, true);
    expect(await getQrEnabled(A.ctx, est)).toBe(true);
    // C07-243 : « Ouvrir la borne » retiré à un responsable, sa page de réglages tombait en erreur.
    const sansBorne = new Set(ROLE_PERMISSIONS.director);
    sansBorne.delete("clock.kiosk");
    const reglage = { ...A.ctx, role: "director" as const, permissions: sansBorne };
    expect(await getQrEnabled(reglage, est)).toBe(true);
    expect(await getPhotoMode(reglage, est)).toBe(await getPhotoMode(A.ctx, est));
    await expect(getPhotoMode(staff, est)).rejects.toThrow(PermissionDeniedError);
    await expect(getQrEnabled(staff, est)).rejects.toThrow(PermissionDeniedError);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "clock.qr_settings")));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ before: { enabled: false }, after: { enabled: true } });
  });

  it("le code change toutes les 30 s et n'est accepté que 2 minutes", async () => {
    const a = (await kioskQrToken(A.ctx, est, NOW))!;
    expect(a.refreshInMs).toBe(25_000);
    expect((await kioskQrToken(A.ctx, est, later(10)))!.token).toBe(a.token);
    expect((await kioskQrToken(A.ctx, est, later(30)))!.token).not.toBe(a.token);
    expect(await qrPunchInfo(staff, est, a.token, later(100))).toMatchObject({
      firstName: "Eva",
      state: "absent",
      next: ["in"],
      establishmentName: "Bistrot QR",
    });
    await expect(qrPunchInfo(staff, est, a.token, later(130))).rejects.toThrow(/expiré/);
    await expect(qrPunchInfo(staff, est, "faux-code", NOW)).rejects.toThrow(/expiré/);
    // Le code d'un établissement ne vaut pas pour un autre.
    await setQrEnabled(A.ctx, est2, true);
    await expect(qrPunchInfo(staff, est2, a.token, NOW)).rejects.toThrow();
  });

  it("pointe le salarié du compte connecté, source « qr », enchaînement imposé", async () => {
    const { token } = (await kioskQrToken(A.ctx, est, NOW))!;
    await expect(punchQr(other, { establishmentId: est, token, kind: "in" }, NOW, db, SIG)).rejects.toThrow(
      /ne trouve pas votre fiche salarié/,
    );
    // Une fiche ailleurs, sans shift ici ce jour-là : là, c'est bien le planning.
    await setQrEnabled(A.ctx, est2, true);
    const autre = (await kioskQrToken(A.ctx, est2, NOW))!;
    await expect(
      punchQr(staff, { establishmentId: est2, token: autre.token, kind: "in" }, NOW, db, SIG),
    ).rejects.toThrow(/vous ne travaillez pas ici aujourd'hui/);
    await expect(punchQr(staff, { establishmentId: est, token, kind: "out" }, NOW, db, SIG)).rejects.toThrow(
      /ne suit pas/,
    );
    // RH-08 (v0.542) : sans signature, refusé.
    await expect(punchQr(staff, { establishmentId: est, token, kind: "in" }, NOW)).rejects.toThrow(
      /Signature obligatoire/,
    );
    const r = await punchQr(staff, { establishmentId: est, token, kind: "in" }, NOW, db, SIG);
    const [sig] = await db
      .select()
      .from(schema.clockEventSignatures)
      .where(eq(schema.clockEventSignatures.eventId, r.id));
    expect(sig?.mime).toBe("image/png");
    expect(r).toMatchObject({ firstName: "Eva", kind: "in", time: "10:00" });
    const [ev] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.id, r.id));
    expect(ev).toMatchObject({ source: "qr", status: "ok", createdBy: staff.userId });
    await expect(
      punchQr(staff, { establishmentId: est, token, kind: "break_start" }, later(20), db, SIG),
    ).rejects.toThrow(/moins d'une minute/);
    expect(await qrPunchInfo(staff, est, token, later(20))).toMatchObject({ state: "present", since: "10:00" });
  });

  it("borne de l'autre société du salarié : reconnue avec un code valide seulement (appli Planning, tour 42)", async () => {
    const { token } = (await kioskQrToken(A.ctx, est, later(60)))!;
    const eva = { id: staff.userId, organizationId: B.org.id };
    // Session ouverte dans la société B, borne de la société A.
    expect(await qrOtherCompany(eva, est, token, later(60))).toBe(A.org.id);
    expect(await qrOtherCompany({ ...eva, organizationId: A.org.id }, est, token, later(60))).toBeNull();
    expect(await qrOtherCompany(eva, est, "faux-code", later(60))).toBeNull();
    expect(await qrOtherCompany(eva, est, token, later(400))).toBeNull();
    expect(await qrOtherCompany(eva, "pas-un-identifiant", token, later(60))).toBeNull();
    // Membre sans fiche salarié, puis personne d'une autre société : rien ne change.
    expect(await qrOtherCompany({ id: other.userId, organizationId: B.org.id }, est, token, later(60))).toBeNull();
    expect(await qrOtherCompany({ id: B.ctx.userId, organizationId: B.org.id }, est, token, later(60))).toBeNull();
  });

  it("désactivé : plus aucun pointage par QR code", async () => {
    const { token } = (await kioskQrToken(A.ctx, est, later(90)))!;
    await setQrEnabled(A.ctx, est, false);
    await expect(punchQr(staff, { establishmentId: est, token, kind: "out" }, later(95), db, SIG)).rejects.toThrow(
      /on ne pointe pas avec un QR code/,
    );
    expect(await kioskQrToken(A.ctx, est, later(95))).toBeNull();
  });
});
