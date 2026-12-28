import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import { createCustomer } from "@/lib/services/reservations/customers";
import { mergeCustomers } from "@/lib/services/reservations/customers-doublons";
import { tellUndelivered } from "@/lib/services/core/mail-retours";
import { runRetention, runRetentionRule } from "@/lib/services/compliance/retention";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { publicBook, publicGroupRequest, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { publicCancelReservation } from "@/lib/services/reservations/reservation-self-service";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { nommeDans } from "@/lib/services/steering/ialtair-oubli";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit RGPD du 23/12/2026 : après un effacement, le nom et l'adresse ne doivent plus se trouver NULLE PART dans la base.
 * On ne liste pas les tables à vérifier : on fouille toutes les colonnes de toutes les tables. Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const NOW = new Date("2030-06-15T03:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const q = async <T>(text: string, values: unknown[] = []) => (await pool.query(text, values)).rows as T[];

/** Tables où un mot apparaît encore, toutes colonnes confondues (le journal est une preuve en ajout seul, documentée à part). */
async function tablesWith(word: string): Promise<string[]> {
  const tables = await q<{ t: string }>(
    `SELECT table_name t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'audit_log'`,
  );
  const found: string[] = [];
  for (const { t } of tables)
    if ((await q(`SELECT 1 FROM "${t}" x WHERE to_jsonb(x)::text ILIKE $1 LIMIT 1`, [`%${word}%`])).length)
      found.push(t);
  return found.sort();
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Effacement", "owner", ["haccp", "rh", "achats", "marketing"]);
  const company = await createCompany(A.ctx, { legalName: "Effacement SAS" });
  est = (await createEstablishment(A.ctx, { companyId: company.id, name: "Effacement" })).id;
});
afterAll(async () => {
  await pool.end();
});

/** Conversation avec IA.LTAIR : des échanges [question, réponse]. */
async function discuter(echanges: [string, string][]): Promise<string> {
  const org = A.ctx.organizationId;
  const [c] = await q<{ id: string }>(
    `INSERT INTO ai_conversations (organization_id, user_id, title) VALUES ($1, $2, $3) RETURNING id`,
    [org, A.userId, echanges[0]![0]],
  );
  for (const [i, [question, reponse]] of echanges.entries())
    for (const [j, texte] of [question, reponse].entries())
      await q(
        `INSERT INTO ai_messages (organization_id, conversation_id, role, content, tools, created_at) VALUES ($1, $2, $3, $4, $5, now() + $6 * interval '1 second')`,
        [
          org,
          c!.id,
          j ? "assistant" : "user",
          texte,
          JSON.stringify(j ? [{ name: "ialtair", input: { blocs: [], contexte: { question } } }] : []),
          i * 2 + j,
        ],
      );
  return c!.id;
}
const messagesDe = (id: string) =>
  q<{ content: string }>(`SELECT content FROM ai_messages WHERE conversation_id = $1 ORDER BY created_at`, [id]).then(
    (x) => x.map((m) => m.content),
  );

describe("effacement complet", () => {
  it("salarié parti depuis plus de 5 ans : plus aucune trace de son nom ni de son adresse, compte compris", async () => {
    const org = A.ctx.organizationId;
    const mail = "zorglubine@test.local";
    const [user] = await q<{ id: string }>(
      `INSERT INTO users (email, username, display_name, password_hash, notification_phone)
      VALUES ($1, 'zorglubine', 'Zorglubine Test', 'x', '0600000001') RETURNING id`,
      [mail],
    );
    await q(
      `INSERT INTO sessions (id, user_id, organization_id, expires_at, ip, user_agent) VALUES ('s1', $1, $2, $3, '203.0.113.7', 'Navigateur')`,
      [user!.id, org, ago(-1)],
    );
    const [e] = await q<{ id: string }>(
      `INSERT INTO employees (organization_id, establishment_id, team, registry_number, first_name, birth_name, last_name, email, user_id, archived_at)
      VALUES ($1, $2, 'Salle', 1, 'Zorglubine', 'Test', 'Test', $3, $4, $5) RETURNING id`,
      [org, est, mail, user!.id, ago(6 * 365)],
    );
    await q(
      `INSERT INTO signature_requests (organization_id, establishment_id, employee_id, kind, title, file_name, document_pdf, document_sha256, status, signer_email, employer_name, token_hash, expires_at, signed_at, signed_name, created_by)
      VALUES ($1, $2, $3, 'contrat', 'Contrat Zorglubine', 'contrat.pdf', '\\x25504446', 'x', 'signe', $4, 'Direction', 'jeton', now(), now(), 'Zorglubine Test', $5)`,
      [org, est, e!.id, mail, A.userId],
    );
    await q(
      `INSERT INTO candidates (organization_id, establishment_id, first_name, last_name, email, stage, employee_id, created_by)
      VALUES ($1, $2, 'Zorglubine', 'Test', $3, 'embauche', $4, $5)`,
      [org, est, mail, e!.id, A.userId],
    );
    await q(
      `INSERT INTO privacy_requests (organization_id, establishment_id, subject_kind, employee_id, subject_label, request_type, channel, received_on)
      VALUES ($1, $2, 'salarie', $3, 'Zorglubine Test', 'acces', 'email', '2024-01-02')`,
      [org, est, e!.id],
    );
    await q(
      `INSERT INTO sales_server_links (organization_id, establishment_id, employee_id, server_label, server_key, created_by)
      VALUES ($1, $2, $3, 'ZORGLUBINE', 'zorglubine', $4)`,
      [org, est, e!.id, A.userId],
    );
    await discuter([["planning de zorglubine", "Horaires : Zorglubine Test\n- lundi 10:00"]]);
    expect((await tablesWith("zorglubine")).length).toBeGreaterThan(5);

    await runRetentionRule(org, "salarie_identite", NOW);
    const done = await runRetentionRule(org, "salarie_identite", new Date(NOW.getTime() + 31 * 86_400_000));
    expect(done.applied).toBe(1);
    expect(await tablesWith("zorglubine")).toEqual([]);
    const [u] = await q<Record<string, unknown>>(
      `SELECT username, notification_phone, disabled_at IS NOT NULL AS off, (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id) AS sessions
      FROM users u WHERE id = $1`,
      [user!.id],
    );
    expect(u).toEqual({ username: null, notification_phone: null, off: true, sessions: 0 });
  });

  it("un ancien salarié encore membre d'une société garde son compte", async () => {
    const org = A.ctx.organizationId;
    await q(
      `INSERT INTO employees (organization_id, establishment_id, team, registry_number, first_name, birth_name, last_name, user_id, archived_at)
      VALUES ($1, $2, 'Salle', 2, 'Gardé', 'Compte', 'Compte', $3, $4)`,
      [org, est, A.userId, ago(6 * 365)],
    );
    // Moins de 37 jours après le préavis précédent : au-delà, les 30 jours repartiraient (C16-163).
    const later = new Date(NOW.getTime() + 60 * 86_400_000);
    expect((await runRetentionRule(org, "salarie_identite", later)).applied).toBe(1);
    const [u] = await q<{ disabled_at: Date | null }>(`SELECT disabled_at FROM users WHERE id = $1`, [A.userId]);
    expect(u!.disabled_at).toBeNull();
  });

  it("client effacé à sa demande : newsletters, e-mails, demandes et devis non acceptés suivent ; le devis accepté reste", async () => {
    const org = A.ctx.organizationId;
    const mail = "barnabux@test.local";
    const [c] = await q<{ id: string }>(
      `INSERT INTO customers (organization_id, first_name, last_name, email) VALUES ($1, 'Barnabux', 'Client', $2) RETURNING id`,
      [org, mail],
    );
    const [camp] = await q<{ id: string }>(
      `INSERT INTO marketing_campaigns (organization_id, establishment_id, title, segment, subject, body, created_by) VALUES ($1, $2, 'Noël', 'tous', 'Noël', 'Texte', $3) RETURNING id`,
      [org, est, A.userId],
    );
    await q(
      `INSERT INTO campaign_recipients (organization_id, campaign_id, customer_id, email, unsubscribe_token_hash) VALUES ($1, $2, $3, $4, 'd1')`,
      [org, camp!.id, c!.id, mail],
    );
    await q(
      `INSERT INTO leads (organization_id, establishment_id, title, contact_name, email, customer_id, created_by) VALUES ($1, $2, 'Repas', 'Barnabux', $3, $4, $5)`,
      [org, est, mail, c!.id, A.userId],
    );
    for (const [n, status] of [
      ["D-1", "refuse"],
      ["D-2", "accepte"],
    ])
      await q(
        `INSERT INTO quotes (organization_id, establishment_id, number, title, customer_id, client_name, status, issued_on, valid_until, lines, total_ht, total_vat, total_ttc, created_by)
        VALUES ($1, $2, $3, 'Repas', $4, 'Barnabux Client', $5, '2030-01-01', '2030-02-01', '[]', 0, 0, 0, $6)`,
        [org, est, n, c!.id, status, A.userId],
      );
    for (const status of ["en_attente", "envoye"])
      await q(
        `INSERT INTO email_outbox (organization_id, kind, to_email, subject, text, status) VALUES ($1, 'campagne', $2, 'Bonjour Barnabux', 'Texte', $3)`,
        [org, mail, status],
      );
    await anonymizeCustomer(A.ctx, c!.id);
    expect(await tablesWith("barnabux")).toEqual(["quotes"]);
    const left = await q<{ number: string }>(`SELECT number FROM quotes WHERE client_name ILIKE '%barnabux%'`);
    expect(left).toEqual([{ number: "D-2" }]);
  });

  it("client venu par les pages publiques : demande de groupe, liste d'attente et alertes de l'équipe suivent", async () => {
    const org = A.ctx.organizationId;
    const mail = "quintelard@test.local";
    const day = addDays(todayParis(), 5);
    await createDefaultServices(A.ctx, est, { serviceCapacity: 20 });
    const token = (await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: true,
      maxCovers: 8,
      autoConfirm: false,
      leadMinutes: 0,
      days: 60,
      groups: true,
    }))!.onlineToken!;
    const meta = { ip: null, userAgent: "vitest" };
    const r = await publicBook(
      token,
      { day, time: "20:00", covers: 2, name: "Quintelard", phone: "0611223399", email: mail },
      meta,
    );
    // Réponse jamais arrivée : l'alerte de l'équipe porte aussi le nom (C16-147).
    await db.transaction((tx) =>
      tellUndelivered(
        tx,
        { id: crypto.randomUUID(), org, kind: "reservation_confirmation", to: mail, request: null },
        "Refusé.",
      ),
    );
    await publicCancelReservation(r.manageToken, meta);
    await publicGroupRequest(
      token,
      { eventKind: "groupe", eventDate: day, guests: "20", contactName: "Quintelard", email: mail },
      meta,
    );
    await q(
      `INSERT INTO reservation_waitlist (organization_id, establishment_id, day, time_from, time_to, covers, name, phone, created_by) VALUES ($1, $2, $3, '19:00', '21:00', 2, 'Quintelard', '06 11 22 33 99', $4)`,
      [org, est, day, A.userId],
    );
    expect(await tablesWith("quintelard")).toEqual(
      expect.arrayContaining(["leads", "notifications", "reservation_waitlist", "reservations"]),
    );
    const [c] = await q<{ id: string }>(`SELECT id FROM customers WHERE email = $1`, [mail]);
    const autre = await discuter([["ventes du petit déjeuner", "Ventes\n- 24/12/2026 · Petit déjeuner"]]);
    const chat = await discuter([
      [
        "la réservation de Quintelard",
        "Réservation au nom de « Quintelard »\n- 24/12/2026 · 20:00 · 2 · Quintelard · Confirmée",
      ],
      ["ca d'hier", "Chiffre d'affaires\n1 200 €"],
      ["et quintelard demain ?", "Aucune réservation."],
    ]);
    await anonymizeCustomer(A.ctx, c!.id);
    expect(await tablesWith("quintelard")).toEqual([]);
    // Seuls les échanges qui le nomment partent ; la question suivante devient le titre.
    expect(await messagesDe(chat)).toEqual(["ca d'hier", "Chiffre d'affaires\n1 200 €"]);
    expect(await q(`SELECT title FROM ai_conversations WHERE id = $1`, [chat])).toEqual([{ title: "ca d'hier" }]);
    expect(await messagesDe(autre)).toHaveLength(2);
    expect(await q(`SELECT title FROM notifications WHERE kind = 'reservation_non_remise'`)).toEqual([
      { title: "Réservation sans e-mail reçu : Client anonymisé, 2 pers." },
    ]);
    const [n] = await q<{ title: string }>(`SELECT title FROM notifications WHERE kind = 'reservation_annulee_client'`);
    expect(n!.title).toBe("Réservation annulée par le client : Client anonymisé, 2 pers.");
  });

  it("fiches fusionnées : les e-mails de l'ancienne adresse partent aussi, pas ceux d'un autre client (C04-313)", async () => {
    const org = A.ctx.organizationId;
    const [garde, retire] = [
      await createCustomer(A.ctx, { lastName: "Fusionnette", email: "fusionnette@exemple.test" }),
      await createCustomer(A.ctx, { lastName: "Fusionnette", email: "ancienne.fusionnette@exemple.test" }),
    ];
    await createCustomer(A.ctx, { lastName: "Voisin", email: "voisin@exemple.test" });
    const mails = ["fusionnette@exemple.test", "ancienne.fusionnette@exemple.test", "voisin@exemple.test"];
    for (const [i, email] of mails.entries()) {
      await q(
        `INSERT INTO reservations (organization_id, establishment_id, customer_id, day, time, starts_at, ends_at, covers, name, email, created_by)
         VALUES ($1, $2, $3, '2030-07-01', '20:00', '2030-07-01T18:00:00Z', '2030-07-01T20:00:00Z', 2, 'Fusionnette', $4, $5)`,
        [org, est, i === 1 ? retire.id : garde.id, email, A.userId],
      );
      await q(
        `INSERT INTO email_outbox (organization_id, kind, to_email, subject, text, status) VALUES ($1, 'reservation_confirmation', $2, 'Votre table', 'Bonjour', 'envoye')`,
        [org, email],
      );
    }
    await mergeCustomers(A.ctx, garde.id, retire.id);
    await anonymizeCustomer(A.ctx, garde.id);
    expect(await tablesWith("fusionnette")).toEqual([]);
    expect(await q(`SELECT 1 FROM email_outbox WHERE to_email = 'voisin@exemple.test'`)).toHaveLength(1);
  });

  it("nom cité dans une conversation : entier dans une phrase, seul dans une case de réponse", () => {
    expect(nommeDans("Camille PÉTIT est en congé", "Camille Petit")).toBe(true);
    expect(nommeDans("- Petit Camille · 3 j", "Camille Petit")).toBe(true);
    expect(nommeDans("- 24/12/2026 · 20:00 · Petit · Confirmée", "Petit")).toBe(true);
    expect(nommeDans("Ventes du petit déjeuner", "Petit")).toBe(false);
    expect(nommeDans("Camille Petitjean", "Camille Petit")).toBe(false);
    expect(nommeDans("un texte", " · ")).toBe(false);
  });

  it("sessions expirées depuis plus de 30 jours effacées, les autres gardées", async () => {
    for (const [id, days] of [
      ["vieille", 31],
      ["recente", 5],
      ["ouverte", -5],
    ] as const)
      await q(`INSERT INTO sessions (id, user_id, expires_at, ip) VALUES ($1, $2, $3, '203.0.113.7')`, [
        id,
        A.userId,
        ago(days),
      ]);
    await runRetention(NOW, { force: true });
    expect((await q<{ id: string }>(`SELECT id FROM sessions ORDER BY id`)).map((s) => s.id)).toEqual([
      "ouverte",
      "recente",
    ]);
  });
});
