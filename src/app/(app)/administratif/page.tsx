import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Upload } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  CONTROLS,
  concerned,
  isComplete,
  pieceAction,
  postingConcerned,
  progressOf,
} from "@/lib/administratif/catalogue";
import { adminBoard, pickPieces, toHandle } from "@/lib/services/administratif/administratif-board";
import { groupPapers } from "@/lib/services/administratif/administratif-ensemble";
import { directorySummary } from "@/lib/services/administratif/administratif-annuaire";
import { listJobSheets } from "@/lib/services/administratif/administratif-postes";
import { salesGuide } from "@/lib/services/administratif/administratif-ventes";
import { monthGoal } from "@/lib/services/administratif/administratif-objectifs";
import { registerDigest } from "@/lib/services/administratif/administratif-registre";
import { listIssues } from "@/lib/services/compliance/maintenance";
import { db } from "@/lib/db/pool";
import { euros, monthTitle } from "@/lib/administratif/objectives";
import { todayParis } from "@/lib/web/scope";
import { listPostings } from "@/lib/services/compliance/compliance-postings";
import { pluriel } from "@/lib/format/pluriel";
import { Badge, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { pickEstablishment } from "../rh/rh-shell";
import { ActivityAsk } from "./activity-ask";
import { AdminShell, ControlIcon, IconTile, StateBadge, linkButton } from "./admin-shell";

export const metadata: Metadata = { title: "Administratif" };
const QUICK = ["urssaf", "travail", "hygiene"];
const TODO_MAX = 6;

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
  const unsigned = jobs.sheets.flatMap((x) => x.holders ?? []).filter((h) => h.state !== "signee").length;
  // Comme la page Documents (audit du 23/12, AD-01) : les documents déposés hors des 42 pièces comptent aussi.
  const todo = toHandle([...b.pieces, ...b.others]);
  const p = progressOf(b.pieces.map((x) => x.state));
  const controls = CONTROLS.filter((c) => concerned(c.flag, b.activity)).map((c) =>
    progressOf(pickPieces(b, c.pieces).map((x) => x.state)),
  );
  const complete = controls.filter(isComplete).length;
  const due = postings.postings.filter((x) => x.applies && postingConcerned(x.model.code, b.activity));
  const ready = due.filter((x) => !x.missing.length).length;
  const toPrint = due.filter((x) => !x.missing.length && !x.onWall).length;
  const q = `?e=${est.id}`;
  const can = {
    deposit: hasPermission(s.ctx, "documents.manage"),
    postings: hasPermission(s.ctx, "compliance.manage") || hasPermission(s.ctx, "team.manage"),
  };
  const tiles = [
    {
      href: `/administratif/controles${q}`,
      icon: "ShieldCheck",
      title: "Contrôles",
      sub: "Un dossier par contrôle, mis à jour tout seul",
      big: `${complete} sur ${controls.length} complets`,
      badge: null,
    },
    {
      href: `/administratif/documents${q}`,
      icon: "FolderOpen",
      title: "Documents",
      sub: "Bail, licence, terrasse, assurances, rapports",
      big: `${p.ready} sur ${p.total} à jour`,
      badge: todo.length ? <Badge tone="warning">{todo.length} à traiter</Badge> : null,
    },
    {
      href: `/administratif/affichage${q}`,
      icon: "ClipboardCheck",
      title: "Affichage obligatoire",
      sub: "Rempli avec votre fiche établissement",
      big: `${pluriel(ready, "affiche prête", "affiches prêtes")} sur ${due.length}`,
      badge: toPrint ? <Badge tone="info">{toPrint} à mettre au mur</Badge> : null,
    },
    {
      href: `/administratif/securite${q}`,
      icon: "Flame",
      title: "Registre de sécurité",
      sub: "Contrôles, évacuation, extincteurs, accidents",
      big: register.count ? pluriel(register.count, "ligne") : "À commencer",
      badge: null,
    },
    // Sans accès aux pannes, la tuile annonçait « Aucune panne » puis ouvrait « accès refusé » (C06-176).
    ...(hasPermission(s.ctx, "maintenance.view")
      ? [
          {
            href: `/administratif/pannes${q}`,
            icon: "Wrench",
            title: "Pannes et entretien",
            sub: "Signaler, suivre les devis, prévoir l'entretien",
            big: issues.length ? pluriel(issues.length, "panne en cours", "pannes en cours") : "Aucune panne",
            badge: null,
          },
        ]
      : []),
    {
      href: `/administratif/annuaire${q}`,
      icon: "BookUser",
      title: "Annuaire",
      sub: "Prestataires, dépannage, fournisseurs",
      big: directory.contacts ? pluriel(directory.contacts, "prestataire") : "À remplir",
      badge: directory.urgent ? <Badge>{directory.urgent} en urgence</Badge> : null,
    },
    {
      href: `/administratif/postes${q}`,
      icon: "IdCard",
      title: "Fiches de poste",
      sub: "À lire, signer et télécharger en PDF",
      big: jobs.sheets.length ? pluriel(jobs.sheets.length, "poste") : "À créer",
      badge: unsigned ? <Badge tone="warning">{unsigned} à faire signer</Badge> : null,
    },
    {
      href: `/administratif/ventes${q}`,
      icon: "ListChecks",
      title: "Étapes de vente",
      sub: "La consigne de la salle, l'affiche et le QCM",
      big: pluriel(sales.steps.length, "étape"),
      badge: sales.enabled ? <Badge tone="success">QCM activé</Badge> : null,
    },
    ...(sees
      ? [
          {
            href: `/administratif/objectif${q}`,
            icon: "Target",
            title: "Objectif et analyses",
            sub: "Le mois découpé tout seul, la semaine et le bilan",
            big: goal ? euros(goal.ttc) : "À fixer",
            badge: <Badge>{monthTitle(month)}</Badge>,
          },
        ]
      : []),
  ];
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
      <section
        className="mb-5 rounded-[var(--radius-card)] bg-navy p-5 text-white sm:p-6"
        aria-labelledby="controleur"
        data-admin-hero
      >
        <h2 id="controleur" className="text-xl font-semibold sm:text-2xl">
          Un contrôleur est là ?
        </h2>
        <p className="mt-1 text-sm text-white/85">
          Choisissez le contrôle : les bons papiers sortent tout seuls, à montrer en QR code, à envoyer par e-mail ou à
          télécharger.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-2 min-[340px]:grid-cols-2 sm:flex sm:flex-wrap">
          {CONTROLS.filter((c) => QUICK.includes(c.code)).map((c) => (
            <Link
              key={c.code}
              href={`/administratif/controles/${c.code}${q}`}
              className="inline-flex h-12 items-center gap-2 rounded-btn bg-white px-4 text-sm font-semibold text-navy hover:bg-white/90"
            >
              <ControlIcon name={c.icon} className="h-4 w-4" />
              {c.short}
            </Link>
          ))}
          <Link
            href={`/administratif/controles${q}`}
            className="inline-flex h-12 items-center gap-2 rounded-btn bg-white px-4 text-sm font-semibold text-navy hover:bg-white/90"
          >
            <ArrowRight className="h-4 w-4" aria-hidden />
            Tous les contrôles
          </Link>
        </div>
      </section>

      <Card className="mb-5" data-admin-todo>
        <CardTitle>À faire ({todo.length})</CardTitle>
        {todo.length > 0 && (
          <ActivityAsk activity={b.activity} est={est.id} editable={hasPermission(s.ctx, "compliance.manage")} />
        )}
        {!todo.length ? (
          <p className="text-sm text-muted">Tout est à jour.</p>
        ) : (
          <>
            <ul className="divide-y divide-border border-t border-border">
              {todo.slice(0, TODO_MAX).map((x) => (
                <li key={x.code} className="flex items-center gap-3 py-2.5" data-piece={x.code}>
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    <StateBadge state={x.state} label={x.badge} />
                    <p className="min-w-0 text-sm max-sm:basis-full">
                      <span className="font-semibold">{x.label}</span>
                      <span className="text-muted"> · {x.detail}</span>
                    </p>
                  </div>
                  <Link
                    href={x.href}
                    aria-label={`${pieceAction(x, can)} : ${x.label}`}
                    className={linkButton("secondary", "shrink-0")}
                  >
                    {pieceAction(x, can)}
                  </Link>
                </li>
              ))}
            </ul>
            {todo.length > TODO_MAX && (
              <Link
                href={`/administratif/documents${q}&voir=traiter`}
                className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline"
              >
                Voir les {todo.length} à traiter
              </Link>
            )}
          </>
        )}
      </Card>

      {group && (
        <Card className="mb-5" data-admin-group>
          <CardTitle>Tous vos restaurants ({group.length})</CardTitle>
          <p className="mb-2 text-sm text-muted">Papiers déposés de chaque restaurant, le plus urgent en premier.</p>
          <ul className="divide-y divide-border border-t border-border">
            {group.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/administratif/documents?e=${r.id}&voir=traiter`}
                  className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 py-2.5 hover:bg-surface-2"
                >
                  <span className="min-w-0 flex-1 basis-48 text-sm">
                    <span className="block font-semibold">{r.name}</span>
                    <span className="block text-xs text-muted">
                      {r.first ? `${r.first.label} : ${r.first.detail.toLocaleLowerCase("fr")}` : "Tout est à jour"}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {r.expired > 0 && <StateBadge state="manquant" label={pluriel(r.expired, "expiré")} />}
                    {r.soon > 0 && <StateBadge state="verifier" label={`${r.soon} à vérifier`} />}
                    {r.missing > 0 && <Badge>{r.missing} à déposer</Badge>}
                    {!r.first && <StateBadge state="pret" />}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
        {tiles.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className="rounded-[var(--radius-card)] border border-border bg-surface p-4 max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)] max-sm:gap-x-3 max-sm:p-3 sm:last:odd:col-span-2 hover:border-border-strong sm:p-5 lg:last:odd:col-span-1"
          >
            <span className="flex items-start justify-between gap-3 max-sm:contents">
              <IconTile name={t.icon} />
              <span className="max-sm:order-last max-sm:col-start-2 max-sm:mt-1 max-sm:empty:hidden max-sm:[&>*]:whitespace-normal">
                {t.badge}
              </span>
            </span>
            <span className="block min-w-0">
              <span className="block text-lead font-semibold sm:mt-3">{t.title}</span>
              <span className="mt-0.5 block text-sm text-muted">{t.sub}</span>
              <span className="num mt-1 block text-lg font-semibold sm:mt-2 sm:text-xl">{t.big}</span>
            </span>
          </Link>
        ))}
      </div>
    </AdminShell>
  );
}
