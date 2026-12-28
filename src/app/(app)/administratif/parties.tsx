/** Parties de la page d'accueil Administratif (découpée au tour 129 de l'audit 360°, chantier 12). */
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CONTROLS, concerned, isComplete, postingConcerned, progressOf } from "@/lib/administratif/catalogue";
import { pickPieces, type AdminBoard, type PieceView } from "@/lib/services/administratif/administratif-board";
import { type groupPapers } from "@/lib/services/administratif/administratif-ensemble";
import { type directorySummary } from "@/lib/services/administratif/administratif-annuaire";
import { type listJobSheets } from "@/lib/services/administratif/administratif-postes";
import { type salesGuide } from "@/lib/services/administratif/administratif-ventes";
import { type monthGoal } from "@/lib/services/administratif/administratif-objectifs";
import { type registerDigest } from "@/lib/services/administratif/administratif-registre";
import { type listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { pieceAction } from "@/lib/administratif/piece-action";
import { euros, monthTitle } from "@/lib/administratif/objectives";
import { type listPostings } from "@/lib/services/compliance/compliance-postings";
import { pluriel } from "@/lib/format/pluriel";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { ActivityAsk } from "./activity-ask";
import { ControlIcon, IconTile, StateBadge, linkButton } from "./admin-shell";

const QUICK = ["urssaf", "travail", "hygiene"];
const TODO_MAX = 6;

/** « Un contrôleur est là ? » : les contrôles les plus fréquents en un geste. */
export function Controleur({ q }: { q: string }) {
  return (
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
  );
}

/** Pièces manquantes ou à vérifier, les plus urgentes d'abord. */
export function AFaire({
  todo,
  activity,
  est,
  can,
  editable,
}: {
  todo: PieceView[];
  activity: AdminBoard["activity"];
  est: string;
  can: { deposit: boolean; postings: boolean };
  editable: boolean;
}) {
  const q = `?e=${est}`;
  return (
    <Card className="mb-5" data-admin-todo>
      <CardTitle>À faire ({todo.length})</CardTitle>
      {todo.length > 0 && <ActivityAsk activity={activity} est={est} editable={editable} />}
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
                {pieceAction(x, can) && (
                  <Link
                    href={x.href}
                    aria-label={`${pieceAction(x, can)} : ${x.label}`}
                    className={linkButton("secondary", "shrink-0")}
                  >
                    {pieceAction(x, can)}
                  </Link>
                )}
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
  );
}

/** Papiers de chaque restaurant, quand il y en a plusieurs. */
export function TousLesRestaurants({ group }: { group: Awaited<ReturnType<typeof groupPapers>> }) {
  return (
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
  );
}

interface Lu {
  b: AdminBoard;
  postings: Awaited<ReturnType<typeof listPostings>>;
  directory: Awaited<ReturnType<typeof directorySummary>>;
  jobs: Awaited<ReturnType<typeof listJobSheets>>;
  sales: Awaited<ReturnType<typeof salesGuide>>;
  goal: Awaited<ReturnType<typeof monthGoal>> | null;
  register: Awaited<ReturnType<typeof registerDigest>>;
  issues: Awaited<ReturnType<typeof listIssues>>;
}

/** Chaque page du module, avec son chiffre du moment. */
export function Tuiles({
  q,
  month,
  todo,
  lu: { b, postings, directory, jobs, sales, goal, register, issues },
  repairs,
  sees,
}: {
  q: string;
  month: string;
  todo: number;
  lu: Lu;
  repairs: boolean;
  sees: boolean;
}) {
  const unsigned = jobs.sheets.flatMap((x) => x.holders ?? []).filter((h) => h.state !== "signee").length;
  const p = progressOf(b.pieces.map((x) => x.state));
  const controls = CONTROLS.filter((c) => concerned(c.flag, b.activity)).map((c) =>
    progressOf(pickPieces(b, c.pieces).map((x) => x.state)),
  );
  const complete = controls.filter(isComplete).length;
  const due = postings.postings.filter((x) => x.applies && postingConcerned(x.model.code, b.activity));
  const ready = due.filter((x) => !x.missing.length).length;
  const toPrint = due.filter((x) => !x.missing.length && !x.onWall).length;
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
      badge: todo ? <Badge tone="warning">{todo} à traiter</Badge> : null,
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
    ...(repairs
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
  );
}
