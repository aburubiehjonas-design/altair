import nodemailer, { type SendMailOptions } from "nodemailer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { withTenant } from "@/lib/db/tenant";
import {
  PLATFORM_FALLBACK_ALERT_SHARE,
  PLATFORM_FALLBACK_NEW_PER_DAY,
  PLATFORM_FALLBACK_NEW_PER_HOUR,
  PLATFORM_FALLBACK_PER_HOUR,
  activeMailConfig,
  fallbackLimits,
  senderLabel,
  enqueueMailId,
  teamMailConfig,
} from "@/lib/services/core/mail";
import { canResend, deliverOutbox, retryFailedMails } from "@/lib/services/core/mail-envoi";
import { inviteMember, resendInvite } from "@/lib/services/account/members-invitations";
import { runBounces } from "@/lib/services/core/mail-retours";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { getPreferences } from "@/lib/services/core/notification-preferences";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCampaign, sendCampaign, sendTest } from "@/lib/services/marketing/marketing";
import { sendForSignature } from "@/lib/services/team/signatures";
import { makeTenant, resetTestDatabase } from "./helpers";

// Boîte ALTAIR en secours (v0.323) : un restaurant sans Gmail relié envoie ses e-mails d'équipe depuis la boîte de la plateforme.
let T: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;
const O = schema.emailOutbox;
const rowsOf = (org: string) => db.select().from(O).where(eq(O.organizationId, org));

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Exploitant");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, T.org.id));
  await db.insert(schema.integrationConnections).values({
    organizationId: T.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "envoi@altair.example", senderName: "ALTAIR", appUrl: "https://altair.example" },
  });
  await db
    .insert(schema.platformSettings)
    .values({ id: 1, mailOrganizationId: T.org.id })
    .onConflictDoUpdate({ target: schema.platformSettings.id, set: { mailOrganizationId: T.org.id } });
  R = await makeTenant("Bistrot");
  await ageOrg(R.org.id);
});
/** Restaurant inscrit il y a 30 jours : quota normal de la boîte ALTAIR (S-03). */
const ageOrg = (id: string) =>
  db
    .update(schema.organizations)
    .set({ createdAt: new Date(Date.now() - 30 * 86_400_000) })
    .where(eq(schema.organizations.id, id));
afterAll(async () => {
  await pool.end();
});

