import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runRetentionRule } from "@/lib/services/compliance/retention";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import { TEXTES_CLIENT, TEXTES_SALARIE, colonnesAVider, type SortTable } from "@/lib/privacy/textes-libres";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Tour 181 (C12-358, C12-359) : les textes libres écrits sur une personne partent avec son nom, dans toutes les tables qui la
 * désignent, et la liste de ces tables est comparée au schéma. Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, org: string, est: string;
const NOW = new Date("2030-06-15T03:00:00Z");
const LATER = new Date(NOW.getTime() + 31 * 86_400_000);
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const MOT = "zorglubine";
const q = async <T>(text: string, values: unknown[] = []) => (await pool.query(text, values)).rows as T[];

async function add(table: string, row: Record<string, unknown>): Promise<string> {
  const all: Record<string, unknown> = { organization_id: org, ...row };
  const cols = Object.keys(all);
  const [r] = await q<{ id: string }>(
    `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
    Object.values(all),
  );
  return r!.id;
}
/** Tables où le mot se lit encore, pour les lignes de cette personne. */
async function encore(sorts: Record<string, SortTable>, lien: string, id: string): Promise<string[]> {
  const found: string[] = [];
  for (const t of Object.keys(sorts)) {
    if (t === "tablet_devices") continue;
    const rows = await q<{ col: string }>(
      `SELECT DISTINCT e.key AS col FROM ${t} x, jsonb_each_text(to_jsonb(x)) e WHERE x.${lien} = $1 AND e.value ILIKE $2`,
      [id, `%${MOT}%`],
    );
    found.push(...rows.map((r) => `${t}.${r.col}`));
  }
  return found.sort();
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Textes");
  org = A.ctx.organizationId;
  const c = await createCompany(A.ctx, { legalName: "Textes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: c.id, name: "Textes" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("liste des textes libres", () => {
  it.each([
    ["employees", "employee_id", TEXTES_SALARIE],
    ["customers", "customer_id", TEXTES_CLIENT],
  ] as const)("chaque table et chaque texte rattachés à %s sont rangés", async (fiche, lien, sorts) => {
    const rows = await q<{ t: string; c: string }>(
      `SELECT c.table_name t, c.column_name c FROM information_schema.columns c
       WHERE c.table_schema = 'public' AND c.table_name <> $1 AND (c.data_type IN ('text', 'character varying', 'jsonb'))
         AND EXISTS (SELECT 1 FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
           WHERE k.contype = 'f' AND k.confrelid = $1::regclass AND k.conrelid = quote_ident(c.table_name)::regclass)
       ORDER BY 1, 2`,
      [fiche],
    );
    expect(rows.length).toBeGreaterThan(20);
    const oublis = rows.filter(({ t, c }) => {
      const s = sorts[t];
      return !s || (typeof s !== "string" && !s[c]);
    });
    expect(
      oublis.map((o) => `${o.t}.${o.c}`),
      "à ranger dans src/lib/privacy/textes-libres.ts : ce texte part-il avec le nom de la personne ?",
    ).toEqual([]);
    // L'inverse : rien dans la liste qui n'existe plus.
    const vus = new Set(rows.map((r) => `${r.t}.${r.c}`));
    const morts = Object.entries(sorts).flatMap(([t, s]) =>
      typeof s === "string"
        ? []
        : Object.keys(s)
            .map((c) => `${t}.${c}`)
            .filter((x) => !vus.has(x)),
    );
    expect(morts).toEqual([]);
    for (const t of Object.keys(sorts))
      expect(
        (await q(`SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`, [t, lien]))
          .length || t === "tablet_devices",
        t,
      ).toBeTruthy();
  });
});

describe("salarié parti depuis plus de 5 ans", () => {
  it("notes d'absence et de shift, motifs d'heures et de congés, contrat, formation et repas : plus un mot sur la personne", async () => {
    const fiche = (n: number, last: string, gone: Date | null) =>
      add("employees", {
        establishment_id: est,
        team: "Salle",
        registry_number: n,
        first_name: "Inès",
        birth_name: last,
        last_name: last,
        archived_at: gone,
      });
    const parti = await fiche(1, "Partie", ago(6 * 365));
    const reste = await fiche(2, "Présente", null);
    const user = A.userId;
    const lignes = async (e: string) => {
      const b = { employee_id: e };
      await add("planning_absences", {
        ...b,
        date: "2024-01-03",
        kind: "maladie",
        note: `Cardiologue ${MOT}`,
        created_by: user,
      });
      await add("shifts", {
        ...b,
        establishment_id: est,
        team: "Salle",
        date: "2024-01-04",
        start_time: "10:00",
        end_time: "15:00",
        note: `Retard ${MOT}`,
        created_by: user,
      });
      await add("hour_bank_adjustments", {
        ...b,
        establishment_id: est,
        year: 2024,
        kind: "correction",
        effective_date: "2024-01-05",
        minutes: 60,
        reason: `Erreur ${MOT}`,
        created_by: user,
      });
      await add("leave_adjustments", {
        ...b,
        counter: "cp_n",
        effective_date: "2024-01-05",
        amount: "1",
        reason: `Reprise ${MOT}`,
        created_by: user,
      });
      await add("employee_trainings", {
        ...b,
        title: "Hygiène",
        category: "autre",
        status: "prevue",
        notes: `Échec ${MOT}`,
        created_by: user,
      });
      await add("employee_contracts", {
        ...b,
        kind: "cdd",
        category: "employe",
        position: "Serveur",
        start_date: "2023-01-01",
        weekly_hours: "35",
        replaced_person: `Mme ${MOT}`,
        intern_tutor: `M. ${MOT}`,
        dpae_status: "non_concernee_declaree",
        dpae_note: `Déjà vue ${MOT}`,
        created_by: user,
      });
      await add("staff_meals", {
        ...b,
        establishment_id: est,
        meal_date: "2024-01-05",
        dish_label: "Plat",
        pricing: "offert",
        comment: `Allergie ${MOT}`,
        created_by: user,
      });
      await add("payroll_deductions", {
        ...b,
        establishment_id: est,
        kind: "acompte",
        amount: "100",
        month_from: "2024-01",
        note: `Motif ${MOT}`,
        created_by: user,
      });
    };
    await lignes(parti);
    await lignes(reste);
    const avant = await encore(TEXTES_SALARIE, "employee_id", reste);
    expect(avant.length).toBe(10);

    await runRetentionRule(org, "salarie_identite", NOW);
    expect((await runRetentionRule(org, "salarie_identite", LATER)).applied).toBe(1);
    expect(await encore(TEXTES_SALARIE, "employee_id", parti)).toEqual([]);
    expect(await encore(TEXTES_SALARIE, "employee_id", reste), "la fiche présente garde tout").toEqual(avant);
    // Dates, heures, montants : rien d'autre ne bouge, et le registre des repas reste fermé aux modifications.
    const [s] = await q(`SELECT date::text, start_time, end_time FROM shifts WHERE employee_id = $1`, [parti]);
    expect(s).toEqual({ date: "2024-01-04", start_time: "10:00", end_time: "15:00" });
    const [d] = await q(`SELECT amount::float AS amount, month_from FROM payroll_deductions WHERE employee_id = $1`, [
      parti,
    ]);
    expect(d).toEqual({ amount: 100, month_from: "2024-01" });
    const [m] = await q(`SELECT comment FROM staff_meals WHERE employee_id = $1`, [parti]);
    expect(m).toEqual({ comment: null });
    await expect(q(`UPDATE staff_meals SET comment = 'x' WHERE employee_id = $1`, [reste])).rejects.toThrow(
      /non modifiable/,
    );
  });
});

describe("client", () => {
  const client = (last: string, at: Date) =>
    add("customers", { first_name: "Léa", last_name: last, created_at: at, updated_at: at });
  const devis = (customer: string, number: string, at: Date, status = "refuse") =>
    add("quotes", {
      establishment_id: est,
      number,
      title: `Mariage ${MOT}`,
      customer_id: customer,
      client_name: `Léa ${MOT}`,
      status,
      notes: `Table de ${MOT}`,
      refused_reason: status === "refuse" ? `${MOT} trop cher` : null,
      issued_on: at,
      valid_until: at,
      created_at: at,
      updated_at: at,
      lines: "[]",
      total_ht: "100",
      total_vat: "10",
      total_ttc: "110",
      created_by: A.userId,
    });

  it("effacé à sa demande : devis, réservation, points et demande RGPD ne le nomment plus", async () => {
    const c = await client(MOT, ago(10));
    const d = await devis(c, "D-1", ago(5));
    await add("reservations", {
      establishment_id: est,
      customer_id: c,
      day: ago(5),
      time: "20:00",
      starts_at: ago(5),
      ends_at: ago(4),
      covers: 2,
      name: `Léa ${MOT}`,
      status: "annulee",
      cancel_reason: `${MOT} est malade`,
      created_by: A.userId,
    });
    for (const [kind, visits, label] of [
      ["ajustement", 2, `Carte papier de ${MOT}`],
      ["recompense", -10, "Café offert"],
    ])
      await add("loyalty_events", { establishment_id: est, customer_id: c, kind, visits, label, created_by: A.userId });
    await add("privacy_requests", {
      establishment_id: est,
      subject_kind: "client",
      customer_id: c,
      subject_label: `Léa ${MOT}`,
      request_type: "effacement",
      channel: "email",
      received_on: ago(1),
    });
    await anonymizeCustomer(A.ctx, c);
    expect(await encore(TEXTES_CLIENT, "customer_id", c)).toEqual([]);
    const [left] = await q(`SELECT title, total_ttc::float AS ttc FROM quotes WHERE id = $1`, [d]);
    expect(left).toEqual({ title: "Devis", ttc: 110 });
    const labels = await q(`SELECT label FROM loyalty_events WHERE customer_id = $1 ORDER BY visits`, [c]);
    expect(labels).toEqual([{ label: "Café offert" }, { label: "Motif effacé" }]);
  });

  it("inactif depuis 3 ans : gardé s'il a demandé un devis ou un repas de groupe depuis", async () => {
    const vieux = ago(5 * 365);
    const seul = await client("Oubliée", vieux);
    const avecDevis = await client("Devis", vieux);
    const avecDemande = await client("Demande", vieux);
    const vieuxDevis = await client("Ancien", vieux);
    await devis(avecDevis, "D-2", ago(20), "accepte");
    await devis(vieuxDevis, "D-3", vieux, "accepte");
    await add("leads", {
      establishment_id: est,
      title: "Repas",
      contact_name: "Léa",
      customer_id: avecDemande,
      created_at: ago(20),
      updated_at: ago(20),
      created_by: A.userId,
    });
    await runRetentionRule(org, "clients", NOW);
    await runRetentionRule(org, "clients", LATER);
    const partis = (await q<{ id: string }>(`SELECT id FROM customers WHERE anonymized_at >= $1`, [NOW])).map(
      (r) => r.id,
    );
    expect(partis.sort()).toEqual([seul, vieuxDevis].sort());
  });
});

it("la liste vide bien quelque chose dans chaque table qui n'est pas seulement gardée", () => {
  expect(colonnesAVider(TEXTES_SALARIE.planning_absences!)).toEqual([{ colonne: "note", mot: null, si: null }]);
  expect(colonnesAVider("efface")).toEqual([]);
});
