import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  RetentionError,
  holdRecord,
  monthsAgo,
  releaseHold,
  retentionOverview,
  runRetention,
  runRetentionRule,
  upcomingRecords,
} from "@/lib/services/compliance/retention";
import { insertUser } from "@/lib/services/core/auth";
import { tabletPersonEmail } from "@/lib/services/account/tablet-people";
import { maskLinkKeys } from "@/lib/mail/liens";
import { RETENTION_RULES } from "@/lib/privacy/retention";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

/** Lot 3 Base de données (v0.489, ADR-302) : durées de conservation, préavis de 30 jours, fiches gardées. Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;
const NOW = new Date("2030-06-15T03:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const q = async <T>(text: string, values: unknown[] = []) => (await pool.query(text, values)).rows as T[];

async function employee(org: string, e: string, n: number, archivedDaysAgo: number | null) {
  const [r] = await q<{ id: string }>(
    `INSERT INTO employees (organization_id, establishment_id, team, registry_number, first_name, birth_name, last_name, email, phone, birth_date, iban_enc, archived_at)
    VALUES ($1, $2, 'Cuisine', $3, 'Inès', 'Exemple', 'Exemple', 'ines${n}@test.local', '0600000000', '1990-01-01', 'chiffre', $4) RETURNING id`,
    [org, e, n, archivedDaysAgo === null ? null : ago(archivedDaysAgo)],
  );
  return r!.id;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alpha");
  B = await makeTenant("Beta");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Alpha SAS" })).id,
      name: "Alpha",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Beta SAS" })).id,
      name: "Beta",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("durées de conservation", () => {
  it("le catalogue couvre chaque règle de la base une fois", () => {
    expect(new Set(RETENTION_RULES.map((r) => r.key)).size).toBe(RETENTION_RULES.length);
    for (const r of RETENTION_RULES) expect(r.months).toBeGreaterThan(0);
  });

  it("rien n'est effacé avant 30 jours de préavis ; puis anonymisation, journal sans les données", async () => {
    const gone = await employee(A.ctx.organizationId, est, 1, 6 * 365); // parti il y a 6 ans : identité à retirer
    const recent = await employee(A.ctx.organizationId, est, 2, 365); // parti il y a 1 an : rien
    const present = await employee(A.ctx.organizationId, est, 3, null); // présent : rien
    const other = await employee(B.ctx.organizationId, estB, 1, 6 * 365); // autre restaurant : traité pour lui seul

    // Prénom gardé aussi par le compte de la tablette HACCP (C14-129).
    const onTablet = async (id: string) =>
      (
        await insertUser(db, {
          email: tabletPersonEmail(crypto.randomUUID(), id),
          displayName: "Inès T. · Tablette HACCP Cuisine",
          disabled: true,
          createdByOrganizationId: A.ctx.organizationId,
        })
      ).id;
    const goneTablet = await onTablet(gone);
    const presentTablet = await onTablet(present);

    // Panne entre le préavis et sa date (C16-233) : ni l'un ni l'autre, sinon il repartait à chaque passe.
    const N = schema.notifications;
    await db.execute(
      sql`alter table retention_states add constraint panne_test check (first_notice_at is null) not valid`,
    );
    try {
      await expect(runRetentionRule(A.ctx.organizationId, "salarie_identite", NOW)).rejects.toThrow();
    } finally {
      await db.execute(sql`alter table retention_states drop constraint panne_test`);
    }
    expect(await db.$count(N, eq(N.kind, "conservation_preavis"))).toBe(0);

    // Premier passage : préavis seulement.
    const first = await runRetentionRule(A.ctx.organizationId, "salarie_identite", NOW);
    expect(first).toEqual({ notified: 1, applied: 0 });
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "conservation_preavis")));
    expect(notes).toHaveLength(1);
    expect(
      (await q<{ first_name: string }>(`SELECT first_name FROM employees WHERE id = $1`, [gone]))[0]!.first_name,
    ).toBe("Inès");

    // 31 jours plus tard : anonymisé.
    const later = new Date(NOW.getTime() + 31 * 86_400_000);
    const second = await runRetentionRule(A.ctx.organizationId, "salarie_identite", later);
    expect(second.applied).toBe(1);
    const [row] = await q<Record<string, unknown>>(
      `SELECT first_name, last_name, email, phone, birth_date, iban_enc, anonymized_at, registry_number FROM employees WHERE id = $1`,
      [gone],
    );
    expect(row).toMatchObject({
      first_name: "Ancien",
      last_name: "salarié n° 1",
      email: null,
      phone: null,
      birth_date: null,
      iban_enc: "chiffre",
      registry_number: 1,
    });
    expect(row!.anonymized_at).not.toBeNull();
    const shown = async (id: string) =>
      (await q<{ display_name: string }>(`SELECT display_name FROM users WHERE id = $1`, [id]))[0]!.display_name;
    expect(await shown(goneTablet)).toBe("Compte supprimé");
    expect(await shown(presentTablet)).toMatch(/^Inès/);
    for (const id of [recent, present])
      expect(
        (await q<{ first_name: string }>(`SELECT first_name FROM employees WHERE id = $1`, [id]))[0]!.first_name,
      ).toBe("Inès");
    expect(
      (await q<{ first_name: string }>(`SELECT first_name FROM employees WHERE id = $1`, [other]))[0]!.first_name,
    ).toBe("Inès");
    const [log] = await q<{ after: { rule: string; count: number; ids: string[] } }>(
      `SELECT after FROM audit_log WHERE action = 'retention.apply' AND organization_id = $1`,
      [A.ctx.organizationId],
    );
    expect(log!.after).toMatchObject({ rule: "salarie_identite", count: 1, ids: [gone] });
    expect(JSON.stringify(log)).not.toContain("Inès");

    // IBAN : 6 ans après le départ (règle à part).
    await runRetentionRule(A.ctx.organizationId, "salarie_banque", NOW);
    expect((await runRetentionRule(A.ctx.organizationId, "salarie_banque", later)).applied).toBe(1);
    expect(
      (await q<{ iban_enc: string | null }>(`SELECT iban_enc FROM employees WHERE id = $1`, [gone]))[0]!.iban_enc,
    ).toBeNull();
  });

  it("bulletins de paie gardés 50 ans avec le nom, le reste du dossier part ; puis tout part (C13-147)", async () => {
    const org = A.ctx.organizationId;
    const id = await employee(org, est, 40, 6 * 365);
    const autre = await employee(org, est, 41, 6 * 365);
    const file = (e: string, category: string, days: number) =>
      q(
        `INSERT INTO employee_files (organization_id, employee_id, category, title, file_name, mime, size, data, uploaded_by, created_at)
        VALUES ($1, $2, $3, 'Document', 'd.pdf', 'application/pdf', 4, '\\x25504446', $4, $5)`,
        [org, e, category, A.userId, ago(days)],
      );
    await file(id, "bulletin", 7 * 365);
    await file(id, "identite", 7 * 365);
    await file(autre, "identite", 7 * 365);
    const run = async (at: Date) => {
      const premier = await runRetentionRule(org, "salarie_identite", at);
      const second = await runRetentionRule(org, "salarie_identite", new Date(at.getTime() + 31 * 86_400_000));
      return premier.applied + second.applied;
    };
    const fiche = async (e: string) =>
      (
        await q<Record<string, unknown>>(
          `SELECT first_name, last_name, birth_date IS NOT NULL AS ne, email, phone,
            (SELECT array_agg(category) FROM employee_files f WHERE f.employee_id = e.id) AS files FROM employees e WHERE id = $1`,
          [e],
        )
      )[0];
    expect(await run(NOW)).toBe(2);
    const garde = { first_name: "Inès", last_name: "Exemple", ne: true, email: null, phone: null, files: ["bulletin"] };
    expect(await fiche(id)).toEqual(garde);
    expect(await fiche(autre)).toMatchObject({ first_name: "Ancien", ne: false, files: null });
    // Déjà traitée : elle ne revient ni dans les préavis ni dans les effacements avant la fin des 50 ans.
    await run(new Date("2060-06-15T03:00:00Z"));
    expect(await run(new Date("2061-06-15T03:00:00Z"))).toBe(0);
    expect(await fiche(id)).toEqual(garde);
    expect(await run(new Date("2074-06-15T03:00:00Z"))).toBe(1);
    expect(await fiche(id)).toEqual({
      first_name: "Ancien",
      last_name: "salarié n° 40",
      ne: false,
      email: null,
      phone: null,
      files: null,
    });
  });

  it("fiche gardée avec un motif : jamais effacée tant qu'elle est gardée ; libérée, elle repart", async () => {
    const [c] = await q<{ id: string }>(
      `INSERT INTO customers (organization_id, first_name, last_name, phone, allergies, created_at, updated_at)
      VALUES ($1, 'Paul', 'Fictif', '0611111111', 'arachide', $2, $2) RETURNING id`,
      [A.ctx.organizationId, ago(4 * 365)],
    );
    expect((await upcomingRecords(A.ctx, "clients", NOW)).map((u) => u.label)).toEqual(["Paul Fictif"]);
    await expect(holdRecord(A.ctx, { ruleKey: "clients", entityId: c!.id, reason: "x" })).rejects.toThrow(
      RetentionError,
    );
    await expect(holdRecord(A.ctx, { ruleKey: "pointages", entityId: c!.id, reason: "litige" })).rejects.toThrow(
      RetentionError,
    );
    const hold = (await holdRecord(
      A.ctx,
      { ruleKey: "clients", entityId: c!.id, reason: "Litige en cours (fictif)" },
      NOW,
    ))!;
    expect(hold.reason).toBe("Litige en cours (fictif)");
    // C07-061 : la fiche gardée est nommée à l'écran.
    const clients = (await retentionOverview(A.ctx, NOW)).rules.find((r) => r.key === "clients")!;
    expect(clients.holds.map((h) => [h.label, h.reason])).toEqual([["Paul Fictif", "Litige en cours (fictif)"]]);
    // Gardée : ni préavis, ni effacement.
    expect(await runRetentionRule(A.ctx.organizationId, "clients", NOW)).toEqual({ notified: 0, applied: 0 });
    const later = new Date(NOW.getTime() + 31 * 86_400_000);
    expect((await runRetentionRule(A.ctx.organizationId, "clients", later)).applied).toBe(0);
    // Libérée : nouveau préavis, effacement 30 jours après seulement.
    await releaseHold(A.ctx, hold.id);
    expect(await runRetentionRule(A.ctx.organizationId, "clients", later)).toEqual({ notified: 1, applied: 0 });
    expect(
      (await runRetentionRule(A.ctx.organizationId, "clients", new Date(later.getTime() + 31 * 86_400_000))).applied,
    ).toBe(1);
    const [cu] = await q<Record<string, unknown>>(
      `SELECT first_name, last_name, phone, allergies, anonymized_at FROM customers WHERE id = $1`,
      [c!.id],
    );
    expect(cu).toMatchObject({ first_name: null, last_name: "Client anonymisé", phone: null, allergies: null });
  });

  it("client ancien : un passage ou une modification récente le garde", async () => {
    const vieux = ago(4 * 365);
    const ajouter = async (nom: string, creee: unknown, modifiee: unknown) =>
      (
        await q<{ id: string }>(
          `INSERT INTO customers (organization_id, first_name, last_name, created_at, updated_at) VALUES ($1, 'Essai', $2, $3, $4) RETURNING id`,
          [A.ctx.organizationId, nom, creee, modifiee],
        )
      )[0]!.id;
    const passage = (id: string, quand: unknown) =>
      q(
        `INSERT INTO loyalty_events (organization_id, establishment_id, customer_id, kind, visits, label, created_at) VALUES ($1, $2, $3, 'ajustement', 1, 'Passage', $4)`,
        [A.ctx.organizationId, est, id, quand],
      );
    await ajouter("Sans passage", vieux, vieux);
    await ajouter("Modifié", vieux, ago(10));
    await passage(await ajouter("Passage ancien", vieux, vieux), vieux);
    const fidele = await ajouter("Passage récent", vieux, vieux);
    await passage(fidele, vieux);
    await passage(fidele, ago(10));
    expect((await upcomingRecords(A.ctx, "clients", NOW)).map((u) => u.label).sort()).toEqual([
      "Essai Passage ancien",
      "Essai Sans passage",
    ]);
    await q(`DELETE FROM loyalty_events WHERE organization_id = $1`, [A.ctx.organizationId]);
    await q(`DELETE FROM customers WHERE organization_id = $1 AND first_name = 'Essai'`, [A.ctx.organizationId]);
  });

  it("pointages : effacés malgré la garde « ajout seul », seulement ceux de plus de 3 ans", async () => {
    const e = await employee(A.ctx.organizationId, est, 10, null);
    for (const d of [4 * 365, 10]) {
      await q(
        `INSERT INTO clock_events (organization_id, establishment_id, employee_id, kind, at, day, source, created_by) VALUES ($1, $2, $3, 'in', $4::timestamptz, ($4::timestamptz)::date, 'borne', $5)`,
        [A.ctx.organizationId, est, e, ago(d), A.userId],
      );
    }
    await runRetentionRule(A.ctx.organizationId, "pointages", NOW);
    expect(
      (await runRetentionRule(A.ctx.organizationId, "pointages", new Date(NOW.getTime() + 31 * 86_400_000))).applied,
    ).toBe(1);
    expect(await q(`SELECT 1 FROM clock_events WHERE employee_id = $1`, [e])).toHaveLength(1);
    // La garde reste en place hors de cette transaction.
    await expect(pool.query(`DELETE FROM clock_events WHERE employee_id = $1`, [e])).rejects.toThrow(/jamais supprimé/);
  });

  it("photos HACCP (A-38) : photo de réception de plus de 3 ans effacée, le relevé reste", async () => {
    const ids: string[] = [];
    for (const d of [4 * 365, 10]) {
      const [c] = await q<{ id: string }>(
        `INSERT INTO reception_controls (organization_id, establishment_id, supplier_name, conform, decision, recorded_by)
        VALUES ($1, $2, 'Marée fictive', true, 'accepte', $3) RETURNING id`,
        [A.ctx.organizationId, est, A.userId],
      );
      await q(
        `INSERT INTO reception_control_photos (control_id, organization_id, data, mime, size, created_at) VALUES ($1, $2, '\\x00', 'image/jpeg', 1, $3)`,
        [c!.id, A.ctx.organizationId, ago(d)],
      );
      ids.push(c!.id);
    }
    await runRetentionRule(A.ctx.organizationId, "photos_haccp", NOW);
    expect(
      (await runRetentionRule(A.ctx.organizationId, "photos_haccp", new Date(NOW.getTime() + 31 * 86_400_000))).applied,
    ).toBe(1);
    expect(await q(`SELECT control_id FROM reception_control_photos WHERE control_id = ANY($1)`, [ids])).toEqual([
      { control_id: ids[1] },
    ]);
    expect(await q(`SELECT 1 FROM reception_controls WHERE id = ANY($1)`, [ids])).toHaveLength(2);
  });

  it("passe de la nuit : une fois par jour, rien avant 2 h, traces techniques effacées ; écran de synthèse", async () => {
    expect(await runRetention(NOW, { hour: 1 })).toEqual({
      organizations: 0,
      notified: 0,
      applied: 0,
      technical: 0,
      auditIps: 0,
      healthSealed: 0,
      failed: [],
    });
    await q(`INSERT INTO auth_throttle (ip, kind, created_at) VALUES ('192.0.2.1', 'login', $1)`, [ago(2)]);
    // Pièces jointes (C12-019) : celle d'un e-mail encore gardé reste, celle d'un e-mail effacé part, une toute récente reste.
    const pj = async (nom: string, jours: number) =>
      (
        await q<{ id: string }>(
          `INSERT INTO email_attachments (organization_id, file_name, content, size, created_at) VALUES ($1, $2, '\\x00', 1, $3) RETURNING id`,
          [A.ctx.organizationId, nom, ago(jours)],
        )
      )[0]!.id;
    const gardee = await pj("gardee.pdf", 40);
    await pj("orpheline.pdf", 40);
    await pj("recente.pdf", 1);
    await q(
      `INSERT INTO email_outbox (organization_id, kind, to_email, subject, text, status, attachment_id, created_at) VALUES ($1, 'essai', 'a@test.local', 'Essai', 'Essai', 'envoye', $2, $3)`,
      [A.ctx.organizationId, gardee, ago(40)],
    );
    const r = await runRetention(NOW, { hour: 3 });
    expect(await q(`SELECT file_name FROM email_attachments ORDER BY file_name`)).toEqual([
      { file_name: "gardee.pdf" },
      { file_name: "recente.pdf" },
    ]);
    expect(r.organizations).toBeGreaterThanOrEqual(1); // Alpha vient de passer (règles ci-dessus) : seul Beta est relu
    expect(r.technical).toBeGreaterThanOrEqual(1);
    expect((await runRetention(new Date(NOW.getTime() + 3600_000), { hour: 4 })).organizations).toBe(0);
    const o = await retentionOverview(A.ctx, NOW);
    expect(o.rules.map((x) => x.key)).toEqual(RETENTION_RULES.map((x) => x.key));
    expect(o.canManage).toBe(true);
    await expect(retentionOverview({ ...A.ctx, role: "staff" }, NOW)).rejects.toThrow();
    expect(
      await db
        .select()
        .from(schema.retentionStates)
        .where(eq(schema.retentionStates.organizationId, B.ctx.organizationId)),
    ).not.toHaveLength(0);
    void sql;
  });

  it("un effacement technique refusé par la base n'arrête pas les suivants, et il est signalé (C12-028)", async () => {
    const vieux = ago(90);
    await q(`INSERT INTO auth_throttle (ip, kind, created_at) VALUES ('192.0.2.9', 'login', $1)`, [vieux]);
    await q(
      `INSERT INTO email_attachments (organization_id, file_name, content, size, created_at) VALUES ($1, 'apres.pdf', '\\x00', 1, $2)`,
      [A.ctx.organizationId, vieux],
    );
    await q(
      `CREATE FUNCTION zz_panne() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'panne simulée'; END $$`,
    );
    await q(`CREATE TRIGGER zz_panne BEFORE DELETE ON auth_throttle FOR EACH ROW EXECUTE FUNCTION zz_panne()`);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await runRetention(new Date(NOW.getTime() + 7200_000), { hour: 5 });
      expect(r.failed).toEqual(["essais de connexion"]);
    } finally {
      log.mockRestore();
      await q(`DROP TRIGGER zz_panne ON auth_throttle`);
      await q(`DROP FUNCTION zz_panne()`);
    }
    expect(await q(`SELECT 1 FROM email_attachments WHERE file_name = 'apres.pdf'`)).toEqual([]);
  });

  it("les liens personnels des e-mails partis ne se lisent plus ; un e-mail encore à envoyer ou à renvoyer garde le sien", async () => {
    const lien = "Bonjour,\nhttps://altair.test/signer#jeton=clef-Fictive_1\nMerci.";
    const add = async (status: string, days: number) =>
      (
        await q<{ id: string }>(
          `INSERT INTO email_outbox (organization_id, kind, to_email, subject, text, status, created_at)
          VALUES ($1, 'signature_demande', 'ines@test.local', 'À signer', $2, $3, $4) RETURNING id`,
          [A.ctx.organizationId, lien, status, ago(days)],
        )
      )[0]!.id;
    const [parti, vieilEchec, echec, attente] = [
      await add("envoye", 1),
      await add("echec", 8),
      await add("echec", 2),
      await add("en_attente", 1),
    ];
    expect((await runRetention(NOW, { force: true })).failed).toEqual([]);
    const text = async (id: string) =>
      (await q<{ text: string }>(`SELECT text FROM email_outbox WHERE id = $1`, [id]))[0]!.text;
    for (const id of [parti, vieilEchec]) {
      expect(await text(id)).toBe("Bonjour,\nhttps://altair.test/signer#jeton=(masqué)\nMerci.");
      expect(maskLinkKeys(lien)).toBe(await text(id));
    }
    for (const id of [echec, attente]) expect(await text(id)).toBe(lien);
  });

  it("lecture groupée (C12-030) : même résultat que les règles une par une, préavis et effacement compris", async () => {
    const C = await makeTenant("Gamma"),
      D = await makeTenant("Delta");
    const client = async (org: string) =>
      (
        await q<{ id: string }>(
          `INSERT INTO customers (organization_id, first_name, last_name, created_at, updated_at) VALUES ($1, 'Léa', 'Fictive', $2, $2) RETURNING id`,
          [org, ago(4 * 365)],
        )
      )[0]!.id;
    const etats = (org: string) =>
      q(
        `SELECT rule_key, first_notice_at, last_notice_at, last_notice_count, last_run_at, last_applied
        FROM retention_states WHERE organization_id = $1 ORDER BY rule_key`,
        [org],
      );
    const orgs = [C.ctx.organizationId, D.ctx.organizationId] as const;
    for (const org of orgs) {
      await client(org);
      // Règle calme aujourd'hui, mais qui a effacé 7 fiches par le passé : son dernier passage compte désormais 0.
      await q(
        `INSERT INTO retention_states (organization_id, rule_key, first_notice_at, last_applied) VALUES ($1, 'prospects', $2, 7)`,
        [org, ago(100)],
      );
    }
    for (const jours of [0, 31]) {
      const at = new Date(NOW.getTime() + jours * 86_400_000);
      // Delta : règles une par une, comme avant ; Gamma : passe de la nuit.
      for (const r of RETENTION_RULES) await runRetentionRule(orgs[1], r.key, at);
      expect((await runRetention(at, { hour: 3 })).failed).toEqual([]);
      expect(await etats(orgs[0])).toEqual(await etats(orgs[1]));
      expect(await etats(orgs[0])).toHaveLength(RETENTION_RULES.length);
    }
    expect(await etats(orgs[0])).toContainEqual(expect.objectContaining({ rule_key: "clients", last_applied: 1 }));
    expect(await etats(orgs[0])).toContainEqual(expect.objectContaining({ rule_key: "prospects", last_applied: 0 }));
    expect(await q(`SELECT DISTINCT last_name FROM customers WHERE organization_id = ANY($1)`, [orgs])).toEqual([
      { last_name: "Client anonymisé" },
    ]);
  });

  it("lecture groupée refusée : toutes les règles sont quand même déroulées (C12-030)", async () => {
    const at = new Date(NOW.getTime() + 60 * 86_400_000);
    let refus = 0;
    const base = new Proxy(db, {
      get: (cible, nom) => {
        const v = Reflect.get(cible, nom) as unknown;
        if (nom !== "execute") return typeof v === "function" ? (v.bind(cible) as unknown) : v;
        return (query: Parameters<typeof db.execute>[0]) => {
          if (JSON.stringify((query as { queryChunks?: unknown }).queryChunks).includes("::text AS k WHERE")) {
            refus++;
            throw new Error("panne simulée");
          }
          return db.execute(query);
        };
      },
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await runRetention(at, { hour: 3 }, base);
      expect(refus).toBe(r.organizations);
      expect(refus).toBeGreaterThan(0);
      expect(r.failed).toEqual([]);
    } finally {
      log.mockRestore();
    }
    const passees = await q(
      `SELECT s.rule_key FROM retention_states s JOIN organizations o ON o.id = s.organization_id WHERE o.name LIKE 'Gamma%' AND s.last_run_at = $1`,
      [at],
    );
    expect(passees).toHaveLength(RETENTION_RULES.length);
  });

  it("notes lues chez Google par un compte déconnecté depuis : effacées ; celles d'un compte relié ou tapées à la main restent (C13-188)", async () => {
    await db
      .insert(schema.integrationConnections)
      .values({ organizationId: B.ctx.organizationId, provider: "google_account", status: "error" });
    const note = { rating: "4.6", reviewCount: 10, recordedOn: "2030-06-01" };
    const a = { ...note, organizationId: A.ctx.organizationId, establishmentId: est };
    await db.insert(schema.reviewPlatformRatings).values([
      { ...a, platform: "google", origin: "google" },
      { ...a, platform: "tripadvisor", origin: "saisie" },
      { ...note, organizationId: B.ctx.organizationId, establishmentId: estB, platform: "google", origin: "google" },
    ]);
    expect((await runRetention(NOW)).failed).toEqual([]);
    expect(await q(`SELECT organization_id AS org, origin FROM review_platform_ratings ORDER BY origin`)).toEqual([
      { org: B.ctx.organizationId, origin: "google" },
      { org: A.ctx.organizationId, origin: "saisie" },
    ]);
  });
  it("préavis : accès arrêté ou personne de prévenu, rien n'est effacé ; à la reprise les 30 jours repartent (C16-163)", async () => {
    const C = await makeTenant("Epsilon");
    const org = C.ctx.organizationId;
    const nom = async () =>
      (await q<{ last_name: string }>(`SELECT last_name FROM customers WHERE organization_id = $1`, [org]))[0]!
        .last_name;
    const premier = async () =>
      (
        await q<{ d: Date | null }>(
          `SELECT first_notice_at d FROM retention_states WHERE organization_id = $1 AND rule_key = 'clients'`,
          [org],
        )
      )[0]?.d ?? null;
    const jour = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
    const nuit = (n: number) => runRetention(jour(n), { hour: 3 });
    const suspendre = (oui: boolean) =>
      q(`UPDATE organizations SET suspended_at = $2 WHERE id = $1`, [org, oui ? NOW : null]);
    await q(
      `INSERT INTO customers (organization_id, first_name, last_name, created_at, updated_at) VALUES ($1, 'Léa', 'Fictive', $2, $2)`,
      [org, ago(4 * 365)],
    );
    // Suspendue : aucun préavis ne compte, même par la règle seule.
    await suspendre(true);
    await runRetentionRule(org, "clients", jour(0));
    expect(await premier()).toBeNull();
    await suspendre(false);
    await nuit(1);
    expect(await premier()).toEqual(jour(1));
    // Accès arrêté le lendemain, pendant deux mois : rien n'est effacé.
    await accesArrete(org, true);
    await nuit(32);
    expect(await nom()).toBe("Fictive");
    await accesArrete(org, false);
    // Réouverture : un nouveau préavis, puis 30 jours.
    await nuit(60);
    expect(await nom()).toBe("Fictive");
    expect(await premier()).toEqual(jour(60));
    await nuit(80);
    expect(await nom()).toBe("Fictive");
    await nuit(91);
    expect(await nom()).toBe("Client anonymisé");
  });
});

it("C16-317 : le rappel de chaque semaine donne la vraie date d'effacement, pas « dans 30 jours »", async () => {
  const C = await makeTenant("Préavis");
  const org = C.ctx.organizationId;
  const jour = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
  const textes = async () =>
    (
      await q<{ body: string }>(
        `SELECT body FROM notifications WHERE organization_id = $1 AND kind = 'conservation_preavis' ORDER BY created_at`,
        [org],
      )
    ).map((r) => r.body.match(/à partir du ([\d/]+)/)?.[1]);
  const client = (age: number) =>
    q(
      `INSERT INTO customers (organization_id, first_name, last_name, created_at, updated_at) VALUES ($1, 'Léa', 'Fictive', $2, $2)`,
      [org, ago(age)],
    );
  await client(4 * 365);
  await runRetentionRule(org, "clients", jour(0));
  await runRetentionRule(org, "clients", jour(28));
  // Premier préavis le 15 juin 2030 : 30 jours après, quel que soit le jour du rappel.
  expect(await textes()).toEqual(["15/07/2030", "15/07/2030"]);
  expect((await runRetentionRule(org, "clients", jour(30))).applied).toBe(1);
  // Une autre fiche, qui atteint son terme dans 20 jours : c'est cette date qui compte.
  await client(3 * 365 + 1 - 20 - 36);
  await runRetentionRule(org, "clients", jour(36));
  const last = (await textes()).at(-1)!.split("/").reverse().join("-");
  const wait = (Date.parse(last) - jour(36).getTime()) / 86_400_000;
  expect(wait).toBeGreaterThan(17);
  expect(wait).toBeLessThan(22);
});

it("C16-293 : en fin de mois, la durée de conservation n'est jamais raccourcie", () => {
  const cut = (d: string, n: number) =>
    monthsAgo(new Date(`${d}T03:00:00.000Z`), n)
      .toISOString()
      .slice(0, 10);
  expect(cut("2027-03-31", 1)).toBe("2027-02-28");
  expect(cut("2027-05-31", 6)).toBe("2026-11-30");
  expect(cut("2028-02-29", 36)).toBe("2025-02-28");
  expect(cut("2030-06-15", 24)).toBe("2028-06-15");
});
