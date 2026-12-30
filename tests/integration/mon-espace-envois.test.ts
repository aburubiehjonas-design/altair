import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { decideAdvance } from "@/lib/services/team/payroll-deductions";
import { loadAccessContext } from "@/lib/services/core/access";
import { withTenant } from "@/lib/db/tenant";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Chantier appli Planning du 23/12 : un formulaire de Mon espace renvoyé après une coupure ne s'enregistre qu'une fois. */
const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/web/mail-after", () => ({ deliverAfterResponse: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => ({ ctx: session.ctx }),
  requestMeta: async () => ({ ip: "203.0.113.9", userAgent: "vitest" }),
}));
import {
  cancelMyRequestAction,
  completeMyFileAction,
  requestCorrectionAction,
  requestMyAbsenceAction,
  saveMyAvailabilityAction,
  updateMyContactAction,
} from "@/app/mon-planning/espace-actions";
import {
  cancelMyAdvanceAction,
  declareNoPassAction,
  requestAdvanceAction,
  saveMySignatureAction,
  signMyPeriodAction,
  submitMyPassAction,
  uploadMyFileAction,
} from "@/app/mon-planning/actions";
import { CLE_ENVOI } from "@/lib/web/coupure-reseau";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let me: string;
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
const future = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const form = (values: Record<string, string | File>, key?: string) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  if (key) f.set(CLE_ENVOI, key);
  return f;
};
const audits = async (action: string) =>
  (
    await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, action)))
  ).length;
const requests = () =>
  db.select().from(schema.absenceRequests).where(eq(schema.absenceRequests.organizationId, A.org.id));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Envois");
  const co = await createCompany(A.ctx, { legalName: "Envois SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Envois Paris" })).id;
  me = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lou",
      birthName: "Exemple",
      email: "lou@test.local",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12,5",
      },
    })
  ).id;
  const access = await grantEmployeeAccess(A.ctx, me);
  const s = await acceptInvite(access.token!, "MotDePasseSalarie-2026", { ip: "203.0.113.9", userAgent: "vitest" });
  session.ctx = await loadAccessContext(s.userId, A.org.id);
});
afterAll(async () => {
  await pool.end();
});

/** Comme `requirePage` : l'organisation de la session est posée avant l'action, la clé d'envoi est gardée pour elle. */
const renvoyer = (action: typeof uploadMyFileAction, f: FormData) =>
  withTenant(A.org.id, () => action(null as never, f));

describe("Mon espace : renvoi après une coupure", () => {
  it("une demande de correction renvoyée avec la même clé n'est faite qu'une fois", async () => {
    const values = { field: "iban", message: "Nouvelle banque" };
    const key = randomUUID();
    const first = await renvoyer(requestCorrectionAction, form(values, key));
    const again = await renvoyer(requestCorrectionAction, form(values, key));
    expect(first).toEqual({ status: "success", message: "Demande envoyée à votre responsable." });
    expect(again).toEqual(first);
    expect(await audits("employee.correction_request")).toBe(1);
    // Une nouvelle demande, volontaire, passe.
    await renvoyer(requestCorrectionAction, form(values, randomUUID()));
    expect(await audits("employee.correction_request")).toBe(2);
  });

  it("une demande d'absence renvoyée ne crée qu'une ligne, puis s'annule", async () => {
    const f = () => form({ kind: "conge_paye", startDate: future(40), endDate: future(41), comment: "" }, key);
    const key = randomUUID();
    expect(await renvoyer(requestMyAbsenceAction, f())).toMatchObject({ status: "success" });
    expect(await renvoyer(requestMyAbsenceAction, f())).toMatchObject({ status: "success" });
    const rows = await requests();
    expect(rows).toHaveLength(1);
    expect(await cancelMyRequestAction(null as never, form({ id: rows[0]!.id }))).toMatchObject({ status: "success" });
    // Deuxième appui après une coupure : confirmé (tour 172), et la page se remet à jour.
    vi.mocked(revalidatePath).mockClear();
    expect(await cancelMyRequestAction(null as never, form({ id: rows[0]!.id }))).toMatchObject({ status: "success" });
    expect(revalidatePath).toHaveBeenCalledWith("/mon-planning/absences");
  });

  it("un document renvoyé n'est déposé qu'une fois", async () => {
    const key = randomUUID();
    const f = () =>
      form({ category: "sante", title: "Arrêt", file: new File([PDF], "arret.pdf", { type: "application/pdf" }) }, key);
    const first = await renvoyer(uploadMyFileAction, f());
    expect(await renvoyer(uploadMyFileAction, f())).toEqual(first);
    const files = await db.select().from(schema.employeeFiles).where(eq(schema.employeeFiles.employeeId, me));
    expect({ first, n: files.length }).toEqual({
      first: { status: "success", message: "Document envoyé à votre responsable." },
      n: 1,
    });
  });
});

