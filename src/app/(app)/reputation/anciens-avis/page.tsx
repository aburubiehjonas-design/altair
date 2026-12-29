import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { oldReviewsPreview } from "@/lib/services/marketing/avis-auto-anciens";
import { bulkQueued } from "@/lib/services/marketing/avis-auto-arret";
import { replyHold } from "@/lib/services/marketing/avis-auto-actions";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { ArretEnvoi } from "../arret-envoi";
import { replyToOldReviewsAction } from "../google-actions";
import { pluriel } from "@/lib/format/pluriel";
import { oldReviewsAsk } from "@/lib/reputation/anciens-avis";
import { Stars } from "@/components/ui/stars";

export const metadata: Metadata = { title: "Anciens avis : aperçu" };
const SHOWN = 30;

/**
 * Aperçu avant « Répondre à tous les anciens avis » (v0.611.4, audit Marketing MKX-01) : on voit ce qui partira,
 * et ce qui attendra une personne (avis 1-2 ★, sensibles, marqueur non remplacé).
 */
export default async function OldReviewsPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const raw = typeof sp.c === "string" ? sp.c : "";
  const est =
    scope.establishments.find((e) => e.id === raw) ??
    scope.establishments.find((e) => e.id === scope.selection) ??
    (scope.establishments.length === 1 ? scope.establishments[0] : undefined);
  // Audit total v0.700 AX-21 (v0.705) : la page gardait un titre même sans établissement choisi.
  if (!est)
    return (
      <>
        <PageHeader title="Anciens avis sans réponse" />
        <EmptyState title="Choisissez un établissement">
          <span className="flex flex-col items-center gap-1">
            {scope.establishments.map((e) => (
              <Link
                key={e.id}
                href={`/reputation/anciens-avis?c=${e.id}`}
                className="inline-flex min-h-11 items-center text-accent underline"
              >
                {e.name}
              </Link>
            ))}
          </span>
        </EmptyState>
      </>
    );
  const p = await oldReviewsPreview(s.ctx, est.id);
  const queued = await bulkQueued(s.ctx, est.id, "anciens");
  const ask = oldReviewsAsk(p);
  const hold = p.total > 0 ? await replyHold(s.ctx) : null;
  const sample = [...p.items.filter((i) => i.hold), ...p.items.filter((i) => !i.hold)].slice(0, SHOWN);
  return (
    <>
      <PageHeader
        eyebrow={`Avis · ${est.name}`}
        title="Anciens avis sans réponse"
        description="Relisez ce qui partira sur Google. Les avis à relire ne partent pas : vous les validez un par un."
        actions={
          <Link href={`/reputation?e=${est.id}`} className="text-sm text-accent underline">
            Retour aux avis
          </Link>
        }
      />
      {queued > 0 && (
        <Card className="mb-4" data-old-queued={queued}>
          <p className="text-sm font-semibold">{pluriel(queued, "réponse")} en cours d&apos;envoi</p>
          <p className="text-xs text-muted">40 par minute, de 8 h à 22 h.</p>
          <ArretEnvoi estId={est.id} quoi="anciens" n={queued} />
        </Card>
      )}
      {p.total === 0 && queued > 0 ? null : p.total === 0 ? (
        p.waiting > 0 ? (
          <EmptyState title={`${pluriel(p.waiting, "avis", "avis")} à relire`}>
            {p.waiting > 1 ? "Ils attendent" : "Il attend"} la réponse d&apos;une personne.{" "}
            <Link href={`/reputation?e=${est.id}&f=a_repondre`} className="text-accent underline">
              Voir les avis à répondre
            </Link>
          </EmptyState>
        ) : (
          <EmptyState title={p.anyRead ? "Aucun ancien avis sans réponse" : "Aucun avis Google pour l'instant"}>
            {p.anyRead
              ? "Tous vos anciens avis ont une réponse, en ligne ou prévue. Vous n'avez rien à faire."
              : "Vos avis arrivent ici quand votre fiche Google est reliée à ALTAIR."}
          </EmptyState>
        )
      ) : (
        <>
          {hold && (
            <div className="mb-4" data-reply-hold={hold.kind}>
              <Alert tone="warning" title={hold.text} />
            </div>
          )}
          <Card className="mb-4" data-old-preview>
            <p className="text-sm">
              <strong className="num">{p.ready}</strong> réponse{p.ready > 1 ? "s" : ""} prête
              {p.ready > 1 ? "s" : ""} · <strong className="num">{p.held}</strong> à relire
              {p.total > p.examined
                ? ` (sur les ${p.examined.toLocaleString("fr-FR")} plus récents ; ${p.total.toLocaleString("fr-FR")} au total)`
                : ""}
            </p>
            {ask.show && (
              <ActionForm
                action={replyToOldReviewsAction}
                hidden={{ establishmentId: est.id }}
                submit={ask.submit}
                pending="Envoi en cours…"
                confirm={ask.confirm}
                className="mt-3"
                buttonClass="inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white disabled:opacity-50 lg:h-10"
              />
            )}
          </Card>
          <Card className="p-0">
            <ul className="divide-y divide-border">
              {sample.map((i) => (
                <li key={i.reviewId} className="space-y-2 p-4" data-preview-item={i.hold ? "hold" : "ready"}>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <Stars n={i.rating} />
                    <span className="font-semibold">{i.author ?? "Client"}</span>
                    {i.hold ? (
                      <Badge tone="warning" className="whitespace-normal!">
                        {i.hold}
                      </Badge>
                    ) : (
                      <Badge tone="success">Prête</Badge>
                    )}
                  </div>
                  {i.review && <p className="line-clamp-3 text-sm text-muted">« {i.review} »</p>}
                  <p dir="auto" className="whitespace-pre-line rounded-btn bg-surface-2 p-3 text-sm">
                    {i.reply}
                  </p>
                  <Link href={`/reputation/${i.reviewId}`} className="text-sm text-accent underline">
                    Ouvrir l&apos;avis
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          {p.examined > SHOWN && (
            <p className="mt-3 text-sm text-muted">{SHOWN} premiers affichés (les avis à relire d&apos;abord).</p>
          )}
        </>
      )}
    </>
  );
}
