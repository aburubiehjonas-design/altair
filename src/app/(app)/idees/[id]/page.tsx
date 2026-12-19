import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { FeedbackError, getFeedback } from "@/lib/services/core/feedback";
import { FEEDBACK_STATUSES, moduleLabel, statusDef } from "@/lib/feedback/rules";
import { CURRENT_RELEASE } from "@/lib/releases";
import { Alert, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { CommentForm, DeleteIdeaForm, MergeForm, StatusForm } from "../forms";
import { IdeaLink, KindBadge, StatusBadge, VoteButton, frDay } from "../ui";
import { frDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Idée" };

export default async function IdeaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("feedback.use");
  const sp = await searchParams;
  let f: Awaited<ReturnType<typeof getFeedback>>;
  try {
    f = await getFeedback(s.ctx, (await params).id);
  } catch (e) {
    if (e instanceof FeedbackError) notFound();
    throw e;
  }
  const it = f.item;
  const st = statusDef(it.status);
  return (
    <>
      <PageHeader
        eyebrow={`Idées et suggestions · n°${it.number}`}
        title={it.title}
        actions={
          <Link href="/idees" className="text-sm text-accent hover:underline">
            Toutes les idées
          </Link>
        }
      />
      {sp.merci === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Merci, c'est envoyé !">
            Vous recevrez une réponse sous 7 jours, dans la cloche en haut de l&apos;écran
            {it.kind === "idee" ? ". Votre voix est déjà comptée." : "."}
          </Alert>
        </div>
      )}
      {f.isMerged && (
        <div className="mb-4">
          {f.mergedInto ? (
            <Alert tone="info" title={`Regroupée avec l'idée n°${f.mergedInto.number}`}>
              Elle disait la même chose :{" "}
              <Link href={`/idees/${f.mergedInto.id}`} className="text-accent underline">
                {f.mergedInto.title}
              </Link>
              . Votre voix y est comptée.
            </Alert>
          ) : (
            <Alert tone="info" title="Regroupée avec une autre demande">
              Elle est suivie avec une demande traitée directement par la direction. Les votes, les commentaires et les
              changements de statut sont fermés ici.
            </Alert>
          )}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          <Card>
            <div className="flex items-start gap-3">
              {it.kind !== "probleme" && !f.isMerged && <VoteButton id={it.id} votes={f.votes} voted={f.myVote} />}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <StatusBadge status={it.status} />
                  <KindBadge kind={it.kind} />
                  <span>{moduleLabel(it.module)}</span>
                  <span>·</span>
                  <span>
                    {f.authorName}, le {frDay(it.createdAt)}
                  </span>
                </div>
                {it.body ? (
                  <p className="mt-3 whitespace-pre-line text-sm text-fg/90">{it.body}</p>
                ) : (
                  <p className="mt-3 text-sm text-muted">Pas de détails.</p>
                )}
                {it.hasScreenshot && (
                  <a href={`/idees/capture/${it.id}`} target="_blank" rel="noopener">
                    <Img
                      src={`/idees/capture/${it.id}`}
                      alt="Capture jointe"
                      className="mt-3 max-h-80 rounded-xl border border-border"
                    />
                  </a>
                )}
              </div>
            </div>
            <div className="mt-5 rounded-xl border border-border bg-surface-2/60 px-4 py-3 text-sm">
              <span className="font-semibold text-fg">{st.label} :</span>{" "}
              <span className="text-fg/85">{it.statusNote ?? st.promise}</span>
              {it.status === "livree" && it.releaseVersion && (
                <>
                  {" "}
                  <Link href="/nouveautes" className="text-accent hover:underline">
                    Version {it.releaseVersion}
                  </Link>
                </>
              )}
            </div>
          </Card>
          <Card>
            <CardTitle>Échanges</CardTitle>
            {!f.thread.length ? (
              <p className="text-sm text-muted">
                Pas encore d&apos;échange. Ajoutez un exemple concret : c&apos;est ce qui aide le plus.
              </p>
            ) : (
              <ol className="space-y-3">
                {f.thread.map((c) => (
                  <li
                    key={c.id}
                    className={`rounded-xl border px-4 py-3 text-sm ${c.kind === "reponse" ? "border-accent/30 bg-accent-soft" : "border-border bg-surface-2/60"}`}
                  >
                    <p className="text-xs text-muted">
                      <span className="font-medium text-fg">{c.userName}</span>
                      {c.kind === "reponse" && " · réponse de la direction"}
                      {c.kind === "statut" && (
                        <>
                          {" "}
                          · statut : {statusDef(c.fromStatus ?? "recue").label} →{" "}
                          <span className="font-medium text-fg">{statusDef(c.toStatus ?? "recue").label}</span>
                        </>
                      )}
                      {c.kind === "fusion" && " · regroupement"}
                      {" · "}
                      {frDateTime(c.createdAt)}
                    </p>
                    {c.body && <p className="mt-1 whitespace-pre-line text-fg/90">{c.body}</p>}
                  </li>
                ))}
              </ol>
            )}
            {!f.isMerged && (
              <div className="mt-4">
                <CommentForm id={it.id} official={f.canManage} />
              </div>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          {f.merged.length > 0 && (
            <Card>
              <CardTitle>Idées regroupées ici</CardTitle>
              <ul className="space-y-1 text-sm">
                {f.merged.map((m) => (
                  <li key={m.id}>
                    <IdeaLink {...m} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {f.canManage && !f.isMerged && (
            <Card>
              <CardTitle hint="L'auteur et les votants sont prévenus">Répondre et décider</CardTitle>
              <StatusForm
                id={it.id}
                status={it.status}
                statuses={FEEDBACK_STATUSES}
                version={it.releaseVersion ?? CURRENT_RELEASE.version}
              />
              <div className="mt-5 border-t border-border pt-4">
                <MergeForm id={it.id} />
              </div>
            </Card>
          )}
          {f.canDelete && (
            <Card data-idea-delete>
              <CardTitle hint={f.canManage ? "Réservé à la direction et à l'auteur" : "Vous en êtes l'auteur"}>
                Supprimer
              </CardTitle>
              <p className="mb-3 text-xs text-muted">
                Définitif : l&apos;idée, ses votes, ses commentaires et sa capture sont effacés
                {f.merged.length ? `, ainsi que les ${pluriel(f.merged.length, "idée regroupée")} ici` : ""}. Le journal
                d&apos;audit en garde la trace.
              </p>
              <DeleteIdeaForm id={it.id} number={it.number} />
            </Card>
          )}
          <Card>
            <CardTitle>Contexte joint</CardTitle>
            <dl className="space-y-1.5 text-xs">
              <div>
                <dt className="text-muted">Page</dt>
                <dd className="break-all font-mono">{it.pagePath ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-muted">Rôle de l&apos;auteur</dt>
                <dd>{ROLE_LABEL[it.authorRole as Role] ?? it.authorRole}</dd>
              </div>
              <div>
                <dt className="text-muted">Version d&apos;ALTAIR</dt>
                <dd>{it.appVersion}</dd>
              </div>
              {it.userAgent && (
                <div>
                  <dt className="text-muted">Navigateur</dt>
                  <dd className="break-all">{it.userAgent}</dd>
                </div>
              )}
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
