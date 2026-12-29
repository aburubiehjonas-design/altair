/**
 * Marketing › Groupes (Club des restaurants) : lecture du compte (lecteur fictif injecté), création, modification avec
 * historique, annulation, reprise, idempotence, tarifs confidentiels selon les droits, couverts du planning, identifiant
 * chiffré, isolation. Le site du Club n'est JAMAIS appelé (exemples fictifs).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql, desc } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { ClubReader, ClubReadResult } from "@/lib/integrations/club-groupes";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  applyClubGroups,
  connectClub,
  disconnectClub,
  getClubConnection,
  getGroupBooking,
  groupCoversForPlanning,
  listGroupBookings,
  runClubSyncs,
  syncClub,
} from "@/lib/services/marketing/group-bookings";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { makeTenant, resetTestDatabase } from "./helpers";
import { fictionalSheetPdf } from "../fixtures/club-sheet";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-15T10:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
let page: ClubReadResult;
const reader: ClubReader = {
  read: async (c) => {
    if (c.password !== "secret-du-club") throw new Error("mauvais identifiant");
    return structuredClone(page);
  },
};
const g1 = {
  externalRef: "EX-1",
  day: "2027-01-19",
  time: "12:00",
  service: "dejeuner" as const,
  state: "confirmee" as const,
  toValidate: true,
  pax: 37,
  freePax: 1,
  agency: "Voyages Exemple",
  groupName: "Groupe Bêta",
  menu: "Entrée · Plat · Dessert",
  pricePerPax: "30.00",
  totalTtc: "1080.00",
};
const g2 = {
  externalRef: "EX-2",
  day: "2027-01-21",
  time: "19:30",
  service: "diner" as const,
  state: "option" as const,
  pax: 20,
  agency: "Cars Fictifs",
};

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Groupes", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Autre", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Groupes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  page = {
    groups: [g1, g2],
    pdfs: [{ externalRef: "EX-1", name: "fiche.pdf", bytes: new TextEncoder().encode("%PDF-1.4 exemple") }],
  };
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("compte du Club", () => {
  it("relie le compte, chiffre l'identifiant et lit les groupes", async () => {
    const s = await connectClub(
      A.ctx,
      est,
      { login: "resto", password: "secret-du-club" },
      new Date("2026-12-15T10:00:00Z"),
      db,
      reader,
    );
    expect(s).toMatchObject({ created: 2, updated: 0, cancelled: 0 });
    const [c] = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.provider, "club_groupes"));
    expect(c!.secretEnc).toBeTruthy();
    expect(c!.secretEnc).not.toContain("secret-du-club");
    expect(JSON.stringify(c!.publicConfig)).not.toContain("resto");
    const conn = await getClubConnection(A.ctx, est);
    expect(conn).toMatchObject({ connected: true, unavailable: null, lastError: null });
  });

  it("relire la même chose ne change rien", async () => {
    const s = await syncClub(A.ctx, est, new Date("2026-12-15T10:20:00Z"), db, reader);
    expect(s).toMatchObject({ created: 0, updated: 0, cancelled: 0, unchanged: 2 });
  });

  it("mot de passe refusé : le compte qui marchait reste, un premier compte n'est pas dit relié (C04-417)", async () => {
    const { ClubLoginError } = await import("@/lib/integrations/club-groupes");
    const refus: ClubReader = {
      read: async () => {
        throw new ClubLoginError("Le Club refuse l'identifiant ou le mot de passe : reliez de nouveau le compte.");
      },
    };
    const IC = schema.integrationConnections;
    const lire = async (id: string) =>
      (
        await db
          .select()
          .from(IC)
          .where(and(eq(IC.provider, "club_groupes"), eq(IC.establishmentId, id)))
      )[0];
    const avant = await lire(est);
    const faux = { login: "resto", password: "faute-de-frappe" };
    await expect(connectClub(A.ctx, est, faux, new Date("2026-12-15T10:22:00Z"), db, refus)).rejects.toThrow(
      /Le compte déjà relié reste en place/,
    );
    const { updatedAt: _a, ...garde } = (await lire(est))! as Record<string, unknown>;
    const { updatedAt: _b, ...voulu } = avant! as Record<string, unknown>;
    expect(garde).toEqual(voulu);
    const co = await createCompany(A.ctx, { legalName: "Second SAS" });
    const autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "Second" })).id;
    await expect(connectClub(A.ctx, autre, faux, new Date("2026-12-15T10:23:00Z"), db, refus)).rejects.toThrow(
      /Rien n'a été relié/,
    );
    expect(await getClubConnection(A.ctx, autre)).toMatchObject({
      connected: false,
      hasSecret: false,
      lastError: null,
    });
    // Compte délié par un collègue pendant la lecture : rien n'est remis, et rien n'est dit resté en place.
    await connectClub(A.ctx, autre, faux, new Date("2026-12-15T10:23:20Z"), db, {
      read: async () => ({ groups: [], pdfs: [] }),
    });
    const delie: ClubReader = {
      read: async (c) => {
        await disconnectClub(A.ctx, autre);
        return refus.read(c);
      },
    };
    await expect(connectClub(A.ctx, autre, faux, new Date("2026-12-15T10:23:40Z"), db, delie)).rejects.toThrow(
      /Rien n'a été relié/,
    );
    expect(await getClubConnection(A.ctx, autre)).toMatchObject({ connected: false, hasSecret: false });
    // Site du Club en panne : l'identifiant reste, il sera relu tout seul.
    const panne: ClubReader = { read: async () => Promise.reject(new Error("panne")) };
    await expect(connectClub(A.ctx, autre, faux, new Date("2026-12-15T10:24:00Z"), db, panne)).rejects.toThrow();
    expect(await getClubConnection(A.ctx, autre)).toMatchObject({ connected: true, hasSecret: true });
    await disconnectClub(A.ctx, autre);
  });

  it("un groupe sans fiche dit pourquoi : motif de la dernière lecture, heure de lecture", async () => {
    const { CLUB_PDF_ABSENT } = await import("@/lib/integrations/club-groupes");
    const absent: ClubReader = {
      read: async () => ({ ...structuredClone(page), pdfMissing: { "EX-2": CLUB_PDF_ABSENT } }),
    };
    await syncClub(A.ctx, est, new Date("2026-12-15T10:21:00Z"), db, absent);
    const G = schema.groupBookings;
    const [r2] = await db.select({ id: G.id }).from(G).where(eq(G.externalRef, "EX-2"));
    const d = await getGroupBooking(A.ctx, r2!.id);
    expect(d.hasPdf).toBe(false);
    expect(d.clubRead).toMatchObject({ reading: true, pdfReason: CLUB_PDF_ABSENT, lastError: null });
    expect(d.clubRead!.lastSyncAt).toEqual(new Date("2026-12-15T10:21:00Z"));
    const [r1] = await db.select({ id: G.id }).from(G).where(eq(G.externalRef, "EX-1"));
    expect((await getGroupBooking(A.ctx, r1!.id)).clubRead).toBeNull();
    // Adresse tapée à la main : « introuvable », jamais une erreur de la base (tour 8 Marketing).
    await expect(getGroupBooking(A.ctx, "abc")).rejects.toThrow(/introuvable/);
    await expect(getGroupBooking(A.ctx, "'")).rejects.toThrow(/introuvable/);
    // L'identifiant de connexion reste dans la configuration publique, à côté des motifs.
    const [c] = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.provider, "club_groupes"));
    expect((c!.publicConfig as { connectedBy?: string }).connectedBy).toBe(A.ctx.userId);
  });

  it("une fiche validée sur le site du Club n'est plus comptée « à valider », sans historique", async () => {
    expect((await listGroupBookings(A.ctx, est, "2026-12-15")).stats.toValidate).toBe(1);
    page.groups[0] = { ...g1, toValidate: false };
    const s = await syncClub(A.ctx, est, new Date("2026-12-15T10:30:00Z"), db, reader);
    expect(s).toMatchObject({ updated: 0, unchanged: 2 });
    const list = await listGroupBookings(A.ctx, est, "2026-12-15");
    expect(list.stats.toValidate).toBe(0);
    expect(list.items.find((i) => i.externalRef === "EX-1")!.toValidate).toBe(false);
    page.groups[0] = g1;
    await syncClub(A.ctx, est, new Date("2026-12-15T10:35:00Z"), db, reader);
    expect((await listGroupBookings(A.ctx, est, "2026-12-15")).stats.toValidate).toBe(1);
  });

  it("une modification du Club met à jour le groupe et garde l'historique", async () => {
    page.groups[0] = { ...g1, pax: 40, changeNote: "AJOUT CAFÉ" };
    const s = await syncClub(A.ctx, est, new Date("2026-12-15T10:40:00Z"), db, reader);
    expect(s.updated).toBe(1);
    const [row] = await db.select().from(schema.groupBookings).where(eq(schema.groupBookings.externalRef, "EX-1"));
    const d = await getGroupBooking(A.ctx, row!.id);
    expect(d.group.pax).toBe(40);
    expect(d.changes[0]).toMatchObject({ kind: "modification", note: "AJOUT CAFÉ" });
    expect(d.changes[0]!.changes).toEqual([{ field: "pax", label: "Personnes", before: "37", after: "40" }]);
    expect(d.hasPdf).toBe(true);
  });

  it("une annulation du Club annule sans supprimer, puis une reprise remet le groupe", async () => {
    page.groups[1] = { ...g2, state: "annulee" };
    expect((await syncClub(A.ctx, est, new Date("2026-12-15T11:00:00Z"), db, reader)).cancelled).toBe(1);
    let cov = await groupCoversForPlanning(A.ctx, est, "2027-01-18", "2027-01-24");
    expect(cov.byDay.get("2027-01-21")).toBeUndefined();
    expect(cov.byDay.get("2027-01-19")).toEqual({ midi: 40, soir: 0, groups: 1 });
    page.groups[1] = g2;
    await syncClub(A.ctx, est, new Date("2026-12-15T11:20:00Z"), db, reader);
    cov = await groupCoversForPlanning(A.ctx, est, "2027-01-18", "2027-01-24");
    expect(cov.byDay.get("2027-01-21")).toEqual({ midi: 0, soir: 20, groups: 1 });
    const [row] = await db.select().from(schema.groupBookings).where(eq(schema.groupBookings.externalRef, "EX-2"));
    expect((await getGroupBooking(A.ctx, row!.id)).changes.map((c) => c.kind)).toEqual([
      "reprise",
      "annulation",
      "creation",
    ]);
  });

  it("C04-250 : première lecture silencieuse, puis chaque mouvement prévient les responsables, réglé une fois ouvert", async () => {
    const N = schema.notifications;
    const mine = () =>
      db
        .select({ title: N.title, href: N.href, readAt: N.readAt })
        .from(N)
        .where(and(eq(N.organizationId, A.org.id), eq(N.kind, "groupe_club")))
        .orderBy(N.createdAt);
    // Lectures lancées à la main par la seule personne de la société : elle a le résultat sous les yeux.
    expect(await mine()).toEqual([]);
    page.groups[1] = { ...g2, state: "annulee" };
    await syncClub(A.ctx, est, new Date("2026-12-15T11:21:00Z"), db, reader, "auto");
    page.groups[1] = g2;
    const [row] = await db.select().from(schema.groupBookings).where(eq(schema.groupBookings.externalRef, "EX-2"));
    const [a, ...rest] = await mine();
    expect(rest).toEqual([]);
    expect(a!.title.replace(/\s/g, " ")).toBe("Groupe annulé : jeu. 21 janv., 20 personnes");
    expect(a!.href).toBe(`/groupes/${row!.id}`);
    // Relire sans changement : pas de seconde alerte.
    page.groups[1] = { ...g2, state: "annulee" };
    await syncClub(A.ctx, est, new Date("2026-12-15T11:22:00Z"), db, reader, "auto");
    page.groups[1] = g2;
    expect(await mine()).toHaveLength(1);
    await getGroupBooking(A.ctx, row!.id);
    await settleSolvedAlerts();
    expect((await mine())[0]!.readAt).not.toBeNull();
    await syncClub(A.ctx, est, new Date("2026-12-15T11:23:00Z"), db, reader);
    await getGroupBooking(A.ctx, row!.id);
  });

  it("le planificateur relit au plus toutes les 15 minutes", async () => {
    page.groups[0] = { ...g1, pax: 41 };
    expect((await runClubSyncs(new Date("2026-12-15T11:25:00Z"), db, reader)).accounts).toBe(0);
    const r = await runClubSyncs(new Date("2026-12-15T11:40:00Z"), db, reader);
    expect(r).toMatchObject({ accounts: 1, changed: 1 });
  });

  it("un échec de lecture est affiché sans jamais montrer le mot de passe", async () => {
    const bad: ClubReader = {
      read: async () => {
        throw new Error("resto / secret-du-club refusé");
      },
    };
    const journal = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(syncClub(A.ctx, est, new Date("2026-12-15T12:00:00Z"), db, bad)).rejects.toThrow(
      "Lecture du site du Club impossible",
    );
    const conn = await getClubConnection(A.ctx, est);
    expect(conn.lastError).not.toContain("secret");
    // C13-236 : le journal du serveur non plus.
    const lignes = journal.mock.calls.map((l) => l.join(" "));
    journal.mockRestore();
    expect(lignes).toEqual(["[groupes du Club] <masqué> / <masqué> refusé"]);
  });

  it("C16-219 : un groupe qui ne s'enregistre pas ne tait pas l'annulation d'un autre", async () => {
    const N = schema.notifications;
    const told = () => db.$count(N, and(eq(N.organizationId, A.org.id), eq(N.kind, "groupe_club")));
    const before = await told();
    const G = schema.groupBookings;
    const [saved] = await db.select().from(G).where(eq(G.externalRef, "EX-2"));
    const groups = page.groups;
    page.groups = [{ ...g1, externalRef: "EX-PANNE" }, ...groups.slice(0, 1), { ...g2, state: "annulee" }];
    await db.execute(
      sql`alter table group_bookings add constraint panne_test check (external_ref <> 'EX-PANNE') not valid`,
    );
    try {
      await expect(syncClub(A.ctx, est, new Date("2026-12-15T12:30:00Z"), db, reader, "auto")).rejects.toThrow();
    } finally {
      await db.execute(sql`alter table group_bookings drop constraint panne_test`);
      page.groups = groups;
    }
    expect(await told()).toBe(before + 1);
    const [now] = await db.select().from(G).where(eq(G.externalRef, "EX-2"));
    expect(now!.state).toBe("annulee");
    // Remis comme avant pour la suite.
    await db.update(G).set({ state: saved!.state, cancelledAt: null, unseen: false }).where(eq(G.id, saved!.id));
    await db
      .delete(schema.groupBookingChanges)
      .where(
        and(
          eq(schema.groupBookingChanges.groupBookingId, saved!.id),
          eq(schema.groupBookingChanges.createdAt, new Date("2026-12-15T12:30:00Z")),
        ),
      );
  });

  it("C16-238 : l'alerte d'une annulation a échoué, la lecture suivante la donne", async () => {
    const N = schema.notifications;
    const told = () =>
      db
        .select({ title: N.title, body: N.body })
        .from(N)
        .where(and(eq(N.organizationId, A.org.id), eq(N.kind, "groupe_club")))
        .orderBy(desc(N.createdAt));
    // La même annulation vient d'être dite plus haut : sans ce ménage, l'anti-doublon de 10 minutes la tairait ici.
    await db.delete(N).where(and(eq(N.organizationId, A.org.id), eq(N.kind, "groupe_club")));
    const before = 0;
    const groups = page.groups;
    const [saved] = await db.select().from(schema.groupBookings).where(eq(schema.groupBookings.externalRef, "EX-2"));
    page.groups = [groups[0]!, { ...g2, state: "annulee" }];
    await db.execute(sql`alter table notifications add constraint panne_test check (kind <> 'groupe_club') not valid`);
    try {
      expect((await syncClub(A.ctx, est, new Date("2026-12-15T13:00:00Z"), db, reader, "auto")).cancelled).toBe(1);
    } finally {
      await db.execute(sql`alter table notifications drop constraint panne_test`);
    }
    expect((await told()).length).toBe(before);
    // Plus rien n'a changé chez le Club : l'annulation est dite quand même, une seule fois.
    expect((await syncClub(A.ctx, est, new Date("2026-12-15T13:15:00Z"), db, reader, "auto")).cancelled).toBe(0);
    expect((await told()).length).toBe(before + 1);
    expect((await told())[0]!.title.replace(/\s/g, " ")).toBe("Groupe annulé : jeu. 21 janv., 20 personnes");
    await syncClub(A.ctx, est, new Date("2026-12-15T13:30:00Z"), db, reader, "auto");
    expect((await told()).length).toBe(before + 1);
    // Remis comme avant pour la suite.
    page.groups = groups;
    await db
      .update(schema.groupBookings)
      .set({ state: saved!.state, cancelledAt: null, unseen: false })
      .where(eq(schema.groupBookings.id, saved!.id));
    await db
      .delete(schema.groupBookingChanges)
      .where(eq(schema.groupBookingChanges.createdAt, new Date("2026-12-15T13:00:00Z")));
  });
});

describe("droits et confidentialité", () => {
  it("les tarifs ne sont donnés qu'avec la gestion des réservations", async () => {
    const own = await listGroupBookings(A.ctx, est, "2026-12-15");
    expect(own.prices).toBe(true);
    expect(own.items.find((i) => i.externalRef === "EX-1")).toMatchObject({
      totalTtc: "1080.00",
      lastChange: "modification",
    });
    expect(own.items.find((i) => i.externalRef === "EX-2")).toMatchObject({ unseen: false, lastChange: "reprise" });
    const viewer = { ...A.ctx, role: "viewer" as const };
    const v = await listGroupBookings(viewer, est, "2026-12-15");
    expect(v.prices).toBe(false);
    expect(v.items.every((i) => i.totalTtc === null)).toBe(true);
    expect(v.stats.total).toBeNull();
    const [row] = await db.select().from(schema.groupBookings).where(eq(schema.groupBookings.externalRef, "EX-1"));
    const d = await getGroupBooking(viewer, row!.id);
    expect(d.group.pricePerPax).toBeNull();
    await expect(
      connectClub(viewer, est, { login: "x", password: "y" }, new Date(), db, reader),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("une autre organisation ne voit rien", async () => {
    await expect(listGroupBookings(B.ctx, est)).rejects.toThrow();
    const [row] = await db.select().from(schema.groupBookings).where(eq(schema.groupBookings.externalRef, "EX-1"));
    await expect(getGroupBooking(B.ctx, row!.id)).rejects.toThrow("Groupe introuvable");
    await expect(applyClubGroups(B.ctx, est, { groups: [g1] }, "compte")).rejects.toThrow();
  });

  it("une ligne illisible est écartée avec son motif, le reste passe", async () => {
    const s = await applyClubGroups(A.ctx, est, { groups: [{ ...g1, externalRef: "EX-3", time: "99:99" }] }, "compte");
    expect(s.skipped).toEqual([{ ref: "EX-3", reason: "Heure invalide" }]);
  });

  it("arrêter la lecture efface l'identifiant et garde les groupes", async () => {
    await disconnectClub(A.ctx, est);
    const [c] = await db
      .select()
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.provider, "club_groupes"),
          eq(schema.integrationConnections.establishmentId, est),
        ),
      );
    expect(c).toMatchObject({ status: "disabled", secretEnc: null });
    expect((await listGroupBookings(A.ctx, est, "2026-12-15")).stats.groups).toBe(2);
    const audit = await db
      .select({ a: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, A.ctx.organizationId));
    expect(audit.map((x) => x.a)).toEqual(
      expect.arrayContaining([
        "integration.club_groupes.connect",
        "group_booking.create",
        "group_booking.update",
        "group_booking.cancel",
        "group_booking.restore",
        "integration.club_groupes.disconnect",
      ]),
    );
  });
});

describe("fiche PDF du groupe", () => {
  const G = schema.groupBookings;
  const row = async (ref: string) =>
    (
      await db
        .select()
        .from(G)
        .where(and(eq(G.establishmentId, est), eq(G.externalRef, ref)))
    )[0]!;
  const plain = {
    externalRef: "PDF-1",
    day: "2027-01-19",
    time: "12:00",
    service: "dejeuner",
    state: "confirmee",
    pax: 40,
    freePax: 2,
    agency: "Voyages Exemple",
    groupName: "GRP BETA",
  } as const;

  it("recopie menu, tarif, TVA, divers et arrivées depuis la fiche, puis les garde aux lectures suivantes", async () => {
    const bytes = await fictionalSheetPdf();
    const s1 = await applyClubGroups(
      A.ctx,
      est,
      { groups: [plain], pdfs: [{ externalRef: "PDF-1", name: "f.pdf", bytes }] },
      "compte",
    );
    expect(s1.created).toBe(1);
    const r = await row("PDF-1");
    expect(r).toMatchObject({
      menuTitle: "MENU 2 + KIR + CAFE",
      nationality: "BELGIQUE",
      billing: "FACTURE APRES PASSAGE",
    });
    expect(r.menu).toContain("POULET RÔTI");
    expect(Number(r.pricePerPax)).toBe(32);
    expect(Number(r.vat20PerPax)).toBe(4);
    expect(r.arrivals).toHaveLength(2);
    // Lecture suivante sans nouvelle fiche : rien ne change, rien n'est effacé.
    const s2 = await applyClubGroups(A.ctx, est, { groups: [plain] }, "compte");
    expect(s2).toMatchObject({ unchanged: 1, updated: 0 });
    expect((await row("PDF-1")).menuTitle).toBe("MENU 2 + KIR + CAFE");
  });

  it("lit une fois, sans historique, la fiche d'un groupe reçu avant la lecture des fiches", async () => {
    await applyClubGroups(A.ctx, est, { groups: [{ ...plain, externalRef: "PDF-2" }] }, "compte");
    await db
      .update(G)
      .set({ pdf: Buffer.from(await fictionalSheetPdf()) })
      .where(eq(G.externalRef, "PDF-2"));
    const s = await applyClubGroups(A.ctx, est, { groups: [{ ...plain, externalRef: "PDF-2" }] }, "compte");
    expect(s).toMatchObject({ unchanged: 1, updated: 0 });
    expect((await row("PDF-2")).menuTitle).toBe("MENU 2 + KIR + CAFE");
    const changes = await db
      .select()
      .from(schema.groupBookingChanges)
      .where(eq(schema.groupBookingChanges.groupBookingId, (await row("PDF-2")).id));
    expect(changes.map((c) => c.kind)).toEqual(["creation"]);
  });

  it("une fiche arrivée après le planning complète le groupe sans « modification » dans l'historique", async () => {
    await applyClubGroups(A.ctx, est, { groups: [{ ...plain, externalRef: "PDF-3" }] }, "compte");
    expect((await row("PDF-3")).menuTitle).toBeNull();
    const s = await applyClubGroups(
      A.ctx,
      est,
      {
        groups: [{ ...plain, externalRef: "PDF-3" }],
        pdfs: [{ externalRef: "PDF-3", name: "f.pdf", bytes: await fictionalSheetPdf() }],
      },
      "compte",
    );
    expect(s).toMatchObject({ unchanged: 1, updated: 0 });
    const r = await row("PDF-3");
    expect(r.menuTitle).toBe("MENU 2 + KIR + CAFE");
    expect(Number(r.pricePerPax)).toBe(32);
    expect(r.pdf).not.toBeNull();
    const changes = await db
      .select()
      .from(schema.groupBookingChanges)
      .where(eq(schema.groupBookingChanges.groupBookingId, r.id));
    expect(changes.map((c) => c.kind)).toEqual(["creation"]);
  });

  it("une nouvelle fiche qui change le prix laisse une trace dans l'historique", async () => {
    const bytes = await fictionalSheetPdf(
      (await import("../fixtures/club-sheet")).FICTIONAL_SHEET.map((i) =>
        i.s === "32.00 €" ? { ...i, s: "34.00 €" } : i,
      ),
    );
    const s = await applyClubGroups(
      A.ctx,
      est,
      { groups: [plain], pdfs: [{ externalRef: "PDF-1", name: "f.pdf", bytes }] },
      "compte",
    );
    expect(s.updated).toBe(1);
    const changes = await db
      .select()
      .from(schema.groupBookingChanges)
      .where(eq(schema.groupBookingChanges.groupBookingId, (await row("PDF-1")).id));
    expect(changes.flatMap((c) => c.changes).map((x) => x.field)).toEqual(["pricePerPax"]);
  });
});
