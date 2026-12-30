import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { dayBoard, weekBoard } from "@/lib/services/team/clock-tableaux";
import type { AccessContext } from "@/lib/auth/permissions";
import { serviceDay } from "@/lib/team/clock";
import { todayParis } from "@/lib/web/scope";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { testPng } from "../fixtures/png";

// Données fictives uniquement. Routes de pointage (v0.894) : borne et téléphone.
const etat = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/auth/session", () => ({ routeSession: async () => etat.session }));

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, eva: string, max: string;
const PNG = Buffer.from(testPng()).toString("base64");
const session = (role: AccessContext["role"]) => ({
  ctx: { ...A.ctx, role },
  user: { id: A.ctx.userId },
  org: { id: A.ctx.organizationId },
  tablet: { id: "t" },
});
const envoyer = async (route: "borne" | "telephone", corps: unknown, type = "application/json") => {
  const { POST } =
    route === "borne"
      ? await import("@/app/tablette/borne/route")
      : await import("@/app/(app)/moi/pointer/envoi/route");
  const r = await POST(
    new Request("http://localhost/x", {
      method: "POST",
      headers: { "content-type": type },
      body: typeof corps === "string" ? corps : JSON.stringify(corps),
    }),
  );
  return { status: r.status, corps: (await r.json()) as Record<string, unknown> };
};
const salarie = async (firstName: string) =>
  (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName,
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    })
  ).id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Routes pointage");
  const co = await createCompany(A.ctx, { legalName: "Routes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Routes Paris" })).id;
  eva = await salarie("Eva");
  max = await salarie("Max");
  await db.update(schema.employees).set({ userId: A.ctx.userId }).where(eq(schema.employees.id, eva));
  await db.insert(schema.clockQrSettings).values({
    establishmentId: est,
    organizationId: A.ctx.organizationId,
    secret: "test",
    phoneEnabled: true,
  });
});
afterAll(async () => {
  await pool.end();
});

describe.each(["borne", "telephone"] as const)("route de pointage (%s) : demandes refusées", (route) => {
  it("format, session et demande inconnue", async () => {
    etat.session = null;
    expect((await envoyer(route, "a=1", "application/x-www-form-urlencoded")).status).toBe(415);
    expect((await envoyer(route, {})).status).toBe(401);
    etat.session = session("owner");
    expect((await envoyer(route, "pas du json")).status).toBe(400);
    expect((await envoyer(route, { demande: "autre", userId: A.ctx.userId })).status).toBe(400);
  });
});

describe("borne", () => {
  it("tableau, pointage, refus nommé et file hors ligne", async () => {
    etat.session = session("owner");
    const t = await envoyer("borne", { demande: "tableau", establishmentId: est });
    expect((t.corps.cards as unknown[]).length).toBe(2);
    expect(typeof t.corps.version).toBe("string");
    expect((await envoyer("borne", { demande: "tableau", establishmentId: crypto.randomUUID() })).status).toBe(403);
    const geste = { demande: "pointer", establishmentId: est, employeeId: max, kind: "in" };
    expect((await envoyer("borne", geste)).corps).toMatchObject({ ok: false });
    expect((await envoyer("borne", { ...geste, signature: PNG })).corps).toMatchObject({ ok: true, firstName: "Max" });
    const f = await envoyer("borne", {
      demande: "file",
      items: [null, { establishmentId: est, employeeId: max, kind: "in", at: "2020-01-01T10:00:00.000Z" }],
    });
    expect(f.status).toBe(200);
    expect(f.corps.sent).toBe(0);
    expect((f.corps.refused as unknown[]).length).toBe(2);
  });
});

describe("téléphone", () => {
  const signature = `data:image/png;base64,${PNG}`;
  it("un autre compte connecté entre-temps : rien n'est envoyé, le pointage attend son salarié", async () => {
    etat.session = session("owner");
    const r = await envoyer("telephone", { demande: "file", userId: crypto.randomUUID(), items: [{ id: "1" }] });
    expect(r.status).toBe(401);
  });
  it("pointage gardé : enregistré « à valider » une seule fois, le refus dit pourquoi", async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    const item = { id: "a", establishmentId: est, kind: "in", at, position: null, signature };
    const corps = { demande: "file", userId: A.ctx.userId, items: [item, { ...item, id: "b", signature: "" }] };
    const r = await envoyer("telephone", corps);
    expect(r.corps).toEqual({ done: ["a"], rejected: [{ id: "b", message: "Signature obligatoire pour pointer." }] });
    expect((await envoyer("telephone", { ...corps, items: [item] })).corps).toMatchObject({ done: ["a"] });
    const ev = await db
      .select()
      .from(schema.clockEvents)
      .where(and(eq(schema.clockEvents.employeeId, eva), eq(schema.clockEvents.status, "a_valider")));
    expect(ev).toHaveLength(1);
  });
  it("pointage direct : refus lisible sans signature ou avec une demande abîmée", async () => {
    const geste = { demande: "pointer", userId: A.ctx.userId, establishmentId: est, kind: "in", position: null };
    expect((await envoyer("telephone", geste)).corps).toEqual({
      ok: false,
      message: "Signature obligatoire pour pointer.",
    });
    expect((await envoyer("telephone", { ...geste, kind: "x", signature })).corps).toMatchObject({ ok: false });
  });
});

