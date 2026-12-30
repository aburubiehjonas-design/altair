import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError, canReadPayroll, hasPermission } from "@/lib/auth/permissions";
import { closingSnapshot, monthVariables } from "@/lib/services/finance/month-close";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { hoursAndUpcoming, visibleFields, type VariableKey, type VariableRow } from "@/lib/team/month-close";
import { requireEstablishment } from "@/lib/services/core/scope";
import { fileSlug } from "@/lib/web/csv";
import { requestIp } from "@/lib/web/request-ip";
import { fileFailure } from "@/lib/http/file-failure";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Colonnes d'un seul montant : de vrais nombres dans le fichier. Primes et transport disent aussi de quoi il s'agit. */
const AMOUNTS = new Set<VariableKey>(["acompte", "saisie"]);
const plainAmount = (v: string) => v.replace(/[\s€]/g, "");

/**
 * Variables de paie du mois en Excel (?e=établissement&mois=AAAA-MM), une ligne par salarié : données du jour, ou
 * version envoyée avec `version=N` (telle que la comptable l'a reçue). Montants seulement avec les données sensibles.
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!canReadPayroll(s.ctx)) return new Response("Accès refusé", { status: 403 });
  const q = new URL(req.url).searchParams;
  const est = q.get("e") ?? "",
    month = q.get("mois") ?? "",
    version = q.get("version");
  if (
    !/^[0-9a-f-]{36}$/i.test(est) ||
    !/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month) ||
    (version !== null && !/^\d{1,4}$/.test(version))
  )
    return new Response("Paramètres invalides", { status: 400 });
  let rows: VariableRow[];
  try {
    rows = version
      ? ((await closingSnapshot(s.ctx, est, month, Number(version))).snapshot as VariableRow[])
      : await monthVariables(s.ctx, est, month);
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    return fileFailure(e, "rh/fin-de-mois/variables", "Introuvable");
  }
  const fields = visibleFields(hasPermission(s.ctx, "team.sensitive"));
  // Mois pas encore fini : « 148,45 (dont 23,50 à venir) » empêchait d'additionner les heures (tour 176).
  const upcoming = rows.some((r) => hoursAndUpcoming(r.values.heures ?? "")[1]);
  const cellsOf = (f: (typeof fields)[number], v: string) => {
    if (f.key === "heures" && upcoming) return hoursAndUpcoming(v);
    // « 1 250,00 € » restait un texte : la colonne ne s'additionnait pas dans Excel (tour 175).
    return [AMOUNTS.has(f.key) ? plainAmount(v) : v];
  };
  const heads = fields.flatMap((f) =>
    f.key === "heures" && upcoming ? [f.label, "Dont heures à venir (planning)"] : [f.label],
  );
  const { name } = await requireEstablishment(s.ctx, est);
  const bytes = await xlsxDoc(
    `Variables ${month}`,
    ["Salarié", "Équipe", ...heads],
    rows.map((r) => [r.name, r.team, ...fields.flatMap((f) => cellsOf(f, r.values[f.key] ?? ""))]),
    {
      moneyColumns: fields.filter((f) => AMOUNTS.has(f.key)).map((f) => f.label),
      footer: `Variables de paie ${month.split("-").reverse().join("/")} · ${name}`,
    },
  );
  const fileName = `altair-variables-paie-${month}${version ? `-v${version}` : ""}.xlsx`;
  // C07-287 : deux restaurants, deux fichiers du même nom chez la comptable. Le nom enregistré, lui, sert au suivi d'envoi.
  const shownName = fileName.replace("paie-", `paie-${fileSlug(name)}-`);
  await logGeneratedDownload(s.ctx, {
    // Le rôle Comptable lit la paie (clock.view + données sensibles) sans gérer la pointeuse : son téléchargement est
    // journalisé sous clock.view (avant le 20/12/2026, il échouait sur clock.manage).
    permission: hasPermission(s.ctx, "clock.manage") ? "clock.manage" : "clock.view",
    source: "data_export",
    // Le nom du fichier est le même pour tous les restaurants : le suivi d'envoi lit l'établissement ici (C19-115).
    entityId: est,
    fileName,
    disposition: "attachment",
    bytes,
    ip: requestIp(req),
  });
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": XLSX,
      "Content-Disposition": `attachment; filename="${shownName}"`,
      "Cache-Control": "no-store",
    },
  });
}
