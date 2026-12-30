/**
 * Réseaux sociaux, lot 4 du Marketing complet (v0.699) : Commentaires (Instagram et Facebook) et Comparer (Instagram).
 */
import { apercu } from "@/lib/format/apercu";
import { Suspense } from "react";
import Link from "next/link";
import { hasPermission } from "@/lib/auth/permissions";
import type { requirePage } from "@/lib/auth/session";
import { pluriel } from "@/lib/format/pluriel";
import { requestNow } from "@/lib/request-now";
import { parisDay, parisTime, type SocialNetwork } from "@/lib/social/rules";
import { getMetaStatus } from "@/lib/services/marketing/social-connexion";
import {
  COMMENT_POSTS_DAYS,
  COMMENT_POSTS_MAX,
  getCompetitorBenchmark,
  getCompetitors,
  listRecentComments,
} from "@/lib/services/marketing/social-engagement";
import { COMPETITORS_MAX } from "@/lib/social/engagement";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Label, PageHeader, tableClass } from "@/components/ui/primitives";
import { OpenedSince } from "@/components/ui/opened-since";
import { NotLinked, oneEstablishment } from "@/components/social/network-views";
import {
  commentAsideAction,
  replyCommentAction,
  saveCompetitorsAction,
} from "@/app/(app)/reseaux-sociaux/engagement-actions";

type Session = Awaited<ReturnType<typeof requirePage>>;
type SP = Record<string, string | string[] | undefined>;
const LABEL: Record<SocialNetwork, string> = { instagram: "Instagram", facebook: "Facebook" };
const area =
  "min-h-20 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm field-sizing-content";
const dash = "—";
const fmt = (n: number | null) => (n === null ? dash : new Intl.NumberFormat("fr-FR").format(n));
/** Rien à faire : la page a répondu, ou une personne a noté qu'il n'y a pas de réponse à écrire. */
const done = (c: { answered: boolean; setAside: boolean }) => c.answered || c.setAside;
const when = (iso: string) => {
  const d = new Date(iso);
  return `${parisDay(d).split("-").reverse().join("/")} ${parisTime(d)}`;
};

export async function NetworkComments({ s, network, sp }: { s: Session; network: SocialNetwork; sp: SP }) {
  const { est, filter } = await oneEstablishment(s, sp, `/${network}/commentaires`);
  const meta = await getMetaStatus(s.ctx, est.id);
  return (
    <>
      <PageHeader
        eyebrow={`Marketing · ${LABEL[network]}`}
        title="Commentaires"
        description={`${COMMENT_POSTS_DAYS} derniers jours. Votre réponse part tout de suite, au nom de votre ${network === "instagram" ? "compte" : "page"}.`}
        actions={filter}
      />
      <NotLinked network={network} state={meta.state} manque="aucun commentaire à lire" />
      {/* L'écran s'ouvre tout de suite ; les commentaires, lus en direct chez Meta, arrivent ensuite (tour 38). */}
      <Suspense
        key={est.id}
        fallback={
          <p role="status" className="text-sm text-muted" data-comments-loading>
            Lecture des commentaires sur {LABEL[network]}…
          </p>
        }
      >
        <CommentList s={s} network={network} establishmentId={est.id} showAll={sp.tous === "1"} />
      </Suspense>
    </>
  );
}

