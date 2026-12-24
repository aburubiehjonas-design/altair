import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { recallOverview, strengthOfTitle, type RecallRow } from "@/lib/services/haccp/product-recalls";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, PageHeader } from "@/components/ui/primitives";
import { Pager } from "@/components/ui/pager";
import { loadScope } from "../../scope-data";
import { closeCorrectiveActionAction } from "../auto-actions";
import { checkRecallsNowAction } from "../hygiene-actions";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { PhoneMore } from "@/components/ui/phone-more";
import { pluriel } from "@/lib/format/pluriel";
import { fmtDateTime } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Rappels de produits" };

/** Rappels récents : 5 par page, les plus récents d'abord (v0.506, demande du porteur du 16/12/2026). */
const RECALLS_PER_PAGE = 5;

const day = (d: Date) =>
  new Date(d).toLocaleDateString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** Réponses toutes prêtes, un toucher sur la tablette (v0.385). */
const QUICK_ANSWERS = [
  { label: "Pas chez nous", text: "Stock vérifié : produit ou lot non présent, rien à faire" },
  { label: "Trouvé : rendu au fournisseur", text: "Lot présent : isolé, non servi, retourné au fournisseur" },
  { label: "Trouvé : jeté", text: "Lot présent : détruit, perte déclarée dans le stock" },
  { label: "Déjà consommé", text: "Produit déjà consommé avant le rappel : rien à retirer" },
] as const;

