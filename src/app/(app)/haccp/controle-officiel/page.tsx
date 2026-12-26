import { deLieu } from "@/lib/format/lieu";
import type { Metadata } from "next";
import Link from "next/link";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { hygieneInspectionsFor } from "@/lib/services/steering/public-data";
import { ALIMCONFIANCE_CREDIT, ALIMCONFIANCE_PAGE, HYGIENE_LEVELS } from "@/lib/public-data/alimconfiance";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { loadScope } from "../../scope-data";
import { fmtDateTime } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Contrôles officiels" };

const fmtDay = (d: string) => d.split("-").reverse().join("/");

/**
 * Contrôles sanitaires officiels (v0.764) : résultats publiés par Alim'confiance (DGAL) pour le SIRET de l'établissement,
 * lus chaque semaine par ALTAIR. Rien à saisir ; sans SIRET sur la fiche de l'établissement, la page le dit.
 */
export default async function OfficialInspectionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const cur = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!cur)
    return (
      <>
        <PageHeader eyebrow="ALTAIR HACCP" title="Contrôles officiels" />
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const h = await hygieneInspectionsFor(s.ctx, cur.id);
  const last = h.inspections[0];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Contrôles officiels"
        description="Résultat des inspections d'hygiène publié par l'État (Alim'confiance), lu automatiquement chaque semaine."
        actions={
          <EstablishmentPicker
            action="/haccp/controle-officiel"
            establishments={scope.establishments}
            selected={cur.id}
          />
        }
      />
      <div className="space-y-5">
        {!h.siret ? (
          <Card>
            <CardTitle>SIRET de l&apos;établissement&nbsp;: Donnée manquante</CardTitle>
            <p className="text-sm text-muted">
              Alim&apos;confiance publie les résultats par SIRET. Une fois le SIRET {deLieu(cur.name)} sur sa fiche,
              ALTAIR lit les contrôles tout seul.
            </p>
            {hasPermission(s.ctx, "structure.manage") ? (
              <Link
                href={`/administration/etablissements/${cur.id}`}
                data-par-le-site
                className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-accent underline"
              >
                Ouvrir la fiche de l&apos;établissement
              </Link>
            ) : (
              <p className="mt-2 text-sm">Demandez à la direction de l&apos;ajouter.</p>
            )}
          </Card>
        ) : !h.checkedAt ? (
          <Card data-alimconfiance="attente">
            {/* Jamais le message technique (« fetch failed ») à l'écran : même règle que « Rappels de produits ». */}
            <CardTitle>Première lecture en attente</CardTitle>
            <p className="text-sm text-muted">
              {h.lastError
                ? "Alim'confiance n'a pas répondu. Nouvel essai automatique dans quelques heures."
                : "ALTAIR lit les résultats publiés pour ce SIRET à la prochaine passe automatique (au plus quelques heures)."}
            </p>
          </Card>
        ) : !last ? (
          <Card data-alimconfiance="aucun">
            <CardTitle>Aucun contrôle publié sur les 12 derniers mois</CardTitle>
            <p className="text-sm text-muted">
              Alim&apos;confiance ne garde que les contrôles des 12 derniers mois. Aucun résultat n&apos;y figure pour
              le SIRET {h.siret}. Vérifié le {fmtDateTime(h.checkedAt)}.
            </p>
          </Card>
        ) : (
          <Card data-alimconfiance="resultat">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Dernier contrôle publié</p>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <Badge tone={HYGIENE_LEVELS[last.level]?.tone ?? "neutral"} className="text-sm">
                {last.levelLabel}
              </Badge>
              <span className="text-sm text-fg">Inspection du {fmtDay(last.inspectedOn)}</span>
            </div>
            {last.level >= 3 && (
              <p className="mt-2 text-sm text-fg">
                {last.level === 4
                  ? "Niveau « à corriger de manière urgente » : reprenez en priorité les points du rapport remis par l'inspecteur."
                  : "Niveau « à améliorer » : reprenez les points du rapport remis par l'inspecteur. La visite blanche d'ALTAIR aide à vérifier les points faibles."}{" "}
                <Link href={`/haccp/visite-blanche?e=${cur.id}`} className="font-medium text-accent underline">
                  Ouvrir la visite blanche
                </Link>
              </p>
            )}
            <p className="mt-2 text-xs text-muted">
              Publié sous le nom « {last.publishedName ?? "—"} »
              {last.publishedAddress ? `, ${last.publishedAddress}` : ""}. Vérifié le {fmtDateTime(h.checkedAt)}.
            </p>
          </Card>
        )}
        {h.inspections.length > 1 && (
          <Card>
            <CardTitle>Historique gardé par ALTAIR</CardTitle>
            <ul className="divide-y divide-border/60 text-sm">
              {h.inspections.map((i) => (
                <li key={i.inspectionNumber} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{fmtDay(i.inspectedOn)}</span>
                  <Badge tone={HYGIENE_LEVELS[i.level]?.tone ?? "neutral"}>{i.levelLabel}</Badge>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <p className="text-xs text-muted">
          Source&nbsp;: {ALIMCONFIANCE_CREDIT}.{" "}
          <a href={ALIMCONFIANCE_PAGE} className="underline" target="_blank" rel="noopener noreferrer">
            alim-confiance.gouv.fr
          </a>
          . Les quatre niveaux&nbsp;: très satisfaisant, satisfaisant, à améliorer, à corriger de manière urgente.
          ALTAIR n&apos;ajoute ni ne modifie rien&nbsp;: c&apos;est le résultat officiel.
        </p>
      </div>
    </>
  );
}