async function CommentList({
  s,
  network,
  establishmentId,
  showAll,
}: {
  s: Session;
  network: SocialNetwork;
  establishmentId: string;
  showAll: boolean;
}) {
  const r = await listRecentComments(s.ctx, establishmentId, network, requestNow());
  const manage = hasPermission(s.ctx, "marketing.manage");
  return (
    <>
      {r?.error && (
        <div className="mb-4">
          <Alert tone="warning" title={r.error} />
        </div>
      )}
      {r && (
        <div className="mb-4 flex flex-wrap items-center gap-3 text-sm" data-comments-summary>
          {/* Une lecture ratée n'est pas « tout est répondu » (C04-125). */}
          {(r.toAnswer > 0 || !r.error) && (
            <Badge tone={r.toAnswer ? "warning" : "success"}>
              {r.toAnswer
                ? `${r.toAnswer} sans réponse`
                : r.posts.some((p) => p.more)
                  ? "Commentaires récents réglés"
                  : "Tout est réglé"}
            </Badge>
          )}
          <Link
            href={`/${network}/commentaires?e=${establishmentId}${showAll ? "" : "&tous=1"}`}
            className="text-accent underline"
          >
            {showAll ? "Seulement ceux sans réponse" : "Voir aussi ceux déjà réglés"}
          </Link>
        </div>
      )}
      {r && r.notRead > 0 && (
        <p className="mb-4 text-xs text-muted" data-comments-limit>
          Commentaires lus sous vos {COMMENT_POSTS_MAX} dernières publications ; {pluriel(r.notRead, "plus ancienne")}{" "}
          {r.notRead > 1 ? "sont" : "est"} à regarder directement sur {LABEL[network]}.
        </p>
      )}
      {r && r.gone > 0 && (
        <p className="mb-4 text-xs text-muted" data-comments-gone>
          {pluriel(r.gone, "publication introuvable", "publications introuvables")} sur {LABEL[network]}, sans doute
          supprimée{r.gone > 1 ? "s" : ""} : aucun commentaire à lire.
        </p>
      )}
      {r && r.ancienne > 0 && (
        <p className="mb-4 text-xs text-muted" data-comments-ancienne-page>
          {pluriel(r.ancienne, "publication récente", "publications récentes")} {r.ancienne > 1 ? "sont" : "est"} sur la
          page reliée avant celle-ci : commentaires à regarder directement sur {LABEL[network]}.
        </p>
      )}
      {r?.posts.some((p) => p.more) && (
        <p className="mb-4 text-xs text-muted" data-comments-more>
          Une publication a trop de commentaires pour être lue en entier : les plus anciens sont à regarder sur{" "}
          {LABEL[network]}.
        </p>
      )}
      {r && r.posts.every((p) => p.comments.length === 0) && !r.error && (
        <EmptyState title="Aucun commentaire récent">
          Rien sous vos publications {LABEL[network]} faites par ALTAIR ces {COMMENT_POSTS_DAYS} derniers jours.
        </EmptyState>
      )}
      <div className="grid gap-4">
        {r?.posts
          .filter((p) => p.comments.some((c) => showAll || !done(c)))
          .map((p) => (
            <Card key={`${p.postId}-${p.network}`} data-comment-post={p.postId}>
              <CardTitle
                hint={
                  p.publishedAt ? `publiée le ${parisDay(p.publishedAt).split("-").reverse().join("/")}` : undefined
                }
              >
                {apercu(p.caption, 80) || "Publication"}
              </CardTitle>
              <ul className="divide-y divide-border">
                {p.comments
                  .filter((c) => showAll || !done(c))
                  .map((c) => (
                    <li key={c.id} className="py-3 text-sm" data-comment={c.id}>
                      <p className="flex flex-wrap items-center gap-2">
                        <span dir="auto" className="font-semibold">
                          {c.author ?? "Client"}
                        </span>
                        <span className="text-xs text-muted">{when(c.createdAt)}</span>
                        {c.answered && <Badge tone="success">Répondu</Badge>}
                        {!c.answered && c.setAside && <Badge>Pas de réponse à faire</Badge>}
                      </p>
                      <p dir="auto" className="mt-1 whitespace-pre-line">
                        {c.text}
                      </p>
                      {c.suite && (
                        <div className="mt-2 border-l-2 border-border pl-3" data-comment-suite>
                          <p className="text-xs text-muted">Après votre réponse, {when(c.suite.createdAt)}</p>
                          <p dir="auto" className="mt-0.5 whitespace-pre-line">
                            {c.suite.text}
                          </p>
                        </div>
                      )}
                      {manage && !c.answered && (
                        <details className="group mt-1" data-reply>
                          <summary className="inline-flex w-fit min-h-11 cursor-pointer list-none items-center rounded-btn border border-border bg-surface px-3 font-semibold shadow-xs hover:bg-surface-2 lg:min-h-9 [&::-webkit-details-marker]:hidden">
                            Répondre
                          </summary>
                          <ActionForm
                            action={replyCommentAction}
                            hidden={{ postId: p.postId, network: p.network, commentId: c.id }}
                            submit="Envoyer la réponse"
                            pending="Envoi…"
                            reset
                            className="mt-2 space-y-2"
                          >
                            <label htmlFor={`m-${c.id}`} className="sr-only">
                              Votre réponse à {c.author ?? "ce client"}
                            </label>
                            <textarea
                              id={`m-${c.id}`}
                              name="message"
                              required
                              className={area}
                              placeholder={c.author ? `Merci @${c.author} …` : "Votre réponse…"}
                            />
                          </ActionForm>
                        </details>
                      )}
                      {manage && !c.answered && (
                        <ActionForm
                          action={commentAsideAction}
                          hidden={{
                            postId: p.postId,
                            network: p.network,
                            commentId: c.id,
                            aside: c.setAside ? "" : "1",
                          }}
                          submit={c.setAside ? "Remettre à répondre" : "Pas besoin de répondre"}
                          pending="…"
                          className="mt-1"
                          buttonClass="inline-flex min-h-11 items-center text-sm text-accent underline underline-offset-2 disabled:opacity-50 lg:min-h-0"
                        />
                      )}
                    </li>
                  ))}
              </ul>
              {p.permalink && (
                <a
                  href={p.permalink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex min-h-11 items-center text-sm text-accent hover:underline lg:min-h-0"
                >
                  Voir sur {LABEL[p.network]}
                </a>
              )}
            </Card>
          ))}
      </div>
    </>
  );
}

export async function InstagramCompare({ s, sp }: { s: Session; sp: SP }) {
  const { est, filter } = await oneEstablishment(s, sp, "/instagram/comparer");
  const meta = await getMetaStatus(s.ctx, est.id);
  const names = await getCompetitors(s.ctx, est.id);
  const b = names.length ? await getCompetitorBenchmark(s.ctx, est.id) : null;
  const manage = hasPermission(s.ctx, "marketing.manage");
  const rows = b ? [...(b.own ? [{ ...b.own, mine: true }] : []), ...b.others.map((o) => ({ ...o, mine: false }))] : [];
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Instagram"
        title="Comparer"
        description={`Votre compte Instagram face à ${COMPETITORS_MAX} comptes professionnels publics au plus (restaurants voisins, concurrents, modèles) : abonnés, rythme de publication, réactions. Lecture seule, chiffres donnés par Instagram.`}
        actions={filter}
      />
      <NotLinked network="instagram" state={meta.state} />
      {b?.error && (
        <div className="mb-4">
          <Alert tone="warning" title={b.error} />
        </div>
      )}
      {b && b.findings.length > 0 && (
        <Card className="mb-4" data-compare-findings>
          <CardTitle>Ce qu&apos;on remarque</CardTitle>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {b.findings.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </Card>
      )}
      {rows.length > 0 && (
        <Card className="mb-4" data-compare-table>
          {/* Au téléphone, une carte par compte : le tableau de six colonnes défilait sur le côté (C04-129). */}
          <ul className="divide-y divide-border sm:hidden" data-compare-cards>
            {rows.map((r) => (
              <li key={r.username} className="py-3 text-sm">
                <p className="break-words font-semibold">
                  @{r.username}
                  {r.mine ? " (vous)" : ""}
                </p>
                {"error" in r ? (
                  <p className="mt-1 text-muted">{r.error}</p>
                ) : (
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
                    {(
                      [
                        ["Abonnés", fmt(r.followers)],
                        ["Publications / semaine", r.perWeek ?? dash],
                        ["J'aime moyens", fmt(r.avgLikes)],
                        ["Commentaires moyens", fmt(r.avgComments)],
                        ["Réactions / 1 000 abonnés", fmt(r.engagementPerThousand)],
                      ] as const
                    ).map(([k, v]) => (
                      <div key={k} className="min-w-0">
                        <dt className="text-xs text-muted">{k}</dt>
                        <dd className="num font-semibold">{v}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block" role="region" aria-label="Comptes comparés" tabIndex={0}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Compte</th>
                  <th className="text-right">Abonnés</th>
                  <th className="text-right">Publications / semaine</th>
                  <th className="text-right">J&apos;aime moyens</th>
                  <th className="text-right">Commentaires moyens</th>
                  <th className="text-right">Réactions / 1 000 abonnés</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) =>
                  "error" in r ? (
                    <tr key={r.username}>
                      <td>@{r.username}</td>
                      <td colSpan={5} className="text-sm text-muted">
                        {r.error}
                      </td>
                    </tr>
                  ) : (
                    <tr key={r.username} className={r.mine ? "font-semibold" : undefined}>
                      <td>
                        @{r.username}
                        {r.mine ? " (vous)" : ""}
                      </td>
                      <td className="num text-right">{fmt(r.followers)}</td>
                      <td className="num text-right">{r.perWeek ?? dash}</td>
                      <td className="num text-right">{fmt(r.avgLikes)}</td>
                      <td className="num text-right">{fmt(r.avgComments)}</td>
                      <td className="num text-right">{fmt(r.engagementPerThousand)}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">
            Moyennes sur les 12 dernières publications de chaque compte. «&nbsp;—&nbsp;» : Instagram ne donne pas ce
            chiffre.
          </p>
        </Card>
      )}
      <Card className="max-w-2xl" data-compare-form>
        <CardTitle hint={`${COMPETITORS_MAX} au plus`}>Comptes à comparer</CardTitle>
        {manage ? (
          <ActionForm
            action={saveCompetitorsAction}
            hidden={{ establishmentId: est.id }}
            submit="Enregistrer"
            className="space-y-2"
          >
            <OpenedSince />
            <Label htmlFor="competitors">Noms de comptes Instagram, séparés par des virgules</Label>
            <textarea
              id="competitors"
              name="competitors"
              defaultValue={names.map((n) => `@${n}`).join(", ")}
              className={area}
              placeholder="@bistrot_voisin, @brasserie_du_coin"
            />
            <p className="text-xs text-muted">
              Seuls les comptes professionnels (entreprise ou créateur) publics se comparent : Instagram ne montre rien
              d&apos;un compte personnel ou privé.
            </p>
          </ActionForm>
        ) : (
          <p className="text-sm">{names.length ? names.map((n) => `@${n}`).join(", ") : "Aucun compte choisi."}</p>
        )}
      </Card>
    </>
  );
}
