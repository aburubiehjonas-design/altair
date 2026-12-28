import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { createUser } from "@/lib/services/core/auth";
import type { AccessContext, Role } from "@/lib/auth/permissions";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DAILY_LIMIT } from "@/lib/feedback/rules";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  answerRequest,
  closeWithoutAnswer,
  countToHandle,
  getRequest,
  listRequests,
  readRequestScreenshot,
} from "@/lib/services/platform/platform-feedback";
import {
  FeedbackError,
  addComment,
  getFeedback,
  listFeedback,
  listNotifications,
  markNotificationsRead,
  readScreenshot,
  submitFeedback,
  unreadNotificationCount,
  withdrawFeedback,
} from "@/lib/services/core/feedback";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let altair: T, A: T, B: T;
let staff: AccessContext, seul: AccessContext, chefE1: AccessContext;
let e1: string, e2: string, eB: string;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
/** Comme une vraie page : la requête du restaurant est isolée par la base (RLS). */
const as = <R>(c: AccessContext, fn: () => PromiseLike<R>) => withTenant(c.organizationId, fn);
const rejects = (p: Promise<unknown>, m: string | RegExp | (new (...a: never[]) => Error)) =>
  expect(p).rejects.toThrow(m);

async function member(org: string, name: string, role: Role, establishmentIds: string[] | null = null) {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: org, role });
  return { userId, organizationId: org, role, establishmentIds } as AccessContext;
}
async function establishments(org: string, ...names: string[]) {
  const [c] = await db.insert(schema.companies).values({ organizationId: org, legalName: names[0]! }).returning();
  const rows = await db
    .insert(schema.establishments)
    .values(names.map((name) => ({ organizationId: org, companyId: c!.id, name })))
    .returning();
  return rows.map((r) => r.id);
}

beforeAll(async () => {
  await resetTestDatabase();
  altair = await makeTenant("Altair");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, altair.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, altair.userId));
  await connectPlatformMailbox(altair.org.id);
  A = await makeTenant("Soleil");
  B = await makeTenant("Autre");
  [e1, e2] = (await establishments(A.org.id, "Soleil Centre", "Soleil Gare")) as [string, string];
  [eB] = (await establishments(B.org.id, "Autre Resto")) as [string];
  staff = await member(A.org.id, "Lea", "staff");
  seul = await member(A.org.id, "Marc", "module");
  chefE1 = await member(A.org.id, "Nina", "director", [e1]);
});
afterAll(async () => {
  await pool.end();
});

