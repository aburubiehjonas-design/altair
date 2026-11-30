import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { personnelRegister } from "@/lib/services/team";
import { resolveEstablishmentScope } from "@/lib/services/scope";
import { listEstablishments } from "@/lib/services/structure";
import { categoryLabel, contractKindLabel } from "@/lib/team/hr";
import { todayParis } from "@/lib/web/scope";

const cell = (v: string | null | undefined) => {
  const s = v ?? "";
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "");
const GENDER: Record<string, string> = { F: "F", M: "M", X: "X" };

/** Registre unique du personnel (C. trav. L1221-13 et D1221-23 à D1221-26), une ligne par embauche. */
export async function GET(req: Request) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx.role, "team.view")) return new Response("Accès refusé", { status: 403 });
  const wanted = new URL(req.url).searchParams.get("e");
  const ests = await listEstablishments(s.ctx);
  let ids: string[];
  try { ids = await resolveEstablishmentScope(s.ctx, wanted && ests.some((e) => e.e.id === wanted) ? wanted : "all"); } catch { return new Response("Accès refusé", { status: 403 }); }
  const rows = await personnelRegister(s.ctx, ids);
  // Titre de travail (ADR-095) : colonnes présentes pour tous, renseignées seulement pour team.sensitive (le service rend null sinon).
  const permitHidden = !hasPermission(s.ctx.role, "team.sensitive");
  // Fin réelle de l'embauche = fin de la dernière version (avenants compris).
  const head = ["N° d'ordre", "Matricule", "Établissement", "Nom de naissance", "Nom d'usage", "Prénom", "Sexe", "Date de naissance", "Nationalité",
    "Emploi", "Qualification", "Type de contrat", "Date d'entrée", "Date de sortie", "Titre de travail (type et n°)", "Fin de validité du titre"];
  const lines = rows.map((r, i) => [
    String(i + 1), String(r.e.registryNumber), cell(r.establishmentName), cell(r.e.birthName), cell(r.e.lastName !== r.e.birthName ? r.e.lastName : ""), cell(r.e.firstName),
    r.e.gender ? GENDER[r.e.gender] ?? "" : "", day(r.e.birthDate), cell(r.e.nationality), cell(r.c.position),
    cell([r.c.level ? `Niveau ${r.c.level}${r.c.step ? ` échelon ${r.c.step}` : ""}` : "", categoryLabel(r.c.category)].filter(Boolean).join(" · ")),
    cell(contractKindLabel(r.c.kind)), day(r.c.startDate), day(r.lastEndDate), permitHidden ? "Non communiqué (droit restreint)" : cell([r.e.workPermitType, r.e.workPermitNumber].filter(Boolean).join(" ")), permitHidden ? "" : day(r.e.workPermitExpiry),
  ].join(";"));
  const body = "﻿" + [head.join(";"), ...lines].join("\r\n");
  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="altair-registre-du-personnel-${todayParis()}.csv"`, "Cache-Control": "no-store" } });
}
