import { pool } from "./pool";

/**
 * État de l'isolation sur la connexion qu'obtient la requête en cours (audit d'architecture ARC-07, v0.619) :
 * rôle PostgreSQL et organisation liée. Sert au parcours e2e qui vérifie, sur l'application construite, que
 * l'isolation par restaurant fonctionne encore après une mise à jour de Next.js (tenant.ts lit un module interne de Next).
 */
export async function isolationState(): Promise<{ role: string; org: string | null }> {
  const r = await pool.query<{ role: string; org: string }>(
    "SELECT current_user AS role, current_setting('app.org_id', true) AS org",
  );
  const row = r.rows[0]!;
  return { role: row.role, org: row.org || null };
}

/** Sonde réservée aux parcours e2e : jamais active ailleurs (production, développement). */
export function isolationProbeEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.ALTAIR_ENV === "test" && env.ALTAIR_E2E_DIAG === "1";
}
