import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { ScopeFilter } from "@/components/shell/period-filter";
import { Ensuite } from "@/components/ui/ensuite";
import { LateStartsAlert } from "@/components/finance/late-sales";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Alert, Badge, Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { requirePage } from "@/lib/auth/session";
import { pluriel } from "@/lib/format/pluriel";
import { SalesVolumeError } from "@/lib/services/finance/sales";
import { DetailFilterForm, detailQuery } from "../detail-filters";
import { Affluence } from "./analyse-affluence";
import { ChiffresCles } from "./analyse-chiffres";
import { addDaysIso, baseDe, lienDe, lireAnalyse, type Vue } from "./analyse-donnees";
import { ProduitsVendus } from "./analyse-produits";
import { Repartition } from "./analyse-repartition";

export const metadata: Metadata = { title: "Ventes détaillées" };

/** Trop de ventes pour les détailler d'un coup : les filtres restent là, avec deux raccourcis plus légers. */
function TropDeVentes({ message, scope }: { message: string; scope: Vue["scope"] }) {
  return (
    <>
      {/* FIN-15 : jamais d'impasse : les filtres restent là, avec deux raccourcis plus légers. */}
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Ventes détaillées"
        actions={
          <ScopeFilter
            action="/ventes/analyse"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
          />
        }
      />
      <div data-sales-volume className="space-y-3">
        <Alert tone="warning" title="Période trop volumineuse">
          {message}
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/ventes/analyse?${new URLSearchParams({ e: scope.selection, from: addDaysIso(scope.period.to, -6), to: scope.period.to })}`}
            className={buttonClass("secondary", "sm")}
          >
            Les 7 derniers jours
          </Link>
          {scope.establishments.length > 1 && (
            <Link
              href={`/ventes/analyse?${new URLSearchParams({ e: scope.establishments[0]!.id, from: scope.period.from, to: scope.period.to })}`}
              className={buttonClass("secondary", "sm")}
            >
              Même période, {scope.establishments[0]!.name}
            </Link>
          )}
        </div>
      </div>
    </>
  );
}

export default async function SalesDetailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  const { d, ...vue } = await lireAnalyse(s, await searchParams);
  const { scope, cmp, sort } = vue;
  if (d instanceof SalesVolumeError) return <TropDeVentes message={d.message} scope={scope} />;
  const filtered = Object.values(d.filters).some(Boolean);

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Ventes détaillées"
        description="Analyse des ventes importées par ticket, produit, service, heure, serveur, table et canal. Chiffres de gestion calculés sur vos fichiers de caisse : Cashpad reste la caisse officielle et Pennylane la comptabilité."
        actions={
          <span className="flex flex-wrap gap-2">
            <Link href={`/ventes/tickets?${lienDe(d, vue)}`} className={buttonClass("secondary", "sm")}>
              Tickets
            </Link>
            <LienIci href="/ventes" className={buttonClass("secondary", "sm")}>
              Importer
            </LienIci>
            <LienIci href="/ventes/reglages" className={buttonClass("secondary", "sm")}>
              Réglages
            </LienIci>
          </span>
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <LateStartsAlert
        starts={vue.starts}
        label={cmp === "n1" ? "l'an dernier" : "la période précédente"}
        names={
          new Map(scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]))
        }
      />
      <DetailFilterForm
        action="/ventes/analyse"
        establishments={scope.establishments}
        selection={scope.selection}
        period={scope.period}
        filters={d.filters}
        options={d.options}
        extra={{ tri: sort }}
      >
        <div>
          <label htmlFor="d-cmp" className="mb-1.5 block text-meta font-medium text-fg">
            Comparer à
          </label>
          <select
            id="d-cmp"
            name="cmp"
            defaultValue={cmp}
            className="h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-auto"
          >
            <option value="prec">Période précédente</option>
            <option value="n1">Même période N-1</option>
            <option value="aucune">Aucune</option>
          </select>
        </div>
      </DetailFilterForm>
      {filtered && (
        <p className="-mt-4 mb-4 text-xs text-muted" data-filtered>
          Filtres appliqués ligne à ligne : un ticket servi par deux serveurs ou sur deux services est partagé.{" "}
          <Link
            className="text-accent hover:underline"
            href={`/ventes/analyse?${detailQuery(baseDe(scope), {}, { cmp, tri: sort })}`}
          >
            Retirer les filtres
          </Link>
        </p>
      )}
      {d.serverHidden && (
        <div className="mb-4">
          <Alert
            tone="info"
            title="Détail par serveur masqué : il faut le droit « Équipe » (donnée personnelle de salarié)."
          />
        </div>
      )}
      {d.lineCount > 0 && d.v2Lines === 0 && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title="Ventes de la période au format « fichier de caisse simple » : le détail par produit, heure, service, serveur et table n'est pas disponible."
          >
            Importez vos ventes au format détaillé (une ligne par article, avec heure, produit, serveur, table) depuis{" "}
            <LienIci href="/ventes" className="text-accent hover:underline">
              Ventes
            </LienIci>
            .
          </Alert>
        </div>
      )}

      {d.lineCount === 0 ? (
        <Card>
          <EmptyState
            title="Aucune vente sur la période (ou avec ces filtres)"
            action={
              <LienIci href="/ventes" className={buttonClass("secondary", "sm")}>
                Importer des ventes
              </LienIci>
            }
          >
            Les ventes arrivent par import de fichier tant que l&apos;accès à l&apos;API de caisse n&apos;est pas
            vérifié.
          </EmptyState>
        </Card>
      ) : (
        <>
          <ChiffresCles d={d} vue={vue} />

          <Ensuite>
            <ProduitsVendus d={d} vue={vue} />
          </Ensuite>

          <PhoneFold label="Voir l’affluence par jour et par heure" className="max-sm:mt-6">
            <Affluence d={d} />
          </PhoneFold>

          <PhoneFold label="Voir par service, serveur, table et canal" className="max-sm:mt-6">
            <Repartition d={d} vue={vue} />
          </PhoneFold>
          <p className="mt-6 text-xs text-muted">
            <Badge tone="info">Gestion</Badge> Chiffres recalculés à partir des fichiers de caisse importés (
            {pluriel(d.lineCount.toLocaleString("fr-FR"), "ligne")}, dont {d.v2Lines.toLocaleString("fr-FR")} au format
            détaillé). Ce n&apos;est ni la comptabilité (Pennylane) ni la caisse officielle (Cashpad). Les jours de la
            semaine sont ceux de la date de service.
          </p>
        </>
      )}
    </>
  );
}
