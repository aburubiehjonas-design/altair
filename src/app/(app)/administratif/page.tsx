import type { Metadata } from "next";
import Link from "next/link";
import { Upload } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { adminBoard, toHandle } from "@/lib/services/administratif/administratif-board";
import { groupPapers } from "@/lib/services/administratif/administratif-ensemble";
import { directorySummary } from "@/lib/services/administratif/administratif-annuaire";
import { listJobSheets } from "@/lib/services/administratif/administratif-postes";
import { salesGuide } from "@/lib/services/administratif/administratif-ventes";
import { monthGoal } from "@/lib/services/administratif/administratif-objectifs";
import { registerDigest } from "@/lib/services/administratif/administratif-registre";
import { listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { db } from "@/lib/db/pool";
import { todayParis } from "@/lib/web/scope";
import { listPostings } from "@/lib/services/compliance/compliance-postings";
import { EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { pickEstablishment } from "../rh/rh-shell";
import { AdminShell, linkButton } from "./admin-shell";
import { AFaire, Controleur, TousLesRestaurants, Tuiles } from "./parties";

export const metadata: Metadata = { title: "Administratif" };
/** Administratif (v0.797) : « Un contrôleur est là ? », ce qui reste à faire, et l'accès aux pages du module. */
export default async function AdministratifPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const sees = hasPermission(s.ctx, "sales.view");
  const today = todayParis();
  const month = today.slice(0, 7);
  const several = scope.establishments.length > 1 && hasPermission(s.ctx, "documents.view");
  const [b, postings, directory, jobs, sales, goal, group, register, issues] = await Promise.all([
    adminBoard(s.ctx, est.id),
    listPostings(s.ctx, est.id),
    directorySummary(s.ctx, est.id),
    listJobSheets(s.ctx, est.id),
    salesGuide(s.ctx, est.id),
    sees ? monthGoal(s.ctx, est.id, month, today) : null,
    several ? groupPapers(s.ctx) : null,
    registerDigest(s.ctx.organizationId, est.id, db),
    hasPermission(s.ctx, "maintenance.view") ? listIssues(s.ctx, est.id, { openOnly: true }) : [],
  ]);
  // Comme la page Documents (audit du 23/12, AD-01) : les documents déposés hors des 42 pièces comptent aussi.
  const todo = toHandle([...b.pieces, ...b.others]);
  const q = `?e=${est.id}`;
  const can = {
    deposit: hasPermission(s.ctx, "documents.manage"),
    postings: hasPermission(s.ctx, "compliance.manage") || hasPermission(s.ctx, "team.manage"),
  };
  return (
    <AdminShell
      path="/administratif"
      title="Administratif"
      description="Tous les papiers du restaurant, prêts pour chaque contrôle."
      est={est}
      ests={scope.establishments}
      actions={
        hasPermission(s.ctx, "documents.manage") && (
          <Link href={`/administratif/documents${q}#deposer`} className={linkButton()}>
            <Upload className="h-4 w-4" aria-hidden />
            Déposer un document
          </Link>
        )
      }
    >
      <Controleur q={q} />

      <AFaire
        todo={todo}
        activity={b.activity}
        est={est.id}
        can={can}
        editable={hasPermission(s.ctx, "compliance.manage")}
      />

      {group && <TousLesRestaurants group={group} />}

      <Tuiles
        q={q}
        month={month}
        todo={todo.length}
        lu={{ b, postings, directory, jobs, sales, goal, register, issues }}
        repairs={hasPermission(s.ctx, "maintenance.view")}
        sees={sees}
      />
    </AdminShell>
  );
}
