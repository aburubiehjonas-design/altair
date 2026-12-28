import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import { deviceLabel } from "@/lib/services/account/login-devices";
import { getRequest, listRequests } from "@/lib/services/platform/platform-feedback";
import { nombre } from "@/lib/format/nombre";
import { moduleLabel } from "@/lib/feedback/module";
import { FEEDBACK_STATUSES, nextToHandle } from "@/lib/feedback/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, Label, Select, buttonClass } from "@/components/ui/primitives";
import { Img } from "@/components/ui/img";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";
import { textareaClass } from "@/components/feedback/textarea";
import { KindBadge, StatusBadge, Thread } from "@/components/feedback/thread";
import { answerRequestAction, closeWithoutAnswerAction } from "../actions";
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
  // Répondre à onze demandes demandait onze retours à la liste (C14-202) : la suivante est celle qui attend le plus.
  const waiting = await listRequests(s.user.id, { filter: "a-traiter" });
  const last = r.thread.at(-1);
  const { next, others } = nextToHandle(waiting.items, waiting.counts["a-traiter"], r.id, last?.kind ?? null);
  const seenMessage = last?.id ?? "";
  // « Merci » du restaurant : à classer sans lui envoyer de message (C14-053). Une première demande attend toujours une réponse.
  const canClose = last?.kind === "commentaire" && r.replied;
  // L'arrivée d'un message du restaurant ne remet pas le formulaire à zéro : la réponse en cours d'écriture reste (C14-054).
  const answers = r.thread.filter((m) => m.kind !== "commentaire").length;
  const context: [string, React.ReactNode][] = [
    [
      "Client",
      <Link
        key="c"
        href={`/plateforme/${r.organizationId}`}
        className="inline-flex min-h-8 items-center font-medium text-accent hover:underline pointer-coarse:min-h-11"
      >
        {r.organization}
      </Link>,
    ],
    ["Établissement", r.establishment ?? "Tout le compte"],
    ["Auteur", `${r.author ?? "Ancien membre"} · ${ROLE_LABEL[r.authorRole as Role] ?? r.authorRole}`],
    [
      "E-mail",
      r.authorEmail ? (
        <a
          key="m"
          href={`mailto:${r.authorEmail}`}
          className="inline-flex min-h-8 items-center break-all text-accent hover:underline pointer-coarse:min-h-11"
        >
          {r.authorEmail}
        </a>
      ) : (
        "Donnée manquante"
      ),
    ],
    ["Partie d'ALTAIR", moduleLabel(r.module)],
    ["Page", r.pagePath ?? "Donnée manquante"],
    ["Version", r.appVersion],
    [
      "Appareil",
      r.userAgent ? (
        <span key="a">
          {deviceLabel(r.userAgent)}
          <span className="block text-xs text-muted">{r.userAgent}</span>
        </span>
      ) : (
        "Donnée manquante"
      ),
    ],
  ];
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4">
        <Link
          href="/plateforme/demandes"
          className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-fg"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Toutes les demandes
        </Link>
        {next && (
          <Link
            href={`/plateforme/demandes/${next.id}`}
            title={next.title}
            className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-accent hover:underline"
            data-demande-suivante
          >
            Suivante ({nombre(others)})
            <span className="sr-only">{others > 1 ? "demandes restent à traiter" : "demande reste à traiter"}</span>
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        )}
      </div>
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
                <Alert
                  tone="warning"
                  title="L'auteur n'a plus accès à ce restaurant : le propriétaire sera prévenu à sa place."
                />
              </div>
            )}
            {r.organizationSuspended && (
              <div className="mb-3">
                <Alert
                  tone="warning"
                  title="Client suspendu : il lira la réponse à sa réactivation, aucun e-mail ne part d'ici là."
                />
              </div>
            )}
            {/* `key` : après l'envoi, le statut affiché repart de celui enregistré. */}
            <ActionForm
              key={`${r.status}-${answers}`}
              action={answerRequestAction}
              uneFois
              submit="Envoyer et prévenir"
              pending="Envoi…"
              hidden={{ id: r.id, seenStatus: r.status, seenMessage }}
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
            {canClose && (
              <div className="mt-4 border-t border-border pt-4">
                <p className="mb-2 text-sm text-muted">
                  Son dernier message n&apos;attend rien, un « merci » par exemple ? Le restaurant ne recevra rien.
                </p>
                <ActionForm
                  action={closeWithoutAnswerAction}
                  uneFois
                  submit="Classer sans répondre"
                  pending="Classement…"
                  buttonClass={buttonClass("secondary")}
                  hidden={{ id: r.id, seenMessage }}
                />
              </div>
            )}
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