describe("Mon espace : corriger une demande déjà envoyée", () => {
  const month = future(0).slice(0, 7);
  const ask = (amount: string) => requestAdvanceAction(null as never, form({ month, amount }));
  const cancel = (id: string) => cancelMyAdvanceAction(null as never, form({ id }));
  const advances = () =>
    db.select().from(schema.payrollDeductions).where(eq(schema.payrollDeductions.organizationId, A.org.id));

  it("un acompte mal tapé se retire, puis se redemande au bon montant", async () => {
    // Le message relit le montant et le mois : la faute de frappe se voit tout de suite (tour 45).
    expect(await ask("3000")).toMatchObject({
      status: "success",
      message: expect.stringMatching(
        /^Demande envoyée à votre responsable\. Vous demandez 3\s000 € pour \S+ 2\d{3}\.$/,
      ),
    });
    expect(await ask("300")).toMatchObject({ status: "error", message: /déjà demandé un acompte pour ce mois/ });
    const [wrong] = await advances();
    expect(await cancel(wrong!.id)).toEqual({ status: "success", message: "Demande retirée." });
    // Renvoyé après une coupure de réseau : déjà retirée, confirmé sans deuxième trace (tour 172).
    expect(await cancel(wrong!.id)).toEqual({ status: "success", message: "Demande retirée." });
    await expect(decideAdvance(A.ctx, wrong!.id, true)).rejects.toThrow(/introuvable/);
    expect(await cancel("abc")).toMatchObject({ status: "error", message: /introuvable/ });
    expect(await audits("payroll.acompte.cancel")).toBe(1);
    // L'alerte du responsable n'attend plus.
    const unread = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.kind, "acompte_demande"), isNull(schema.notifications.readAt)));
    expect(unread).toHaveLength(0);
    expect(await ask("300")).toMatchObject({ status: "success" });
    const [right] = await advances();
    // Accepté par la direction : le salarié ne peut plus le retirer lui-même.
    await decideAdvance(A.ctx, right!.id, true);
    await decideAdvance(A.ctx, right!.id, true); // même réponse renvoyée après une coupure
    expect(await audits("payroll.acompte.accept")).toBe(1);
    await expect(decideAdvance(A.ctx, right!.id, false)).rejects.toThrow(/déjà été acceptée/);
    expect(await cancel(right!.id)).toMatchObject({ status: "error", message: /en attente/ });
    expect((await advances()).map((a) => [a.amount, a.status])).toEqual([[expect.stringMatching(/^300/), "accepte"]]);
  });

  it("deux demandes d'absence en attente ne se chevauchent pas, sauf matin et après-midi", async () => {
    const absence = (v: Record<string, string>) =>
      requestMyAbsenceAction(null as never, form({ kind: "conge_paye", ...v }));
    const fr = (d: string) => d.split("-").reverse().join("/");
    // Les dates demandées sont redites, et une année tapée de travers est refusée (tour 79).
    expect(await absence({ startDate: future(50), endDate: future(54) })).toEqual({
      status: "success",
      message: `Demande envoyée à votre responsable : Congé payé du ${fr(future(50))} au ${fr(future(54))}.`,
    });
    expect(await absence({ startDate: future(800) })).toMatchObject({ status: "error", message: /vérifiez l'année/ });
    expect(await absence({ startDate: future(52), endDate: future(56) })).toMatchObject({
      status: "error",
      message: /couvre déjà ces jours \(Congé payé du .* annulez-la d'abord/,
    });
    expect(await absence({ startDate: future(55), endDate: future(56) })).toMatchObject({ status: "success" });
    expect(await absence({ startDate: future(60), part: "matin" })).toMatchObject({ status: "success" });
    expect(await absence({ startDate: future(60), part: "apres_midi", kind: "sans_solde" })).toMatchObject({
      status: "success",
    });
    // Annulée, la première libère ses jours.
    const first = (await requests()).find((r) => r.startDate === future(50))!;
    await cancelMyRequestAction(null as never, form({ id: first.id }));
    expect(await absence({ startDate: future(51), endDate: future(54) })).toMatchObject({ status: "success" });
  });
});

describe("Mon espace : justificatif de transport relu après l'envoi (appli Planning, tour 78)", () => {
  it("le type, le prix et les dates envoyés sont redits au salarié", async () => {
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0x78])], "navigo.jpg", { type: "image/jpeg" });
    expect(
      await submitMyPassAction(
        null as never,
        form({ file: photo, kind: "navigo_mois", amount: "90,80", coverStart: "2026-11-01", coverEnd: "2026-11-30" }),
      ),
    ).toMatchObject({
      status: "success",
      message: expect.stringMatching(
        /^Envoyé à votre responsable\. Navigo mois, 90,80\s€, du 01\/11\/2026 au 30\/11\/2026\.$/,
      ),
    });
  });
});