describe("pointage gardé, vu par le responsable", () => {
  it("la personne est présente, à valider, et le QR code inconnu est refusé avec un message", async () => {
    const [ev] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.employeeId, eva));
    const row = (await dayBoard(A.ctx, est, ev!.day)).rows.find((r) => r.employee.id === eva)!;
    expect(row.state).toBe("present");
    expect(row.issues).toEqual(["1 pointage hors ligne à valider"]);
    etat.session = session("owner");
    const qr = { demande: "qr", userId: A.ctx.userId, establishmentId: est, kind: "in", token: "faux" };
    const r = await envoyer("telephone", { ...qr, signature: `data:image/png;base64,${PNG}` });
    expect(r.status).toBe(200);
    expect(r.corps.ok).toBe(false);
  });
});

describe("panne d'ALTAIR pendant un pointage", () => {
  it("ni pointage sans signature, ni pointage perdu : l'appareil est prévenu de le garder", async () => {
    const lou = await salarie("Lou");
    const pointages = () => db.select().from(schema.clockEvents).where(eq(schema.clockEvents.employeeId, lou));
    const geste = { establishmentId: est, employeeId: lou, kind: "in", signature: PNG };
    // La signature ne peut plus être écrite : le pointage ne doit pas rester seul.
    await pool.query(`CREATE FUNCTION panne_signature() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'panne simulée'; END $$;
      CREATE TRIGGER panne_signature BEFORE INSERT ON clock_event_signatures FOR EACH ROW EXECUTE FUNCTION panne_signature()`);
    const erreurs = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      etat.session = session("owner");
      const borne = await envoyer("borne", { demande: "pointer", ...geste });
      expect(borne.corps).toMatchObject({ ok: false, panne: true });
      const tel = await envoyer("telephone", {
        demande: "pointer",
        userId: A.ctx.userId,
        establishmentId: est,
        kind: "out",
        signature: `data:image/png;base64,${PNG}`,
      });
      expect(tel.corps.ok).toBe(false);
      expect(await pointages()).toHaveLength(0);
    } finally {
      erreurs.mockRestore();
      await pool.query("DROP TRIGGER panne_signature ON clock_event_signatures; DROP FUNCTION panne_signature()");
    }
    // Un refus n'est pas une panne : rien n'est gardé, le motif est dit.
    const refus = await envoyer("borne", { demande: "pointer", ...geste, signature: "" });
    expect(refus.corps.panne).toBeUndefined();
    expect(await envoyer("borne", { demande: "pointer", ...geste })).toMatchObject({ corps: { ok: true } });
    const [ev] = await pointages();
    const preuves = await db
      .select()
      .from(schema.clockEventSignatures)
      .where(eq(schema.clockEventSignatures.eventId, ev!.id));
    expect(preuves).toHaveLength(1);
  });
});

describe("service en cours (jour et semaine)", () => {
  it("pas d'alerte de départ pendant le service, et le total de la semaine reste connu ; après, l'oubli ressort", async () => {
    // Shift prévu tout autour de l'arrivée de Max, pointée ci-dessus à l'heure du serveur.
    const [ev] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.employeeId, max));
    const heure = (d: number) =>
      new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(
        new Date(ev!.at.getTime() + d * 3600_000),
      );
    // Entre minuit et 4 h, l'arrivée appartient au service de la veille : un shift qui commencerait à cette heure-là serait
    // daté 24 h trop tôt. Le service de nuit commence alors la veille à 22 h.
    const nuit = todayParis(ev!.at) !== ev!.day;
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: max,
      date: ev!.day,
      startTime: nuit ? "22:00" : heure(0),
      endTime: heure(4),
    });
    const lundi = new Date(`${ev!.day}T12:00:00Z`);
    lundi.setUTCDate(lundi.getUTCDate() - ((lundi.getUTCDay() + 6) % 7));
    const a = async (h: number) => {
      const now = new Date(ev!.at.getTime() + h * 3600_000);
      const jour = (await dayBoard(A.ctx, est, ev!.day, now)).rows.find((r) => r.employee.id === max)!;
      const sem = (await weekBoard(A.ctx, est, lundi.toISOString().slice(0, 10), db, now)).rows.find(
        (r) => r.employee.id === max,
      )!;
      return { jour, sem };
    };
    expect(serviceDay(ev!.at)).toBe(ev!.day);
    const pendant = await a(2);
    expect(pendant.jour.running).toBe(true);
    expect(pendant.jour.issues).not.toContain("Départ non pointé");
    expect(pendant.jour.blocking).toContain("Départ non pointé");
    expect(pendant.sem.worked).toBe(0);
    const apres = await a(6);
    expect(apres.jour.issues).toContain("Départ non pointé");
    expect(apres.sem.worked).toBeNull();
  });
});

describe("téléphone mal réglé à l'heure", () => {
  const signature = `data:image/png;base64,${PNG}`;
  it("en avance ou en retard, le pointage garde la vraie heure du geste", async () => {
    const vrai = Date.now() - 20 * 60_000;
    for (const [id, kind, decalage] of [
      ["avance", "break_start", 45 * 60_000],
      ["retard", "break_end", -3 * 3600_000],
    ] as const) {
      const geste = vrai + (kind === "break_end" ? 10 * 60_000 : 0);
      const iso = (t: number) => new Date(t + decalage).toISOString();
      const item = { id, establishmentId: est, kind, at: iso(geste), position: null, signature };
      const corps = { demande: "file", userId: A.ctx.userId, items: [item], maintenant: iso(Date.now()) };
      expect((await envoyer("telephone", corps)).corps).toEqual({ done: [id], rejected: [] });
      const [ev] = await db
        .select()
        .from(schema.clockEvents)
        .where(and(eq(schema.clockEvents.employeeId, eva), eq(schema.clockEvents.kind, kind)));
      expect(Math.abs(ev!.at.getTime() - geste)).toBeLessThan(10_000);
      expect(ev!.status).toBe("a_valider");
    }
  });
});