describe("Idées et demandes à ALTAIR", () => {
  let id: string;

  it("tout membre envoie une demande ; l'équipe ALTAIR est prévenue par la cloche et par e-mail", async () => {
    const r = await as(staff, () =>
      submitFeedback(
        staff,
        {
          kind: "modification",
          title: "Trier l'inventaire par rayon",
          body: "Comme dans la réserve",
          establishmentId: e2,
          pagePath: "/stocks/inventaires",
        },
        PNG,
        { userAgent: "Test/1.0" },
      ),
    );
    id = r.id;
    expect(r).toMatchObject({ number: 1, mailOrganizations: [altair.org.id] });
    const [n] = (await listNotifications(altair.ctx)).items;
    expect(n).toMatchObject({
      title: "Soleil · Modification : Trier l'inventaire par rayon",
      href: `/plateforme/demandes/${id}`,
    });
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.organizationId, altair.org.id));
    expect(mails).toHaveLength(1);
    // La direction du restaurant n'est pas dérangée : elle voit la demande dans la liste.
    expect(await unreadNotificationCount(A.ctx)).toBe(0);
    // Un accès limité à un seul module, sans aucun droit, peut écrire aussi.
    const q = await as(seul, () => submitFeedback(seul, { kind: "question", title: "Où est l'aide ?" }, null));
    expect(q.number).toBe(2);
  });

  it("un double appui n'envoie la demande qu'une fois", async () => {
    const send = () => as(B.ctx, () => submitFeedback(B.ctx, { kind: "idee", title: "Un mode plein écran" }, null));
    const [a, b] = await Promise.all([send(), send()]);
    expect(a.id).toBe(b.id);
    expect((await listFeedback(B.ctx)).items).toHaveLength(1);
    // Renvoyée aussitôt avec l'image oubliée : elle est ajoutée à la même demande.
    const c = await as(B.ctx, () => submitFeedback(B.ctx, { kind: "idee", title: "Un mode plein écran" }, PNG));
    expect(c.id).toBe(a.id);
    expect((await as(B.ctx, () => readScreenshot(B.ctx, a.id))).mime).toBe("image/png");
  });

  it("visible par son auteur et la direction de l'établissement, jamais par un collègue ni un autre restaurant", async () => {
    expect((await as(staff, () => listFeedback(staff))).items.map((x) => x.id)).toEqual([id]);
    expect((await as(A.ctx, () => listFeedback(A.ctx))).items).toHaveLength(2);
    expect((await as(chefE1, () => listFeedback(chefE1))).items).toEqual([]); // directeur de Soleil Centre, demande de Soleil Gare
    for (const c of [seul, chefE1, B.ctx]) {
      await rejects(
        as(c, () => getFeedback(c, id)),
        FeedbackError,
      );
      await rejects(
        as(c, () => readScreenshot(c, id)),
        FeedbackError,
      );
      await rejects(
        as(c, () => addComment(c, id, { body: "Bonjour" })),
        FeedbackError,
      );
      await rejects(
        as(c, () => withdrawFeedback(c, id)),
        FeedbackError,
      );
    }
    await rejects(
      as(A.ctx, () => withdrawFeedback(A.ctx, id)),
      "Seul l'auteur",
    );
  });

  it("refuse l'établissement d'un autre, une page externe et un fichier qui n'est pas une image", async () => {
    const base = { kind: "idee" as const, title: "Une idée de test" };
    await rejects(
      as(staff, () => submitFeedback(staff, { ...base, establishmentId: eB }, null)),
      PermissionDeniedError,
    );
    await rejects(
      as(chefE1, () => submitFeedback(chefE1, { ...base, establishmentId: e2 }, null)),
      PermissionDeniedError,
    );
    await rejects(
      as(staff, () => submitFeedback(staff, base, new Uint8Array(12).fill(7))),
      "La capture doit être",
    );
    const r = await as(chefE1, () => submitFeedback(chefE1, { ...base, pagePath: "https://evil.example" }, null));
    expect((await getFeedback(chefE1, r.id)).item.pagePath).toBeNull();
    await as(chefE1, () => withdrawFeedback(chefE1, r.id));
    expect((await listFeedback(chefE1)).items).toEqual([]);
  });

  it("Admin ALTAIR : réservé aux administrateurs, toutes les demandes avec leur restaurant", async () => {
    for (const u of [A.userId, staff.userId]) {
      await rejects(listRequests(u, { filter: "toutes" }), PlatformAccessError);
      await rejects(getRequest(u, id), PlatformAccessError);
      await rejects(readRequestScreenshot(u, id), PlatformAccessError);
      await rejects(answerRequest(u, id, { status: "livree", seenStatus: "recue" }), PlatformAccessError);
      await rejects(countToHandle(u), PlatformAccessError);
    }
    // Lu depuis la société ALTAIR, dont la requête est isolée elle aussi.
    const r = await as(altair.ctx, () => listRequests(altair.userId, { filter: "a-traiter" }));
    expect(r.counts).toMatchObject({ "a-traiter": 3, toutes: 3, faites: 0 });
    expect(r.items[0]).toMatchObject({ organization: "Soleil", establishment: "Soleil Gare", author: "Lea" });
    expect((await listRequests(altair.userId, { filter: "toutes", q: "gare" })).items).toHaveLength(1);
    // Sans tenir compte des accents (C14-026).
    expect((await listRequests(altair.userId, { filter: "toutes", q: "GÀRE" })).items).toHaveLength(1);
    expect((await listRequests(altair.userId, { filter: "toutes", q: "100%_" })).items).toHaveLength(0);
    expect((await listRequests(altair.userId, { filter: "toutes", kind: "idee", page: 99 })).items).toHaveLength(1);
    expect((await readRequestScreenshot(altair.userId, id)).mime).toBe("image/png");
    // Depuis la fiche d'un client : son nom est rendu ; un client inconnu ne montre pas les demandes des autres (C14-086).
    const one = await listRequests(altair.userId, { filter: "toutes", organizationId: A.org.id });
    expect(one.client).toEqual({ id: A.org.id, name: "Soleil" });
    expect(one.items.every((i) => i.organization === "Soleil")).toBe(true);
    for (const organizationId of ["abc", crypto.randomUUID()])
      expect(await listRequests(altair.userId, { filter: "toutes", organizationId })).toMatchObject({
        client: null,
        items: [],
      });
    expect(r.client).toBeNull();
  });

  it("la réponse arrive au restaurant, signée ALTAIR, sans le nom de l'administrateur", async () => {
    await rejects(answerRequest(altair.userId, id, { status: "recue", seenStatus: "recue" }), "Écrivez une réponse");
    await rejects(answerRequest(altair.userId, id, { status: "pas_maintenant", seenStatus: "recue" }), "Expliquez");
    const r = await as(altair.ctx, () =>
      answerRequest(altair.userId, id, { status: "prevue", seenStatus: "recue", message: "Bonne idée, c'est prévu." }),
    );
    expect(r).toMatchObject({ organizationId: A.org.id, notified: true, email: true });
    await rejects(answerRequest(altair.userId, id, { status: "livree", seenStatus: "recue" }), "Rechargez la page");
    const f = await as(staff, () => getFeedback(staff, id));
    expect(f.item).toMatchObject({ status: "prevue", hasScreenshot: true });
    // Lu avec l'isolation : la réponse est là, le compte de l'administrateur non.
    expect(f.thread).toMatchObject([
      { kind: "statut", toStatus: "prevue", body: "Bonne idée, c'est prévu.", name: null },
    ]);
    expect(f.canWithdraw).toBe(false);
    await rejects(
      as(staff, () => withdrawFeedback(staff, id)),
      "déjà répondu",
    );
    expect((await listNotifications(staff)).items[0]).toMatchObject({
      title: expect.stringContaining("Prévue"),
      href: `/idees/${id}`,
    });
    const [mail] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, A.org.id));
    expect(mail!.subject).toBe("Votre demande à ALTAIR : Prévue");
    expect(await countToHandle(altair.userId)).toBe(2);
  });

  it("un nouveau message du restaurant remet la demande dans « À traiter »", async () => {
    await markNotificationsRead(altair.ctx);
    await as(staff, () => addComment(staff, id, { body: "Merci ! Et par fournisseur ?" }));
    expect(await countToHandle(altair.userId)).toBe(3);
    expect(await unreadNotificationCount(altair.ctx)).toBe(1);
    await answerRequest(altair.userId, id, { status: "prevue", seenStatus: "prevue", message: "Oui, aussi." });
    expect(await countToHandle(altair.userId)).toBe(2);
    expect((await getFeedback(staff, id)).thread.map((m) => m.kind)).toEqual(["statut", "commentaire", "reponse"]);
    await answerRequest(altair.userId, id, { status: "livree", seenStatus: "prevue" });
    expect((await getFeedback(staff, id)).item.deliveredAt).not.toBeNull();
    expect((await listRequests(altair.userId, { filter: "faites" })).items).toHaveLength(1);
  });

  it("« merci » du restaurant : classé sans rien lui envoyer ; un message arrivé entre-temps n'est jamais perdu", async () => {
    const lastId = async () => (await getRequest(altair.userId, id)).thread.at(-1)!.id;
    const before = await lastId();
    await rejects(closeWithoutAnswer(altair.userId, id, before), "plus à traiter");
    await as(staff, () => addComment(staff, id, { body: "Merci beaucoup" }));
    const n = await countToHandle(altair.userId);
    // Page ouverte avant ce message : ni la réponse ni le classement ne passent par-dessus.
    await rejects(
      answerRequest(altair.userId, id, {
        status: "livree",
        seenStatus: "livree",
        message: "Autre chose ?",
        seenMessage: before,
      }),
      "nouveau message",
    );
    await rejects(closeWithoutAnswer(altair.userId, id, before), "nouveau message");
    await rejects(closeWithoutAnswer(A.userId, id, before), PlatformAccessError);
    expect(await countToHandle(altair.userId)).toBe(n);

    const shown = (await as(staff, () => getFeedback(staff, id))).thread.length;
    const bells = await unreadNotificationCount(staff);
    await closeWithoutAnswer(altair.userId, id, await lastId());
    expect(await countToHandle(altair.userId)).toBe(n - 1);
    // Le restaurant ne voit rien de plus et ne reçoit rien ; l'administration garde la trace.
    expect((await as(staff, () => getFeedback(staff, id))).thread).toHaveLength(shown);
    expect(await unreadNotificationCount(staff)).toBe(bells);
    expect((await getRequest(altair.userId, id)).thread).toHaveLength(shown + 1);
    expect((await getRequest(altair.userId, id)).status).toBe("livree");
    await as(staff, () => addComment(staff, id, { body: "Une dernière question" }));
    expect(await countToHandle(altair.userId)).toBe(n);
    await answerRequest(altair.userId, id, {
      status: "livree",
      seenStatus: "livree",
      message: "Voi\u0000là.",
      seenMessage: await lastId(),
    });
    expect((await getFeedback(staff, id)).thread.at(-1)!.body).toBe("Voilà.");
  });

  it("« À traiter » : celui qui attend depuis le plus longtemps d'abord, pas la demande la plus ancienne (C14-067)", async () => {
    const C = schema.feedbackComments,
      F = schema.feedbackItems;
    const day = (n: number) => new Date(Date.UTC(2020, 0, n, 9));
    const make = async (title: string, created: Date, thread: [string, Date][]) => {
      const { id } = await submitFeedback(staff, { kind: "question", title }, null);
      await db
        .update(F)
        .set({ createdAt: created, firstResponseAt: thread.length ? created : null })
        .where(eq(F.id, id));
      for (const [kind, createdAt] of thread)
        await db.insert(C).values({ organizationId: A.org.id, feedbackId: id, userId: staff.userId, kind, createdAt });
      return id;
    };
    // Vieille demande, déjà répondue, dont le restaurant a réécrit deux fois ; demande plus récente, jamais répondue.
    const old = await make("Vieille demande", day(1), [
      ["commentaire", day(2)],
      ["reponse", day(3)],
      ["commentaire", day(20)],
      ["commentaire", day(25)],
    ]);
    const waiting = await make("Jamais lue", day(10), []);
    const { items } = await listRequests(altair.userId, { filter: "a-traiter" });
    expect(items.slice(0, 2).map((i) => [i.id, i.waitingSince.toISOString()])).toEqual([
      [waiting, day(10).toISOString()],
      [old, day(20).toISOString()],
    ]);
    // Répondue sans changer de statut : rangée dans « En cours », elle ne disparaît pas des onglets (C14-232).
    const enCours = async () => (await listRequests(altair.userId, { filter: "en-cours" })).items.map((i) => i.id);
    expect(await enCours()).not.toContain(waiting);
    await answerRequest(altair.userId, waiting, { status: "recue", seenStatus: "recue", message: "On regarde." });
    expect(await enCours()).toContain(waiting);
    for (const id of [old, waiting]) await db.delete(F).where(eq(F.id, id));
  });

  it("une première demande ne se classe pas sans réponse", async () => {
    const r = await submitFeedback(staff, { kind: "idee", title: "Jamais répondue" }, null);
    await rejects(closeWithoutAnswer(altair.userId, r.id, ""), "répondez-lui");
    await as(staff, () => withdrawFeedback(staff, r.id));
  });

  it("demande retirée : le téléphone de l'équipe ALTAIR ne sonne plus le matin (C16-211)", async () => {
    const r = await submitFeedback(staff, { kind: "idee", title: "Écrite le soir" }, null);
    const D = schema.notificationDeliveries;
    const [d] = await db
      .insert(D)
      .values({
        organizationId: altair.org.id,
        userId: altair.userId,
        category: "entraide",
        title: "Nouvelle demande",
        channel: "push",
        status: "en_attente",
        payload: { body: "", href: `/plateforme/demandes/${r.id}`, kind: "feedback_nouveau" },
      })
      .returning({ id: D.id });
    await as(staff, () => withdrawFeedback(staff, r.id));
    const [after] = await db.select().from(D).where(eq(D.id, d!.id));
    expect(after).toMatchObject({ status: "desactive", error: "Demande retirée avant l'envoi." });
  });

  it("auteur parti : la réponse va au propriétaire du restaurant, et l'administrateur le sait (C14-284)", async () => {
    const gone = await member(A.org.id, "Paul", "staff");
    const r = await submitFeedback(gone, { kind: "probleme", title: "Écran blanc au relevé" }, null);
    await db.delete(schema.memberships).where(eq(schema.memberships.userId, gone.userId));
    expect((await getRequest(altair.userId, r.id)).authorActive).toBe(false);
    const a = await answerRequest(altair.userId, r.id, { status: "livree", seenStatus: "recue", message: "Corrigé." });
    expect(a).toMatchObject({ notified: true, relais: true });
    const N = schema.notifications;
    const recues = await db
      .select({ userId: N.userId })
      .from(N)
      .where(and(eq(N.organizationId, A.org.id), eq(N.href, `/idees/${r.id}`)));
    expect([...new Set(recues.map((x) => x.userId))]).toEqual([A.userId]);
  });

  it("un restaurant ne peut pas noyer l'équipe : limite par personne et par jour", async () => {
    const spam = await member(B.org.id, "Zoe", "staff");
    for (let i = 0; i < DAILY_LIMIT; i++) await submitFeedback(spam, { kind: "idee", title: `Idée numéro ${i}` }, null);
    await rejects(submitFeedback(spam, { kind: "idee", title: "Encore une idée" }, null), "24 heures");
    await expect(submitFeedback(B.ctx, { kind: "idee", title: "Un autre membre" }, null)).resolves.toBeTruthy();
  });

  it("envoyer puis retirer en boucle compte aussi dans la limite, et rien ne reste d'une demande retirée", async () => {
    const loop = await member(B.org.id, "Boucle", "staff");
    const secret = "Un texte que je préfère effacer";
    for (let i = 0; i < DAILY_LIMIT; i++) {
      const r = await as(loop, () => submitFeedback(loop, { kind: "idee", title: `${secret} ${i}` }, null));
      await as(loop, () => withdrawFeedback(loop, r.id));
    }
    await rejects(
      as(loop, () => submitFeedback(loop, { kind: "idee", title: "Encore une idée" }, null)),
      "24 heures",
    );
    expect(JSON.stringify(await db.select().from(schema.auditLog))).not.toContain(secret);
    expect(JSON.stringify(await listNotifications(altair.ctx, { perPage: 500 }))).not.toContain(secret);
  });

  it("texte nettoyé, message envoyé deux fois gardé une fois, direction qui a écrit prévenue de la réponse", async () => {
    const lina = await member(A.org.id, "Lina", "staff");
    const r = await as(lina, () =>
      submitFeedback(lina, { kind: "idee", title: "  Un\u0000 titre\r\nsur\u202e deux lignes ", body: "\u200b" }, null),
    );
    const f = await as(lina, () => getFeedback(lina, r.id));
    expect(f).toMatchObject({ mine: true, item: { title: "Un titre sur deux lignes", body: null } });
    expect(f.item).not.toHaveProperty("screenshot");
    await rejects(
      as(lina, () => submitFeedback(lina, { kind: "idee", title: "\u200b\u200b\u200b\u200b\u200b\u200b" }, null)),
      "au moins 5",
    );
    const say = () => as(A.ctx, () => addComment(A.ctx, r.id, { body: "Utile aussi en salle" }));
    await Promise.all([say(), say()]);
    expect((await as(A.ctx, () => getFeedback(A.ctx, r.id))).thread).toHaveLength(1);
    await answerRequest(altair.userId, r.id, { status: "etude", seenStatus: "recue" });
    for (const c of [lina, A.ctx])
      expect((await as(c, () => listNotifications(c))).items[0]).toMatchObject({ href: `/idees/${r.id}` });
  });

  it("la liste se lit par pages", async () => {
    const p = await listFeedback(B.ctx, undefined, 99);
    expect(p.pages).toBeGreaterThan(1);
    expect(p.page).toBe(p.pages);
    expect((await listFeedback(B.ctx, undefined, Number.NaN)).page).toBe(1);
  });

  it("la demande est gardée même si ALTAIR ne peut pas être prévenue", async () => {
    await db.update(schema.users).set({ platformAdmin: false }).where(eq(schema.users.id, altair.userId));
    const r = await submitFeedback(A.ctx, { kind: "idee", title: "Sans administrateur" }, null);
    expect(r.mailOrganizations).toEqual([]);
    expect((await getFeedback(A.ctx, r.id)).item.status).toBe("recue");
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, altair.userId));
  });
});