describe("boîte ALTAIR en secours", () => {
  // C10-184 : chaque enregistrement prenait une deuxième connexion du même pool ; dix à la fois s'attendaient 15 s, puis échouaient.
  it("dix enregistrements qui préviennent par e-mail à la même seconde ne se bloquent pas", async () => {
    let entres = 0;
    let ouvrir = () => {};
    const tousEntres = new Promise<void>((r) => (ouvrir = r));
    const debut = performance.now();
    const boites = await Promise.all(
      Array.from({ length: 10 }, () =>
        withTenant(R.org.id, () =>
          db.transaction(async (tx) => {
            if (++entres === 10) ouvrir();
            await tousEntres;
            return teamMailConfig(R.org.id, tx);
          }),
        ),
      ),
    );
    expect(boites.map((b) => b?.via)).toEqual(Array(10).fill("plateforme"));
    expect(performance.now() - debut).toBeLessThan(5_000);
  });

  it("newsletter : jamais par la boîte ALTAIR, seulement par la boîte du restaurant (audit sécurité N-04, choix de Jonas 19/12)", async () => {
    expect((await teamMailConfig(R.org.id))?.via).toBe("plateforme");
    const co = await createCompany(R.ctx, { legalName: "Bistrot SAS" });
    const est = (await createEstablishment(R.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
    const c = await createCampaign(R.ctx, {
      establishmentId: est,
      title: "Hiver",
      segment: "accord",
      subject: "Carte d'hiver",
      body: "Bonjour {prénom}",
    });
    await expect(sendCampaign(R.ctx, c.id, "2026-12-19")).rejects.toThrow(/Boîte d'envoi non configurée/);
    await expect(sendTest(R.ctx, c.id, "test@example.com")).rejects.toThrow(/Boîte d'envoi non configurée/);
    const rows = await rowsOf(R.org.id);
    expect(rows.filter((r) => r.kind === "campagne" || r.kind === "campagne_test")).toEqual([]);
  });

  it("sans Gmail relié : e-mail au nom du restaurant via ALTAIR, envoyé par la boîte de la plateforme", async () => {
    expect(await activeMailConfig(R.org.id)).toBeNull();
    const cfg = await withTenant(R.org.id, () => teamMailConfig(R.org.id));
    expect(cfg).toEqual({
      address: "envoi@altair.example",
      senderName: "Bistrot via ALTAIR",
      appUrl: "https://altair.example",
      via: "plateforme",
    });
    const res = await withTenant(R.org.id, () =>
      db.transaction((tx) =>
        dispatchNotification(tx, R.org.id, [R.userId], { category: "planning", title: "Votre planning à signer" }),
      ),
    );
    expect(res.email).toBe(1);
    const [row] = await rowsOf(R.org.id);
    expect(row).toMatchObject({ via: "plateforme", status: "en_attente" });
    const sent = await withTenant(R.org.id, () => deliverOutbox(R.org.id));
    expect(sent).toEqual({ sent: 1, failed: 0 });
    expect((await rowsOf(R.org.id))[0]!.status).toBe("envoye");
  });

  it("adresse fausse : l'avis de Gmail marque l'e-mail en échec, la personne et celui qui l'a invitée le savent (C16-142)", async () => {
    const avis = (id: string) =>
      `From: mailer-daemon@googlemail.com\r\n\r\nAction: failed\r\nStatus: 5.1.1\r\n\r\nX-Altair-Envoi: ${id}\r\n`;
    const pass = (...list: string[]) => runBounces(new Date(), async () => list);
    // Chaque e-mail porte son numéro, que l'avis recopie.
    const sent: SendMailOptions[] = [];
    const real = nodemailer.createTransport({ jsonTransport: true });
    const made = vi.spyOn(nodemailer, "createTransport").mockReturnValue({
      ...real,
      sendMail: async (m: SendMailOptions) => (sent.push(m), real.sendMail(m)),
      close: () => {},
    } as unknown as ReturnType<typeof nodemailer.createTransport>);
    await inviteMember(R.ctx, {
      email: "Lea@Faute.test",
      name: "Léa",
      role: "manager",
      allEstablishments: true,
    } as Parameters<typeof inviteMember>[1]);
    await deliverOutbox(R.org.id);
    const invite = (await rowsOf(R.org.id)).find((r) => r.kind === "invitation")!;
    expect(sent.map((m) => m.headers)).toContainEqual(expect.objectContaining({ "X-Altair-Envoi": invite.id }));
    made.mockRestore();

    const mine = (await rowsOf(R.org.id)).find((r) => r.kind !== "invitation" && r.status === "envoye")!;
    expect(await pass(avis(crypto.randomUUID()))).toBe(0);
    expect(await pass(avis(invite.id), avis(mine.id))).toBe(2);
    expect(await pass(avis(invite.id))).toBe(0);
    const row = (await rowsOf(R.org.id)).find((r) => r.id === invite.id)!;
    expect(row).toMatchObject({ status: "echec", lastError: "Adresse du destinataire refusée par Gmail." });
    // Liens masqués après l'envoi : le renvoi à la main enverrait un e-mail inutilisable.
    expect(canResend((await rowsOf(R.org.id)).find((r) => r.id === mine.id)!)).toBe(false);
    await expect(retryFailedMails(R.ctx, mine.id)).rejects.toThrow("ne peut plus être renvoyé");
    expect((await getPreferences(R.ctx)).mailFailure).toMatchObject({ address: expect.stringContaining("@") });

    const bell = async () =>
      (await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "invitation_non_remise"))).map(
        (n) => ({ ...n, unread: !n.readAt }),
      );
    expect(await bell()).toMatchObject([
      { userId: R.userId, title: "Invitation non remise à Léa", href: "/administration/membres", unread: true },
    ]);
    await settleSolvedAlerts();
    expect((await bell())[0]!.unread).toBe(true);
    // Invitation renvoyée : l'alerte ne compte plus.
    const [m] = await db
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.users.email, "lea@faute.test"));
    await resendInvite(R.ctx, m!.id);
    await deliverOutbox(R.org.id);
    await settleSolvedAlerts();
    expect((await bell())[0]!.unread).toBe(false);
  });

  it("le restaurant de l'exploitant et un restaurant avec sa propre boîte gardent leur boîte", async () => {
    expect((await teamMailConfig(T.org.id))?.via).toBeUndefined();
    const own = await makeTenant("Brasserie");
    await db.insert(schema.integrationConnections).values({
      organizationId: own.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "brasserie@example.com", senderName: "Brasserie", appUrl: "https://altair.example" },
    });
    expect(await teamMailConfig(own.org.id)).toEqual({
      address: "brasserie@example.com",
      senderName: "Brasserie",
      appUrl: "https://altair.example",
    });
  });

  it("jamais pour une démonstration, un restaurant suspendu, ni si la boîte n'est pas celle de l'exploitant", async () => {
    const demo = await makeTenant("Demo");
    await db.update(schema.organizations).set({ isDemo: true }).where(eq(schema.organizations.id, demo.org.id));
    expect(await teamMailConfig(demo.org.id)).toBeNull();
    const sus = await makeTenant("Suspendu");
    await db
      .update(schema.organizations)
      .set({ suspendedAt: new Date() })
      .where(eq(schema.organizations.id, sus.org.id));
    expect(await teamMailConfig(sus.org.id)).toBeNull();
    await db.update(schema.organizations).set({ isTest: false }).where(eq(schema.organizations.id, T.org.id));
    expect(await teamMailConfig(R.org.id)).toBeNull();
    // Un e-mail déjà en file via la plateforme attend : il ne part pas par une boîte qui n'est plus celle de l'exploitant.
    await enqueueMailId(
      db,
      R.org.id,
      { kind: "planning", to: "salarie@example.com", subject: "Planning", text: "Bonjour" },
      {
        address: "envoi@altair.example",
        senderName: "Bistrot via ALTAIR",
        appUrl: "https://altair.example",
        via: "plateforme",
      },
    );
    expect(await deliverOutbox(R.org.id)).toEqual({ sent: 0, failed: 0 });
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, T.org.id));
    expect(await deliverOutbox(R.org.id)).toEqual({ sent: 1, failed: 0 });
  });

  it(`limite : au plus ${PLATFORM_FALLBACK_PER_HOUR} e-mails par heure et par restaurant`, async () => {
    const L = await makeTenant("Limite");
    await ageOrg(L.org.id);
    const cfg = (await teamMailConfig(L.org.id))!;
    let n = 0;
    for (let i = 0; i < PLATFORM_FALLBACK_PER_HOUR + 5; i++) {
      if (
        await enqueueMailId(
          db,
          L.org.id,
          { kind: "planning", to: `s${i}@example.com`, subject: "Planning", text: "Bonjour" },
          cfg,
        )
      )
        n++;
    }
    expect(n).toBe(PLATFORM_FALLBACK_PER_HOUR);
    expect(await teamMailConfig(L.org.id)).toBeNull();
    // Les e-mails de sa propre boîte ne sont pas comptés : la limite ne concerne que la boîte ALTAIR.
    expect(
      (
        await db
          .select()
          .from(O)
          .where(and(eq(O.organizationId, L.org.id), eq(O.via, "plateforme")))
      ).length,
    ).toBe(PLATFORM_FALLBACK_PER_HOUR);
  });

  it("restaurant inscrit depuis moins de 7 jours : petit quota (S-03, inscription sans vérification de l'adresse)", async () => {
    const N = await makeTenant("Nouveau");
    const cfg = (await teamMailConfig(N.org.id))!;
    let n = 0;
    for (let i = 0; i < PLATFORM_FALLBACK_NEW_PER_HOUR + 3; i++)
      if (
        await enqueueMailId(db, N.org.id, { kind: "planning", to: `n${i}@example.com`, subject: "P", text: "B" }, cfg)
      )
        n++;
    expect(n).toBe(PLATFORM_FALLBACK_NEW_PER_HOUR);
    const now = new Date("2026-12-17T12:00:00Z");
    expect(fallbackLimits(new Date("2026-12-15T12:00:00Z"), now)).toEqual({
      hour: PLATFORM_FALLBACK_NEW_PER_HOUR,
      day: PLATFORM_FALLBACK_NEW_PER_DAY,
    });
    expect(fallbackLimits(new Date("2026-12-01T12:00:00Z"), now).hour).toBe(PLATFORM_FALLBACK_PER_HOUR);
  });

  it("les alertes laissent un tiers du quota aux invitations et aux documents", async () => {
    const L = await makeTenant("Alertes");
    const cfg = (await teamMailConfig(L.org.id))!;
    const alertMax = Math.floor(PLATFORM_FALLBACK_NEW_PER_HOUR * PLATFORM_FALLBACK_ALERT_SHARE);
    let sent = 0;
    for (let i = 0; i < alertMax + 3; i++)
      sent += (
        await dispatchNotification(db, L.org.id, [L.userId], {
          category: "maintenance",
          kind: "panne_reparee",
          title: `Panne ${i}`,
        })
      ).email;
    expect(sent).toBe(alertMax);
    // L'alerte refusée par e-mail reste dans la cloche, et l'invitation part.
    const bell = await db.select().from(schema.notifications).where(eq(schema.notifications.organizationId, L.org.id));
    expect(bell).toHaveLength(alertMax + 3);
    const invite = { kind: "invitation", to: "nouveau@example.com", subject: "Invitation", text: "Bonjour" };
    expect(await enqueueMailId(db, L.org.id, invite, cfg)).toBeTruthy();
  });

  it("rappel HACCP répété : un seul e-mail par jour et par restaurant, la cloche garde tout", async () => {
    const send = (title: string, est: string, kind = "haccp_en_retard") =>
      dispatchNotification(db, R.org.id, [R.userId], { category: "hygiene", kind, title, href: `/haccp?e=${est}` });
    const D = schema.notificationDeliveries;
    // Un essai plus haut a laissé cette adresse refusée : au repos (C16-150), puis oublié pour la suite.
    expect((await send("Avant", "a")).email).toBe(0);
    await db.delete(O).where(and(eq(O.organizationId, R.org.id), eq(O.status, "echec")));
    expect((await send("Ouverture", "a")).email).toBe(1);
    expect(await send("Midi et 1 autre", "a")).toMatchObject({ email: 0, inApp: 1 });
    // Autre restaurant, autre sujet, ou premier e-mail refusé : il part.
    expect((await send("Ouverture", "b")).email).toBe(1);
    expect((await send("Écart", "a", "ecart_en_retard")).email).toBe(1);
    await db
      .update(O)
      .set({ status: "echec" })
      .where(and(eq(O.organizationId, R.org.id), eq(O.kind, "haccp_en_retard")));
    expect((await send("Soir et 2 autres", "a")).email).toBe(1);
    expect((await send("Nuit et 3 autres", "a")).email).toBe(0);
    // Le lendemain, de nouveau.
    await db
      .update(D)
      .set({ createdAt: new Date(Date.now() - 86_400_000) })
      .where(eq(D.organizationId, R.org.id));
    expect((await send("Ouverture du lendemain", "a")).email).toBe(1);
  });

  it("le nom du restaurant dans l'expéditeur ne peut imiter ni une adresse ni un lien (S-03)", () => {
    expect(senderLabel('Banque <securite@banque.fr> "Urgent"')).toBe("Banque Urgent");
    expect(senderLabel("Votre colis https://arnaque.example/x")).toBe("Votre colis");
    expect(senderLabel("  ")).toBe("Votre restaurant");
    expect(senderLabel("Le Bistrot du Coin")).toBe("Le Bistrot du Coin");
    expect(senderLabel("x".repeat(80)).length).toBe(40);
  });

  it("document à signer : la limite atteinte se dit, sans demander d'activer l'envoi (C05-044)", async () => {
    const L = await makeTenant("Limite");
    const rows = (n: number) =>
      Array.from({ length: n }, () => ({
        organizationId: L.org.id,
        kind: "notification",
        toEmail: "a@example.com",
        subject: "x",
        text: "x",
        via: "plateforme",
      }));
    await db.insert(O).values(rows(PLATFORM_FALLBACK_NEW_PER_HOUR));
    const doc = {
      bytes: new Uint8Array([1]),
      fileName: "x.pdf",
      info: {
        title: "x",
        companyName: "x",
        representative: "x",
        establishmentId: L.org.id,
        email: "a@example.com",
        firstName: "A",
      },
    };
    await expect(sendForSignature(L.ctx, L.userId, doc, { kind: "fiche_poste", label: "x" })).rejects.toThrow(
      /Limite d'envoi d'e-mails atteinte/,
    );
  });
});
