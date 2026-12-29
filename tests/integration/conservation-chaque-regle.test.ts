import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runRetentionRule } from "@/lib/services/compliance/retention";
import { RETENTION_RULES, type RetentionRuleKey } from "@/lib/privacy/retention";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Tour 180 : chaque règle de conservation menée jusqu'au bout sur de vraies lignes (dix règles sur quinze n'avaient jamais
 * effacé une seule ligne dans un essai). À chaque fois : la fiche échue part, la récente et celle du voisin restent.
 * Données fictives.
 */
type Tenant = { org: string; user: string; est: string };
let A: Tenant, B: Tenant;
const NOW = new Date("2030-06-15T03:00:00Z");
const LATER = new Date(NOW.getTime() + 31 * 86_400_000);
const q = async <T>(text: string, values: unknown[] = []) => (await pool.query(text, values)).rows as T[];

async function tenant(name: string): Promise<Tenant> {
  const t = await makeTenant(name);
  const c = await createCompany(t.ctx, { legalName: `${name} SAS` });
  return {
    org: t.ctx.organizationId,
    user: t.userId,
    est: (await createEstablishment(t.ctx, { companyId: c.id, name })).id,
  };
}

/** Insère une ligne à partir de ses colonnes ; l'organisation est toujours mise. */
async function add(t: Tenant, table: string, row: Record<string, unknown>) {
  const all: Record<string, unknown> = { organization_id: t.org, ...row };
  const cols = Object.keys(all);
  const [r] = await q<{ id: string }>(
    `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
    Object.values(all),
  );
  return r!.id;
}

let n = 0;
const employee = (t: Tenant) =>
  add(t, "employees", {
    establishment_id: t.est,
    team: "Salle",
    registry_number: ++n,
    first_name: "Inès",
    birth_name: "Exemple",
    last_name: "Exemple",
  });
const quote = (t: Tenant, at: Date, status: string) =>
  add(t, "quotes", {
    establishment_id: t.est,
    number: `D-${++n}`,
    title: "Repas de groupe",
    client_name: "Léa Fictive",
    client_email: "lea@test.local",
    status,
    issued_on: at,
    valid_until: at,
    total_ht: "100",
    total_vat: "10",
    total_ttc: "110",
    accepted_name: status === "accepte" ? "Léa Fictive" : null,
    created_by: t.user,
  });
/** Champ qui portait le nom, une fois la ligne anonymisée : « nom » à lire dans la table. */
type Case = { table: string; make: (t: Tenant, at: Date) => Promise<string>; name?: string };

const CASES: Partial<Record<RetentionRuleKey, Case[]>> = {
  signatures: [
    {
      table: "planning_signatures",
      make: async (t, at) =>
        add(t, "planning_signatures", {
          establishment_id: t.est,
          employee_id: await employee(t),
          week_start: "2025-01-06",
          content_hash: "x",
          signature_png: Buffer.from([0]),
          signed_at: at,
        }),
    },
    {
      table: "hygiene_rule_signatures",
      make: async (t, at) =>
        add(t, "hygiene_rule_signatures", {
          establishment_id: t.est,
          employee_id: await employee(t),
          rules_version: "1",
          rules_text: "Se laver les mains",
          signature_png: Buffer.from([0]),
          signed_at: at,
        }),
    },
  ],
  candidats: [
    {
      table: "candidates",
      make: (t, at) =>
        add(t, "candidates", {
          establishment_id: t.est,
          first_name: "Léa",
          last_name: "Fictive",
          last_contact_at: at,
          created_by: t.user,
        }),
    },
  ],
  prospects: [
    {
      table: "leads",
      make: (t, at) =>
        add(t, "leads", {
          establishment_id: t.est,
          title: "Anniversaire",
          contact_name: "Léa Fictive",
          created_at: at,
          updated_at: at,
          created_by: t.user,
        }),
    },
  ],
  devis_acceptes: [{ table: "quotes", name: "client_name", make: (t, at) => quote(t, at, "accepte") }],
  devis_autres: [{ table: "quotes", name: "client_name", make: (t, at) => quote(t, at, "refuse") }],
  reservations: [
    {
      table: "reservations",
      name: "name",
      make: (t, at) =>
        add(t, "reservations", {
          establishment_id: t.est,
          day: at,
          time: "20:00",
          starts_at: at,
          ends_at: new Date(at.getTime() + 7_200_000),
          covers: 2,
          name: "Léa Fictive",
          phone: "0600000000",
          created_by: t.user,
        }),
    },
  ],
  liste_attente: [
    {
      table: "reservation_waitlist",
      make: (t, at) =>
        add(t, "reservation_waitlist", {
          establishment_id: t.est,
          day: at,
          time_from: "19:00",
          time_to: "21:00",
          covers: 2,
          name: "Léa Fictive",
          phone: "0600000000",
          created_by: t.user,
        }),
    },
  ],
  marketing: [
    {
      table: "whatsapp_sends",
      make: (t, at) =>
        add(t, "whatsapp_sends", {
          establishment_id: t.est,
          batch_id: crypto.randomUUID(),
          phone: "+33600000000",
          template: "essai",
          language: "fr",
          created_at: at,
        }),
    },
  ],
  telechargements: [
    {
      table: "file_downloads",
      make: (t, at) =>
        add(t, "file_downloads", {
          source: "employee_file",
          file_name: "contrat.pdf",
          disposition: "attachment",
          created_at: at,
        }),
    },
  ],
  emails: [
    {
      table: "email_outbox",
      make: (t, at) =>
        add(t, "email_outbox", {
          kind: "essai",
          to_email: "lea@test.local",
          subject: "Bonjour",
          text: "Bonjour Léa",
          status: "envoye",
          created_at: at,
        }),
    },
  ],
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await tenant("Alpha");
  B = await tenant("Beta");
});
afterAll(async () => {
  await pool.end();
});

describe("chaque règle va jusqu'à l'effacement", () => {
  it.each(Object.entries(CASES) as [RetentionRuleKey, Case[]][])("%s", async (key, cases) => {
    const { months, action } = RETENTION_RULES.find((r) => r.key === key)!;
    const old = new Date(NOW.getTime() - (months + 2) * 31 * 86_400_000);
    const recent = new Date(NOW.getTime() - 5 * 86_400_000);
    for (const c of cases) {
      const [gone, kept, other] = [await c.make(A, old), await c.make(A, recent), await c.make(B, old)];
      await runRetentionRule(A.org, key, NOW);
      expect((await runRetentionRule(A.org, key, LATER)).applied).toBe(1);
      const left = await q<{ id: string; name: string | null }>(
        `SELECT id, ${c.name ?? "NULL"} AS name FROM ${c.table} WHERE id = ANY($1)`,
        [[gone, kept, other]],
      );
      const of = (id: string) => left.find((x) => x.id === id);
      if (action === "effacer") expect(of(gone)).toBeUndefined();
      else expect(of(gone)?.name).toBe("Client anonymisé");
      for (const id of [kept, other]) expect(of(id)?.name).toBe(c.name ? "Léa Fictive" : null);
      // Le préavis suivant repart d'une page blanche pour la table suivante de la même règle.
      await q(`DELETE FROM retention_states WHERE organization_id = $1`, [A.org]);
    }
  });

  it("toutes les règles sont essayées ici ou dans retention.test.ts", () => {
    const elsewhere = ["salarie_identite", "salarie_banque", "pointages", "clients", "photos_haccp"];
    expect([...Object.keys(CASES), ...elsewhere].sort()).toEqual(RETENTION_RULES.map((r) => r.key).sort());
  });
});

it("un e-mail encore en attente, un candidat embauché ne partent jamais", async () => {
  const old = new Date("2020-01-10T10:00:00Z");
  const mail = await CASES.emails![0]!.make(A, old);
  await q(`UPDATE email_outbox SET status = 'en_attente' WHERE id = $1`, [mail]);
  const hired = await CASES.candidats![0]!.make(A, old);
  await q(`UPDATE candidates SET stage = 'embauche' WHERE id = $1`, [hired]);
  for (const key of ["emails", "candidats"] as const)
    for (const at of [NOW, LATER]) expect((await runRetentionRule(A.org, key, at)).applied).toBe(0);
  expect(await q(`SELECT id FROM email_outbox WHERE id = $1`, [mail])).toHaveLength(1);
  expect(await q(`SELECT id FROM candidates WHERE id = $1`, [hired])).toHaveLength(1);
});

it("C12-356 : client anonymisé au bout de trois ans, sa carte de fidélité part aussi, y compris chez Google", async () => {
  const old = new Date("2020-01-10T10:00:00Z");
  const customer = (t: Tenant, at: Date) =>
    add(t, "customers", { first_name: "Léa", last_name: "Fictive", created_at: at, updated_at: at });
  const card = (t: Tenant, customerId: string, at: Date, google: boolean) =>
    add(t, "loyalty_cards", {
      establishment_id: t.est,
      customer_id: customerId,
      code: crypto.randomUUID(),
      source: "equipe",
      created_at: at,
      google_wallet_at: google ? at : null,
    });
  const inGoogle = await card(A, await customer(A, old), old, true);
  const plain = await card(A, await customer(A, old), old, false);
  const active = await card(A, await customer(A, NOW), NOW, true);
  const other = await card(B, await customer(B, old), old, true);
  await runRetentionRule(A.org, "clients", NOW);
  expect((await runRetentionRule(A.org, "clients", LATER)).applied).toBe(2);
  const left = await q<{ id: string }>(`SELECT id FROM loyalty_cards WHERE id = ANY($1)`, [
    [inGoogle, plain, active, other],
  ]);
  expect(left.map((x) => x.id).sort()).toEqual([active, other].sort());
  // Sans accès Google dans les essais, la carte à vider chez lui est gardée au journal pour finir à la main.
  const log = await q<{ after: unknown }>(
    `SELECT after FROM audit_log WHERE organization_id = $1 AND action = 'loyalty.wallet_close'`,
    [A.org],
  );
  expect(log).toEqual([{ after: { closed: 0, failed: [inGoogle] } }]);
});
