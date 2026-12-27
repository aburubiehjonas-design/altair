import type { Metadata } from "next";
import Link from "next/link";
import { Info, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { CONTROLS, CONTROL_DISCLAIMER, concerned, isComplete, progressOf } from "@/lib/administratif/catalogue";
import { adminBoard, pickPieces } from "@/lib/services/administratif/administratif-board";
import { canGive } from "@/lib/administratif/droits";
import { listAdminShares } from "@/lib/services/administratif/administratif-share";
import { pluriel } from "@/lib/format/pluriel";
import { Badge, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { PhoneMore } from "@/components/ui/phone-more";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { AdminShell, IconTile, ProgressBadge, ProgressBar, linkButton } from "../admin-shell";
import { ActivityForm } from "./activity-form";

export const metadata: Metadata = { title: "Administratif · Contrôles" };
const DT = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const dt = (d: Date) => DT.format(d);
const STATE = { actif: "Actif", expire: "Expiré", revoque: "Coupé", sans_auteur: "Ne s'ouvre plus" } as const;

/** Administratif › Contrôles (v0.797) : un dossier par contrôle, selon l'activité du restaurant, et l'historique des accès. */
export default async function ControlesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const params = await searchParams;
  const scope = await loadScope(s.ctx, params, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const give = canGive(s.ctx);
  const [b, shares] = await Promise.all([
    adminBoard(s.ctx, est.id),
    give ? listAdminShares(s.ctx, est.id) : Promise.resolve([]),
  ]);
  const cards = CONTROLS.filter((c) => concerned(c.flag, b.activity)).map((c) => ({
    c,
    p: progressOf(pickPieces(b, c.pieces).map((x) => x.state)),
  }));
  const hidden = CONTROLS.filter((c) => !concerned(c.flag, b.activity));
  const complete = cards.filter((x) => isComplete(x.p)).length;
  const q = `?e=${est.id}`;
  return (
    <AdminShell
      path="/administratif/controles"
      title="Contrôles"
      description={`${pluriel(complete, "dossier complet", "dossiers complets")} sur ${cards.length}, mis à jour tout seuls. Choisissez un contrôle pour sortir ses papiers.`}
      est={est}
      ests={scope.establishments}
      actions={
        give && (
          <a href="#historique" className={linkButton()}>
            Historique des contrôles
          </a>
        )
      }
    >
      <ActivityForm
        key={est.id}
        establishmentId={est.id}
        kind={b.establishment.kind}
        activity={b.activity}
        editable={hasPermission(s.ctx, "compliance.manage")}
        kindEditable={hasPermission(s.ctx, "structure.manage")}
        open={params.activite === "1"}
      />
      {hidden.length > 0 && (
        <p className="mb-4 text-sm text-muted" data-hidden-controls>
          Masqués d&apos;après votre activité : {hidden.map((c) => c.short).join(", ")}.
        </p>
      )}
      <div className="grid gap-2.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
        {cards.map(({ c, p }) => (
          <Link
            key={c.code}
            href={`/administratif/controles/${c.code}${q}`}
            className="rounded-[var(--radius-card)] border border-border bg-surface p-3 hover:border-border-strong sm:p-5"
            data-control={c.code}
          >
            {/* Au téléphone : une ligne par contrôle ; à l'ordinateur : une carte. */}
            <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 sm:flex-nowrap sm:items-start">
              <span className="flex min-w-0 flex-1 basis-40 items-center gap-3">
                <IconTile name={c.icon} />
                <span className="min-w-0 flex-1 sm:hidden">
                  <span className="block font-semibold">{c.label}</span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span className="num text-sm text-muted">
                      Prêt : {p.ready} sur {p.total}
                    </span>
                    <ProgressBadge p={p} />
                  </span>
                </span>
              </span>
              <span className="ml-auto shrink-0 max-sm:hidden">
                <ProgressBadge p={p} />
              </span>
            </span>
            <span className="max-sm:hidden">
              <span className="mt-3 block text-lead font-semibold">{c.label}</span>
              <span className="mb-3 mt-0.5 block text-sm text-muted">{c.sub}</span>
              <ProgressBar p={p} label={`${c.label} : pièces prêtes`} />
            </span>
          </Link>
        ))}
        {give && (
          <section className="col-span-full flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-dashed border-border-strong p-4 sm:p-5">
            <div className="min-w-0 max-sm:basis-full sm:flex-1">
              <h2 className="text-lead font-semibold">Un autre contrôle, une banque, un assureur ?</h2>
              <p className="mt-1 text-sm text-muted">
                Cochez les papiers demandés parmi vos documents. ALTAIR prépare le même QR code et le même lien.
              </p>
            </div>
            <Link href={`/administratif/controles/libre${q}`} className={linkButton()}>
              <Plus className="h-4 w-4" aria-hidden />
              Choisir les pièces
            </Link>
          </section>
        )}
      </div>
      <p className="mt-4 flex items-start gap-2 text-sm text-muted">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        {CONTROL_DISCLAIMER}
      </p>
      {give && (
        <Card id="historique" className="mt-5 scroll-mt-24" data-share-history>
          <CardTitle hint="Chaque accès donné à un contrôleur, avec ses ouvertures.">
            Historique des contrôles
          </CardTitle>
          {!shares.length ? (
            <p className="text-sm text-muted">Aucun accès donné pour l&apos;instant.</p>
          ) : (
            <PhoneMore count={shares.length} step={3}>
              <ul className="divide-y divide-border text-sm">
                {shares.map((x) => (
                  <li
                    key={x.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    data-share={x.state}
                  >
                    <span className="min-w-0">
                      <span className="block font-medium">{x.title}</span>
                      <span className="block text-xs text-muted">
                        Donné le {dt(x.createdAt)} par {x.createdByName}
                        {x.label ? ` à ${x.label}` : ""} · {pluriel(x.accessCount, "ouverture")}
                        {x.lastAccessAt ? `, dernière le ${dt(x.lastAccessAt)}` : ""}
                      </span>
                      {x.state === "sans_auteur" && (
                        <span className="block text-xs font-semibold text-danger">
                          {x.createdByName} n&apos;a plus les droits sur ce dossier&nbsp;: donnez un nouvel accès.
                        </span>
                      )}
                    </span>
                    <Badge tone={x.state === "actif" ? "success" : x.state === "sans_auteur" ? "danger" : "neutral"}>
                      {STATE[x.state]}
                    </Badge>
                  </li>
                ))}
              </ul>
            </PhoneMore>
          )}
        </Card>
      )}
    </AdminShell>
  );
}
