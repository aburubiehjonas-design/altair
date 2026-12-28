import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { canReadPayroll, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { recordSensitiveView } from "@/lib/services/compliance/sensitive-views";
import { listEstablishments } from "@/lib/services/account/structure";
import { employeeDeletionBlockers } from "@/lib/services/team/team-depart";
import { getEmployee, teamNames } from "@/lib/services/team/team-lecture";
import { employeeAccess } from "@/lib/services/team/employee-acces";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { headers } from "next/headers";
import { publicOrigin } from "@/lib/http/public-origin";
import { OFFERED_PARTS, PART_HOME, givableParts } from "@/lib/team/access-parts";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { contractChains, wholeContract } from "@/lib/team/hr";
import { employeeHierarchy, managerCandidates } from "@/lib/services/team/employee-file";
import { belowMinimum } from "@/lib/team/minimum-wage";
import { cddSequenceWarnings, contractWarnings } from "@/lib/team/contract-checks";
import { internshipWarnings, type Internship } from "@/lib/team/internships";
import { internshipHostWarnings } from "@/lib/services/team/internships";
import { withAgreedEnds } from "@/lib/services/team/contract-terms";
import { transferTargets } from "@/lib/services/team/employee-transfer";
import { nightWorkersForVisits } from "@/lib/services/team/holiday-rights";
import { logged } from "@/lib/fallback";
import { TABS, TabKey } from "./fiche-format";
import { estRefus } from "@/lib/errors";

/** Durée, gratification et nombre de stagiaires (C02-256) ; la fiche s'ouvre même si les autres stages ne se lisent pas. */
async function stageAlerts(
  ctx: AccessContext,
  e: { id: string; establishmentId: string },
  c: Internship & { position: string; internTutor: string | null },
  today: string,
) {
  const mine = { ...c, employeeId: e.id, establishmentId: e.establishmentId, tutor: c.internTutor };
  return [
    ...internshipWarnings(c, today, canReadPayroll(ctx)),
    ...(await internshipHostWarnings(ctx, mine, today).catch(logged("equipe/[id]", []))),
  ];
}

/** Données de la fiche salarié, lues une fois pour la page et ses sections (ARC-03, v0.621). Code déplacé de page.tsx. */
export async function loadEmployeeView(
  s: Awaited<ReturnType<typeof requirePage>>,
  params: Promise<{ id: string }>,
  searchParams: Promise<Record<string, string | string[] | undefined>>,
) {
  // Modules fermés pour l'organisation (packs), ou que ce compte ne peut pas donner : non proposés dans « Accès salarié ».
  const givable = givableParts(s.ctx);
  const outOfReach = OFFERED_PARTS.filter((p) => !givable.includes(p)).map((p) => PART_HOME[p]);
  const hiddenParts = [...Object.values(PART_HOME).filter((p) => pathHidden(p, viewOf(s.org))), ...outOfReach];
  const { id } = await params;
  // Un paramètre répété (« ?avenant=a&avenant=b ») arrive en liste : le premier compte.
  const sp: Record<string, string | undefined> = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const tab: TabKey = TABS.some((t) => t.key === sp.onglet) ? (sp.onglet as TabKey) : "informations";
  let data;
  try {
    data = await getEmployee(s.ctx, id, { reveal: sp.voir === "1" });
  } catch (e) {
    // Panne : l'écran d'erreur propose de réessayer ; « page introuvable » faisait croire la fiche supprimée (C12-089).
    if (!estRefus(e)) throw e;
    notFound();
  }
  // Fiche ouverte par un membre qui voit les données RH sensibles (NIR, IBAN, santé, salaires) : consultation tracée
  // (TRA-005), chemin construit côté serveur, jamais bloquante.
  if (data && hasPermission(s.ctx, "team.sensitive"))
    await recordSensitiveView(s.ctx, "team.sensitive", `/equipe/${data.employee?.id ?? id}`).catch((e) =>
      console.error("[audit] consultation sensible", e),
    );
  if (!data) notFound();
  const { employee: e, contracts, current } = data;
  const blockers = hasPermission(s.ctx, "team.manage") ? await employeeDeletionBlockers(s.ctx, e.id) : [];
  const smic =
    current && !e.archivedAt
      ? belowMinimum(
          current,
          e.birthDate,
          new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }),
          wholeContract(contracts, current).startDate,
        )
      : null;
  // RHP-08 (v0.597) : erreurs classiques du contrat en cours, signalées sans bloquer.
  const canManage = hasPermission(s.ctx, "team.manage");
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const contractAlerts = e.archivedAt
    ? []
    : [
        ...(current ? contractWarnings(wholeContract(contracts, current)) : []),
        // Motifs de départ réservés à qui tient les dossiers : sans eux, un départ voulu passerait pour une fin de CDD (C02-223).
        ...(canManage && tab === "contrats"
          ? cddSequenceWarnings(await withAgreedEnds(s.ctx.organizationId, contracts), today)
          : []),
        ...(current?.kind === "stage" && canManage && tab === "contrats"
          ? await stageAlerts(s.ctx, e, wholeContract(contracts, current), today)
          : []),
      ];
  const [ests, teams] =
    canManage && tab === "informations" && sp.modifier === "1"
      ? await Promise.all([listEstablishments(s.ctx), teamNames(s.ctx)])
      : [[], []];
  const chains = contractChains(contracts);
  const canSensitiveFiles = hasPermission(s.ctx, "team.sensitive");
  const canPrivacyExport = hasPermission(s.ctx, "privacy.manage") && canSensitiveFiles;
  const access = await employeeAccess(s.ctx, e.id);
  // Adresse du site pour les liens des applications à installer (v0.256).
  const origin = publicOrigin(await headers());
  const role = access.linked && access.active && access.role ? (access.role as keyof typeof ROLE_LABEL) : null;
  const hierarchy = await employeeHierarchy(s.ctx, e.id);
  // Établissements du même groupe d'établissements (Admin ALTAIR, v0.343) où le transférer.
  const targets =
    canManage && !e.archivedAt && tab === "acces"
      ? await transferTargets(s.ctx, e.id).catch(logged("equipe/[id]", []))
      : [];
  const candidates = tab === "acces" && canManage ? await managerCandidates(s.ctx, e.id) : [];
  // Travailleur de nuit : visite médicale tous les 3 ans (C02-265). Précision seulement, la fiche s'ouvre sans elle.
  const nightWorker =
    tab === "informations" && sp.modifier !== "1" && canSensitiveFiles && !e.archivedAt
      ? (await nightWorkersForVisits(s.ctx, [e], today).catch(logged("equipe/[id]", new Set<string>()))).has(e.id)
      : false;
  return {
    s,
    hiddenParts,
    sp,
    tab,
    data,
    blockers,
    smic,
    contractAlerts,
    canManage,
    chains,
    today,
    canSensitiveFiles,
    canPrivacyExport,
    access,
    origin,
    role,
    hierarchy,
    targets,
    candidates,
    id,
    e,
    contracts,
    current,
    nightWorker,
    ests,
    teams,
  };
}

export type EmployeeView = Awaited<ReturnType<typeof loadEmployeeView>>;
