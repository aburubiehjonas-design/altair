import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import type { AccessContext, Role } from "@/lib/auth/permissions";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  FeedbackError,
  isTester,
  listNotifications,
  listTesters,
  pulseDue,
  pulseStats,
  recordPulse,
  roadmap,
  setFeedbackStatus,
  setTester,
  submitFeedback,
} from "@/lib/services/core/feedback";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let staff: AccessContext, cook: AccessContext, chef: AccessContext;

async function member(org: string, name: string, role: Role): Promise<AccessContext> {
  const userId = await createUser({
    email: `${name.replace(/\s/g, "")}@lot2.local`,
    displayName: name,
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId, organizationId: org, role });
  return { userId, organizationId: org, role, establishmentIds: null };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Soleil");
  B = await makeTenant("Autre");
  staff = await member(A.org.id, "Lea Serveuse", "staff");
  cook = await member(A.org.id, "Marc Cuisine", "cuisine");
  chef = await member(A.org.id, "Paul Chef", "chef");
});
afterAll(async () => {
  await pool.end();
});

describe("Feuille de route", () => {
  it("montre les idées prévues, en cours et livrées, jamais les problèmes ni l'autre organisation", async () => {
    const a = await submitFeedback(staff, { kind: "idee", title: "Planning imprimable en cuisine" }, null);
    const b = await submitFeedback(cook, { kind: "idee", title: "Relevés de températures plus rapides" }, null);
    const c = await submitFeedback(chef, { kind: "idee", title: "Fiches techniques avec photos" }, null);
    const bug = await submitFeedback(staff, { kind: "probleme", title: "Le bouton valider ne répond pas" }, null);
    await submitFeedback(staff, { kind: "idee", title: "Idée seulement reçue, pas encore triée" }, null);
    const other = await submitFeedback(B.ctx, { kind: "idee", title: "Idée d'une autre maison" }, null);
    await setFeedbackStatus(A.ctx, a.id, { status: "prevue" });
    await setFeedbackStatus(A.ctx, b.id, { status: "en_cours" });
    await setFeedbackStatus(A.ctx, c.id, { status: "livree", releaseVersion: "0.38.0" });
    await setFeedbackStatus(A.ctx, bug.id, { status: "en_cours" });
    await setFeedbackStatus(B.ctx, other.id, { status: "prevue" });
    const r = await roadmap(staff);
    expect(r.prevue.map((x) => x.id)).toEqual([a.id]);
    expect(r.en_cours.map((x) => x.id)).toEqual([b.id]);
    expect(r.livree.map((x) => x.id)).toEqual([c.id]);
    expect(r.livree[0]!.releaseVersion).toBe("0.38.0");
    // Une livraison ancienne sort de la feuille de route.
    const later = await roadmap(staff, new Date(Date.now() + 120 * 864e5));
    expect(later.livree).toHaveLength(0);
  });
});

describe("Micro-questions après usage", () => {
  it("ne demande rien hors d'une partie de l'application", async () => {
    expect(await pulseDue(staff, "/")).toBeNull();
    expect(await pulseDue(staff, "/idees/nouvelle")).toBeNull();
    expect(await pulseDue(staff, "https://evil.example/haccp")).toBeNull();
    await expect(recordPulse(staff, { pagePath: "/idees", answer: "oui" })).rejects.toThrow(FeedbackError);
  });

  it("demande une fois par partie et par version, puis laisse respirer", async () => {
    const due = await pulseDue(cook, "/haccp");
    expect(due?.module).toBe("haccp");
    await recordPulse(cook, { pagePath: "/haccp/releves", answer: "non", comment: "Trop de clics pour un relevé" });
    expect(await pulseDue(cook, "/haccp")).toBeNull();
    await expect(recordPulse(cook, { pagePath: "/haccp", answer: "oui" })).rejects.toThrow(/déjà répondu/);
    // Une autre partie : pas avant le délai minimal, mais oui le lendemain.
    expect(await pulseDue(cook, "/taches")).toBeNull();
    expect((await pulseDue(cook, "/taches", new Date(Date.now() + 21 * 36e5)))?.module).toBe("taches");
    await expect(recordPulse(cook, { pagePath: "/haccp", answer: "peut-etre" as "oui" })).rejects.toThrow();
  });

  it("donne les résultats à la direction seulement, par partie, avec les commentaires", async () => {
    await recordPulse(staff, { pagePath: "/haccp", answer: "oui" });
    await recordPulse(chef, { pagePath: "/haccp", answer: "oui", comment: "Bien plus simple que le cahier" });
    await recordPulse(B.ctx, { pagePath: "/haccp", answer: "non" });
    const st = await pulseStats(A.ctx);
    const h = st.find((x) => x.module === "haccp")!;
    expect(h).toMatchObject({ yes: 2, no: 1, total: 3 });
    expect(h.comments.map((c) => c.comment)).toEqual(
      expect.arrayContaining(["Trop de clics pour un relevé", "Bien plus simple que le cahier"]),
    );
    await expect(pulseStats(staff)).rejects.toThrow(PermissionDeniedError);
  });
});

describe("Testeurs ALTAIR", () => {
  it("chacun rejoint ou quitte le programme ; la direction voit la liste et est prévenue", async () => {
    expect(await isTester(cook)).toBe(false);
    expect((await setTester(cook, true)).changed).toBe(true);
    expect((await setTester(cook, true)).changed).toBe(false);
    await setTester(chef, true);
    expect(await isTester(cook)).toBe(true);
    const list = await listTesters(A.ctx);
    expect(list.map((t) => t.name)).toEqual(["Marc Cuisine", "Paul Chef"]);
    expect(list[0]!.ideas).toBeGreaterThan(0);
    expect((await listNotifications(A.ctx)).some((n) => n.title.includes("Marc Cuisine rejoint les Testeurs"))).toBe(
      true,
    );
    await expect(listTesters(cook)).rejects.toThrow(PermissionDeniedError);
    expect(await listTesters(B.ctx)).toHaveLength(0);
    await setTester(chef, false);
    expect((await listTesters(A.ctx)).map((t) => t.name)).toEqual(["Marc Cuisine"]);
  });

  it("invite les testeurs quand une idée passe en cours, sans doublon pour ceux qui la suivent déjà", async () => {
    const idea = await submitFeedback(staff, { kind: "idee", title: "Commandes fournisseurs depuis le stock" }, null);
    const own = await submitFeedback(cook, { kind: "idee", title: "Étiquettes de traçabilité en couleur" }, null);
    await setFeedbackStatus(A.ctx, idea.id, { status: "en_cours" });
    await setFeedbackStatus(A.ctx, own.id, { status: "en_cours" });
    const mine = await listNotifications(cook);
    expect(mine.filter((n) => n.kind === "feedback_testeurs" && n.href === `/idees/${idea.id}`)).toHaveLength(1);
    // Sur sa propre idée, le testeur reçoit la notification d'auteur, pas une invitation en plus.
    expect(mine.filter((n) => n.href === `/idees/${own.id}`).map((n) => n.kind)).toEqual(["feedback_statut"]);
    // Les non-testeurs ne sont pas invités.
    expect((await listNotifications(chef)).some((n) => n.kind === "feedback_testeurs")).toBe(false);
  });
});