describe("Mon espace : saisies refusées avec un message clair", () => {
  it("sans fichier, sans montant, sans information choisie", async () => {
    expect(await uploadMyFileAction(null as never, form({}))).toMatchObject({ message: /Choisissez un fichier/ });
    expect(await submitMyPassAction(null as never, form({}))).toMatchObject({ message: /Prenez une photo/ });
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], "navigo.jpg", { type: "image/jpeg" });
    expect(await submitMyPassAction(null as never, form({ file: photo }))).toMatchObject({
      message: /prix et les dates/,
    });
    expect(await requestAdvanceAction(null as never, form({ month: "2026-12", amount: "" }))).toMatchObject({
      status: "error",
    });
    expect(await requestCorrectionAction(null as never, form({ field: "salaire" }))).toMatchObject({
      message: "Choisissez l'information à corriger.",
    });
    expect(await requestMyAbsenceAction(null as never, form({ kind: "inconnu" }))).toMatchObject({ status: "error" });
    expect(await cancelMyRequestAction(null as never, form({ id: "x" }))).toMatchObject({
      message: expect.stringContaining("Demande introuvable."),
    });
    expect(await signMyPeriodAction(null as never, form({ periode: "x" }))).toMatchObject({ status: "error" });
    expect(await saveMySignatureAction(null as never, form({}))).toMatchObject({ status: "error" });
  });

  it("coordonnées, disponibilités, fiche et transport enregistrés", async () => {
    expect(await updateMyContactAction(null as never, form({ phone: "0600000000" }))).toMatchObject({
      status: "success",
    });
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, me));
    expect(e!.phone?.replace(/\D/g, "")).toMatch(/600000000$/);
    const days = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [`s${d}`, "disponible"]));
    expect(await saveMyAvailabilityAction(null as never, form(days))).toMatchObject({ status: "success" });
    // Rien de changé : le responsable n'est pas dérangé. Un jour changé : il est prévenu (tour 82).
    const told = async () =>
      (await db.select().from(schema.notifications).where(eq(schema.notifications.organizationId, A.org.id)))
        .filter((n) => n.title.includes("a changé ses disponibilités"))
        .map((n) => n.body);
    expect(await told()).toEqual([]);
    expect(
      await saveMyAvailabilityAction(null as never, form({ ...days, s2: "indisponible", note2: "fac" })),
    ).toMatchObject({ status: "success" });
    expect(await told()).toEqual(["Chaque semaine, mardi : indisponible."]);
    expect(await completeMyFileAction(null as never, form({ birthPlace: "Paris" }))).toHaveProperty("status");
    expect(await declareNoPassAction(null as never, form({ month: "2026-12" }))).toHaveProperty("status");
  });

  it("contrat terminé : pas d'acompte sur un mois sans paie, ni d'absence (appli Planning, tour 75)", async () => {
    const C = schema.employeeContracts;
    const before = await db.select().from(C).where(eq(C.employeeId, me));
    expect(before.length).toBeGreaterThan(0);
    const last = future(-40);
    await db
      .update(C)
      .set({ startDate: future(-200), endDate: last })
      .where(eq(C.employeeId, me));
    const fr = last.split("-").reverse().join("/");
    expect(
      await requestAdvanceAction(null as never, form({ month: future(32).slice(0, 7), amount: "100" })),
    ).toMatchObject({ status: "error", message: expect.stringContaining(`Votre contrat s'est terminé le ${fr}`) });
    expect(
      await requestMyAbsenceAction(null as never, form({ kind: "conge_paye", startDate: future(3) })),
    ).toMatchObject({ status: "error", message: expect.stringContaining(`Votre contrat s'est terminé le ${fr}`) });
    for (const c of before)
      await db.update(C).set({ startDate: c.startDate, endDate: c.endDate }).where(eq(C.id, c.id));
  });

  it("un compte sans fiche salarié ne peut pas demander d'acompte", async () => {
    const mine = session.ctx;
    session.ctx = A.ctx;
    const r = await requestAdvanceAction(null as never, form({ month: "2026-12", amount: "100" }));
    session.ctx = mine;
    expect(r).toMatchObject({ status: "error" });
    expect((r as { message: string }).message).not.toMatch(/Erreur technique/);
  });
});
