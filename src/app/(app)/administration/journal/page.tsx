import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { lastChainCheck } from "@/lib/services/core/audit-chain";
import { listEstablishments } from "@/lib/services/account/structure";
import {
  auditFilterOptions,
  listAuditLog,
  parseAuditFilters,
  visibleEstablishments,
} from "@/lib/services/compliance/audit-journal";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { canDeleteStructure } from "@/lib/services/account/structure-deletion-rights";
import { MesDonnees } from "./journal-donnees";
import { FiltresJournal, ModulesJournal } from "./journal-filtres";
import { ListeJournal } from "./journal-liste";

export const metadata: Metadata = { title: "Journal et données" };

/** Journal d'audit complet (TRA-003) : filtrable, paginé, avant / après, export CSV tracé. Droit « audit.view ». */
export default async function AuditJournalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("audit.view", { arret: true });
  const sp = await searchParams;
  const { page, ...f } = parseAuditFilters(sp);
  const [res, opts, ests, night] = await Promise.all([
    listAuditLog(s.ctx, f, page),
    auditFilterOptions(s.ctx),
    listEstablishments(s.ctx),
    lastChainCheck(s.ctx),
  ]);
  const estOptions = visibleEstablishments(
    s.ctx,
    ests.map(({ e }) => ({ id: e.id, name: e.name })),
  );
  const params = (extra: Record<string, string>) => {
    const q = new URLSearchParams();
    const keep: Record<string, string | null | undefined> = {
      du: f.from,
      au: f.to,
      etablissement: f.establishmentId,
      auteur: f.userId,
      objet: f.entityType,
      action: f.action,
      ligne: f.entityId,
      module: f.module,
    };
    for (const [k, v] of Object.entries({ ...keep, ...extra })) if (v) q.set(k, v);
    return q.toString();
  };
  const restricted = s.ctx.establishmentIds !== null;
  // Mes données (AUTONOMIE-001/004, v0.416) : rangées ici depuis le lot 2 de l'audit Réglages (« Journal et données »).
  const mayDelete = await canDeleteStructure(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="Réglages"
        title="Journal et données"
        description="Qui a fait quoi, quand et pourquoi. Aucune ligne ne peut être modifiée ni supprimée."
      />
      <MesDonnees s={s} night={night} mayDelete={mayDelete} />
      {restricted && (
        <div className="mb-4">
          <Alert tone="info" title="Vous voyez les événements de vos établissements uniquement.">
            Les événements du compte (membres, sociétés, réglages) sont réservés aux accès à tous les établissements.
          </Alert>
        </div>
      )}
      {f.entityId && (
        <div className="mb-4" data-audit-row-filter>
          <Alert tone="info" title="Historique d'une seule fiche">
            Tous les événements de cette fiche, du plus récent au plus ancien.{" "}
            <Link
              href={`/administration/journal?${params({ ligne: "", objet: "" })}`}
              className="font-semibold text-accent hover:underline"
            >
              Voir tout le journal
            </Link>
          </Alert>
        </div>
      )}
      <ModulesJournal f={f} params={params} />
      <FiltresJournal f={f} params={params} opts={opts} estOptions={estOptions} />
      <Card>
        {res.total === 0 ? (
          <EmptyState title="Aucun événement ne correspond aux filtres.">
            Élargissez les dates ou retirez un filtre dans « Filtrer ou exporter ».
          </EmptyState>
        ) : (
          <ListeJournal res={res} params={params} />
        )}
      </Card>
    </>
  );
}
