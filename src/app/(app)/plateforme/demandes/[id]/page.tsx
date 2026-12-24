import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import { getRequest } from "@/lib/services/platform/platform-feedback";
import { moduleLabel } from "@/lib/feedback/module";
import { FEEDBACK_STATUSES } from "@/lib/feedback/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, Label, Select } from "@/components/ui/primitives";
import { Img } from "@/components/ui/img";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";
import { textareaClass } from "@/components/feedback/textarea";
import { KindBadge, StatusBadge, Thread } from "@/components/feedback/thread";
import { answerRequestAction } from "../actions";
import { dateTimeFr } from "../../tabs";

export const generateMetadata = platformMetadata("Demande · Administration ALTAIR");
export const dynamic = "force-dynamic";

/** Admin ALTAIR › une demande : ce que le restaurant a écrit, les échanges, la réponse et le statut. */
export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const r = await getRequest(s.user.id, (await params).id).catch((e) => {
    if (e instanceof PlatformActionError) notFound();
    throw e;
  });
  const context: [string, React.ReactNode][] = [
    [
      "Client",
      <Link
        key="c"
        href={`/plateforme/${r.organizationId}`}
        className="inline-flex min-h-6 items-center font-medium text-accent hover:underline pointer-coarse:min-h-11"
      >
        {r.organization}
      </Link>,
    ],
    ["Établissement", r.establishment ?? "Tout le compte"],
    ["Auteur", `${r.author ?? "Ancien membre"} · ${ROLE_LABEL[r.authorRole as Role] ?? r.authorRole}`],
    ["E-mail", r.authorEmail ?? "Donnée manquante"],
    ["Partie d'ALTAIR", moduleLabel(r.module)],
    ["Page", r.pagePath ?? "Donnée manquante"],
    ["Version", r.appVersion],
    ["Appareil", r.userAgent ?? "Donnée manquante"],
  ];
  return (
    <>
      <Link
        href="/plateforme/demandes"
        className="mb-3 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-fg"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Toutes les demandes
      </Link>
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          <Card>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <StatusBadge status={r.status} />
              <KindBadge kind={r.kind} />
              <span>
                {r.organization} · n°{r.number} · {dateTimeFr(r.createdAt)}
              </span>
            </div>
            <h2 className="mt-2 break-words text-h3 font-semibold leading-snug text-fg">{r.title}</h2>
            {r.body && <p className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed text-fg">{r.body}</p>}
            {r.hasScreenshot && (
              <a
                href={`/plateforme/demandes/capture/${r.id}`}
                target="_blank"
                rel="noopener"
                className="mt-3 inline-block"
              >
                <Img
                  src={`/plateforme/demandes/capture/${r.id}`}
                  alt="Image jointe, ouvrir en grand"
                  className="max-h-96 rounded-tile border border-border"
                />
              </a>
            )}
          </Card>
          <Card>
            <CardTitle>Échanges</CardTitle>
            <Thread messages={r.thread} empty="Aucune réponse envoyée." />
          </Card>
          <Card data-answer>
            <CardTitle hint="Le restaurant voit « ALTAIR », jamais votre nom.">Répondre</CardTitle>
            {!r.authorActive && (
              <div className="mb-3">
                <Alert tone="warning" title="L'auteur n'a plus accès à ce restaurant : il ne sera pas prévenu." />
              </div>
            )}
            {/* `key` : après l'envoi, le statut affiché repart de celui enregistré. */}
            <ActionForm
              key={`${r.status}-${r.thread.length}`}
              action={answerRequestAction}
              uneFois
              submit="Envoyer et prévenir"
              pending="Envoi…"
              hidden={{ id: r.id, seenStatus: r.status }}
            >
              <div>
                <Label htmlFor="rq-status">Statut</Label>
                <Select id="rq-status" name="status" defaultValue={r.status}>
                  {FEEDBACK_STATUSES.map((x) => (
                    <option key={x.code} value={x.code}>
                      {x.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="rq-message">Message au restaurant</Label>
                <textarea
                  id="rq-message"
                  name="message"
                  maxLength={2000}
                  rows={4}
                  className={textareaClass}
                  placeholder="Obligatoire si la demande n'est pas retenue."
                />
              </div>
            </ActionForm>
          </Card>
        </div>
        <Card className="self-start">
          <CardTitle>Contexte</CardTitle>
          <dl className="space-y-3 text-sm">
            {context.map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="break-words">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </>
  );
}