function RecallCard({ r, canRecord }: { r: RecallRow; canRecord: boolean }) {
  const open = !!r.action && !r.action.closedAt;
  const strength = r.action ? strengthOfTitle(r.action.title) : null;
  return (
    <Card
      className={open ? (strength === "a_verifier" ? "border-2 border-warning" : "border-2 border-danger") : undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-fg">{r.label}</p>
          <p className="text-xs text-muted">
            {[
              r.brand,
              r.subcategory,
              `publié le ${day(r.publishedAt)}`,
              r.ficheNumber ? `fiche ${r.ficheNumber}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {r.action ? (
          r.action.closedAt ? (
            <Badge tone="success">Traité</Badge>
          ) : (
            <Badge tone={strength === "a_verifier" ? "warning" : "danger"}>
              {strength === "a_verifier"
                ? "À vérifier"
                : strength === "probable"
                  ? "Probablement concerné"
                  : "Concerné"}
            </Badge>
          )
        ) : null}
      </div>
      {r.action?.detail && <p className="mt-2 text-sm text-fg">{r.action.detail.split(" Motif :")[0]}</p>}
      <dl className="mt-2 grid gap-1 text-sm text-muted">
        {r.reason && (
          <div>
            <dt className="inline font-medium text-fg">Motif&nbsp;: </dt>
            <dd className="inline">{r.reason}</dd>
          </div>
        )}
        {r.risks && (
          <div>
            <dt className="inline font-medium text-fg">Risque&nbsp;: </dt>
            <dd className="inline">{r.risks}</dd>
          </div>
        )}
        {r.references && (
          <div>
            <dt className="inline font-medium text-fg">Références&nbsp;: </dt>
            <dd className="inline">{r.references.replace(/¤/g, " · ")}</dd>
          </div>
        )}
        {r.lots.length > 0 && (
          <div>
            <dt className="inline font-medium text-fg">Lots&nbsp;: </dt>
            <dd className="inline">
              {r.lots.slice(0, 12).join(", ")}
              {r.lots.length > 12 ? "…" : ""}
            </dd>
          </div>
        )}
        {r.gtins.length > 0 && (
          <div>
            <dt className="inline font-medium text-fg">Codes-barres&nbsp;: </dt>
            <dd className="inline">
              {r.gtins
                .slice(0, 6)
                .map((g) => g.replace(/^0+(?=\d{13})/, ""))
                .join(", ")}
              {r.gtins.length > 6 ? "…" : ""}
            </dd>
          </div>
        )}
        {r.distributors && (
          <div>
            <dt className="inline font-medium text-fg">Distributeurs&nbsp;: </dt>
            <dd className="inline">{r.distributors}</dd>
          </div>
        )}
      </dl>
      {r.ficheUrl && (
        <a
          href={r.ficheUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-block text-sm font-medium text-accent hover:underline"
        >
          Fiche officielle RappelConso
        </a>
      )}
      {r.action &&
        (r.action.closedAt ? (
          <p className="mt-3 rounded-xl border border-border bg-surface-2/60 p-3 text-sm text-fg">
            <span className="font-medium">Action menée&nbsp;:</span> {r.action.actionTaken}
            <span className="mt-1 block text-xs text-muted">{fmtDateTime(new Date(r.action.closedAt))}</span>
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            <div
              className={`rounded-xl p-3 text-sm text-fg ${strength === "a_verifier" ? "bg-warning/[0.10]" : "bg-danger/[0.07]"}`}
            >
              <ol className="list-decimal space-y-0.5 pl-5 font-medium">
                <li>Chercher le produit et le lot.</li>
                <li>Trouvé&nbsp;: à part, ne pas servir.</li>
                <li>Toucher ce que vous avez fait.</li>
              </ol>
            </div>
            {canRecord && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {QUICK_ANSWERS.map((a) => (
                    <ActionForm
                      key={a.label}
                      action={closeCorrectiveActionAction}
                      hidden={{ id: r.action!.id, actionTaken: a.text }}
                      submit={a.label}
                      pending="…"
                      className="space-y-1"
                      buttonClass="flex min-h-12 w-full items-center rounded-btn border border-border bg-surface px-3 py-2 text-left text-sm font-medium text-fg shadow-xs touch-manipulation hover:border-border-strong hover:bg-surface-2 disabled:opacity-50"
                    />
                  ))}
                </div>
                <details>
                  <summary className="cursor-pointer text-sm text-muted">Autre</summary>
                  <ActionForm
                    action={closeCorrectiveActionAction}
                    hidden={{ id: r.action.id }}
                    submit="Valider"
                    className="mt-2"
                  >
                    <Input
                      id={`rc-${r.action.id}`}
                      name="actionTaken"
                      aria-label="Ce qui a été fait"
                      required
                      maxLength={1000}
                      placeholder="Ce qui a été fait"
                    />
                  </ActionForm>
                </details>
              </>
            )}
          </div>
        ))}
    </Card>
  );
}

export default async function RecallsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const q = typeof sp.q === "string" ? sp.q : "";
  const canRecord = hasPermission(s.ctx, "haccp.record");
  const data = est ? await recallOverview(s.ctx, est.id, { search: q }) : null;
  const open = data?.mine.filter((r) => !r.action?.closedAt) ?? [];
  const closed = data?.mine.filter((r) => r.action?.closedAt) ?? [];
  const recentCount = data?.recent.length ?? 0;
  // C01-051 : tant que RappelConso n'a jamais répondu, un « 0 » laisserait croire qu'il n'y a aucun rappel.
  const neverRead = !data?.state?.lastSuccessAt && !recentCount && !data?.mine.length;
  const pages = Math.max(1, Math.ceil(recentCount / RECALLS_PER_PAGE));
  const askedPage = Number.parseInt(typeof sp.page === "string" ? sp.page : "1", 10);
  const page = Number.isFinite(askedPage) ? Math.min(Math.max(askedPage, 1), pages) : 1;
  const pageRows = data?.recent.slice((page - 1) * RECALLS_PER_PAGE, page * RECALLS_PER_PAGE) ?? [];
  const pageHref = (n: number) => {
    const u = new URLSearchParams();
    if (est) u.set("e", est.id);
    if (q) u.set("q", q);
    if (n > 1) u.set("page", String(n));
    return `/haccp/rappels?${u.toString()}#rappels-recents`;
  };
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Rappels de produits"
        description="Rappels officiels (RappelConso) comparés chaque matin à vos achats."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canRecord && (
              <Link
                href={`/haccp/alerte${est ? `?e=${est.id}` : ""}`}
                className="inline-flex h-11 items-center rounded-btn border border-danger/40 px-4 text-sm font-semibold text-danger hover:bg-danger/8"
              >
                Alerte sanitaire
              </Link>
            )}
            <EstablishmentPicker
              action="/haccp/rappels"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
          </div>
        }
      />
      {!est || !data ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
          <div className="space-y-4">
            <h2 className="text-lead font-semibold text-fg">
              Pour vous{neverRead ? "" : ` (${open.length} à traiter)`}
            </h2>
            {!data.mine.length ? (
              <EmptyState title={neverRead ? "Pas encore vérifié" : "Aucun rappel pour vous"}>
                {data.state?.lastSuccessAt
                  ? `Dernière vérification le ${fmtDateTime(new Date(data.state.lastSuccessAt))}.`
                  : "Vos achats seront comparés aux rappels officiels dès la première lecture de RappelConso."}
              </EmptyState>
            ) : (
              <>
                <PhoneMore count={open.length} partout>
                  <ul className="space-y-4">
                    {open.map((r) => (
                      <li key={r.id}>
                        <RecallCard r={r} canRecord={canRecord} />
                      </li>
                    ))}
                  </ul>
                </PhoneMore>
                {closed.length > 0 && (
                  <details className="space-y-4" data-recalls-closed>
                    <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">
                      Voir {pluriel(closed.length, "rappel traité", "rappels traités")}
                    </summary>
                    {closed.map((r) => (
                      <RecallCard key={r.id} r={r} canRecord={canRecord} />
                    ))}
                  </details>
                )}
              </>
            )}
            <h2 id="rappels-recents" className="scroll-mt-20 pt-2 text-body font-semibold text-fg">
              {data.search ? `Résultats pour « ${data.search} »` : "Rappels alimentaires des 30 derniers jours"}
              {neverRead ? "" : ` (${data.recent.length})`}
            </h2>
            {!data.recent.length ? (
              <EmptyState title={data.search ? "Aucun rappel trouvé" : "Aucun rappel lu"}>
                {data.search
                  ? "Aucune fiche récente ne correspond à cette recherche."
                  : data.state?.lastError
                    ? "RappelConso n'a pas encore répondu : touchez « Vérifier maintenant »."
                    : "La première lecture a lieu au premier passage du matin."}
              </EmptyState>
            ) : (
              <>
                {pageRows.map((r) => (
                  <RecallCard key={r.id} r={r} canRecord={false} />
                ))}
                <Pager page={page} pages={pages} href={pageHref} label="Pages des rappels alimentaires" />
              </>
            )}
          </div>
          <div className="space-y-4 xl:self-start">
            <Card>
              <CardTitle>Veille</CardTitle>
              <ul className="space-y-1 text-sm text-fg">
                <li>
                  Dernière lecture réussie&nbsp;:{" "}
                  <span className="font-medium">
                    {data.state?.lastSuccessAt ? fmtDateTime(new Date(data.state.lastSuccessAt)) : "Donnée manquante"}
                  </span>
                </li>
                {/* C-14 (audit 21/12) : jamais le message technique brut (« fetch failed ») ; il reste dans l'infobulle pour l'assistance. */}
                {data.state?.lastError && (
                  <li className="text-danger" title={data.state.lastError}>
                    Le site RappelConso n&apos;a pas répondu
                    {data.state.lastAttemptAt ? ` le ${fmtDateTime(new Date(data.state.lastAttemptAt))}` : ""} : nouvel
                    essai tout seul, ou «&nbsp;Vérifier maintenant&nbsp;».
                  </li>
                )}
                <li>
                  Rappels alimentaires publiés sur 30&nbsp;jours&nbsp;:{" "}
                  <span className="font-medium">{neverRead ? "Donnée manquante" : data.last30}</span>
                </li>
              </ul>
              {canRecord && (
                <ActionForm
                  action={checkRecallsNowAction}
                  hidden={{ establishmentId: est.id }}
                  submit="Vérifier maintenant"
                  pending="Vérification…"
                  className="mt-3"
                />
              )}
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Source&nbsp;: RappelConso (data.economie.gouv.fr).
              </p>
            </Card>
            <Card>
              <CardTitle>Chercher un produit</CardTitle>
              <form action="/haccp/rappels" className="flex gap-2">
                <input type="hidden" name="e" value={est.id} />
                <Input
                  name="q"
                  defaultValue={q}
                  placeholder="Nom, marque ou code-barres"
                  maxLength={80}
                  aria-label="Produit, marque ou code-barres"
                />
                <button
                  type="submit"
                  className="h-10 shrink-0 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                >
                  Chercher
                </button>
              </form>
              {q && (
                <Link
                  href={`/haccp/rappels?e=${est.id}`}
                  className="mt-2 inline-block text-xs text-muted hover:text-fg"
                >
                  Effacer la recherche
                </Link>
              )}
              <p className="mt-2 text-xs text-muted">Recherche dans les rappels de 30&nbsp;jours lus par ALTAIR.</p>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
