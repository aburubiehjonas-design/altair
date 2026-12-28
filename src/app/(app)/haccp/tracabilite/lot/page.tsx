import { compareNoms } from "@/lib/format/ordre";
import { deLieu } from "@/lib/format/lieu";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { searchLot, unidentifiedPhotos } from "@/lib/services/haccp/haccp-lot-search";
import { UNIDENTIFIED_TRACE_LABEL } from "@/lib/services/haccp/haccp-trace";
import { searchImportedLot } from "@/lib/services/haccp/haccp-import";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { LotPlace } from "@/components/haccp/lot-place";
import { pluriel } from "@/lib/format/pluriel";
import { lotsEnStock } from "@/lib/haccp/lots-en-stock";
import { ChercherLot, SitesConcernes } from "./lot-entete";
import { Etiquettes } from "./lot-etiquettes";
import { Livraisons } from "./lot-livraisons";
import { Preparations } from "./lot-preparations";
import { LignesImportees, LotsEnStock } from "./lot-stock";

export const metadata: Metadata = { title: "Retrouver un lot" };

export default async function LotSearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  // Un rappel concerne tous les restaurants : celui retenu dans l'en-tête ne limite pas la recherche (C08-189).
  const scope = await loadScope(s.ctx, { ...sp, e: sp.e ?? "all" }, { allowAll: true });
  const only =
    scope.establishments.length > 1 && scope.selection !== "all"
      ? scope.establishments.find((x) => x.id === scope.selection)
      : undefined;
  const q = typeof sp.q === "string" ? sp.q : "";
  const [r, { rows: imported, incomplete }, photos] = await Promise.all([
    searchLot(s.ctx, scope.establishmentIds, q),
    searchImportedLot(s.ctx, scope.establishmentIds, q),
    q.trim().length < 2 ? [] : unidentifiedPhotos(s.ctx, scope.establishmentIds),
  ]);
  const canAlert = hasPermission(s.ctx, "haccp.record");
  const total = r.receptions.length + r.labels.length + r.lots.length + r.preparations.length + imported.length;
  const sites = [...new Set([...r.sites, ...imported.map((x) => x.establishmentName)])].sort(compareNoms);
  const sections = [
    { id: "lot-preparations", n: r.preparations.length, label: pluriel(r.preparations.length, "préparation") },
    { id: "lot-livraisons", n: r.receptions.length, label: pluriel(r.receptions.length, "livraison") },
    { id: "lot-etiquettes", n: r.labels.length, label: pluriel(r.labels.length, "étiquette") },
    { id: "lot-stock", n: r.lots.length, label: lotsEnStock(r.lots) },
    { id: "lot-importes", n: imported.length, label: pluriel(imported.length, "ligne importée", "lignes importées") },
  ].filter((x) => x.n > 0);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Retrouver un lot"
        description={`Rappel produit ou contrôle : tapez un n° de lot ou un nom de produit. ALTAIR rassemble la livraison contrôlée, les étiquettes photographiées, les préparations faites avec le lot et le stock, ${only ? `${deLieu(only.name)}` : "de tous vos établissements accessibles"}.`}
      />
      <ChercherLot q={q} />
      {only && r.query.length >= 2 && <LotPlace name={only.name} query={r.query} />}
      {photos.length > 0 && (
        <div className="mb-6" data-photos-a-identifier>
          <Alert tone="warning" title="Des photos d'étiquettes n'ont pas de lot écrit">
            La recherche ne peut pas les lire. Regardez-les aussi&nbsp;:{" "}
            {photos.map((p, i) => (
              <span key={p.establishmentId}>
                {i > 0 && ", "}
                <Link
                  className="font-medium text-accent underline"
                  href={`/haccp/tracabilite?${new URLSearchParams({ e: p.establishmentId, q: UNIDENTIFIED_TRACE_LABEL })}#registre`}
                >
                  {pluriel(p.n, "photo")}
                  {scope.establishments.length > 1 ? ` (${p.establishmentName})` : ""}
                </Link>
              </span>
            ))}
            .
          </Alert>
        </div>
      )}
      {r.query.length < 2 ? (
        <EmptyState title="Saisissez au moins 2 caractères">
          Tapez le début du numéro de lot écrit sur l&apos;étiquette, ou le nom du produit.
        </EmptyState>
      ) : !total ? (
        <EmptyState title={`Rien trouvé pour « ${r.query} »`}>
          Le n° de lot se note au contrôle à réception, sur la photo d&apos;étiquette ou à la réception d&apos;une
          commande.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {(r.incomplete || incomplete) && (
            <Alert tone="warning" title="Trop de résultats : la liste est incomplète">
              Un site ou une livraison peut manquer. Tapez le n° de lot complet, ou choisissez un seul établissement.
            </Alert>
          )}
          <SitesConcernes sites={sites} sections={sections} query={r.query} canAlert={canAlert} />
          <Preparations preparations={r.preparations} sorties={r.sorties} />
          <Livraisons receptions={r.receptions} />
          <Etiquettes labels={r.labels} sorties={r.sorties} />
          <LotsEnStock lots={r.lots} />
          <LignesImportees imported={imported} />
        </div>
      )}
    </>
  );
}
