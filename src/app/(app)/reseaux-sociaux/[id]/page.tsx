import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  EDITABLE_STATUSES,
  SOCIAL_NETWORKS,
  SOCIAL_STATUSES,
  frLongDay,
  networkLabel,
  parisDay,
  parisTime,
  type SocialStatus,
} from "@/lib/social/rules";
import { AWAITING_ACCESS, SocialError, getPost, postsNeedingImage, sourceText } from "@/lib/services/marketing/social";
import { formatOf } from "@/lib/studio/rules";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader } from "@/components/ui/primitives";
import { approvePostAction, cancelPostAction, retryPostAction, updatePostAction } from "../actions";
import { ImageRenderer } from "../image-renderer";

export const metadata: Metadata = { title: "Publication" };
const area = "min-h-48 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm";
const small =
  "inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export default async function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.view");
  const p = await getPost(s.ctx, (await params).id).catch((e) => {
    if (e instanceof SocialError) notFound();
    throw e;
  });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const editable = manage && EDITABLE_STATUSES.includes(p.status as SocialStatus);
  const st = SOCIAL_STATUSES[p.status as SocialStatus] ?? { label: p.status, tone: "neutral" as const };
  const pending =
    editable && !p.hasImage ? (await postsNeedingImage(s.ctx, [p.establishmentId])).filter((x) => x.id === p.id) : [];
  const today = todayParis();
  return (
    <>
      <PageHeader
        eyebrow={`Réseaux sociaux · ${sourceText(p.source)}`}
        title={p.visual?.title ?? "Publication"}
        description={`${frLongDay(parisDay(p.scheduledAt), today)} à ${parisTime(p.scheduledAt)} · ${p.networks.map(networkLabel).join(" + ")}`}
        actions={
          manage ? (
            <div className="flex flex-wrap gap-2">
              {p.status === "a_valider" && (
                <ActionForm
                  action={approvePostAction}
                  hidden={{ id: p.id }}
                  submit="Valider"
                  pending="Validation…"
                  buttonClass={small}
                  className="space-y-0"
                />
              )}
              {p.status === "echec" && (
                <ActionForm
                  action={retryPostAction}
                  hidden={{ id: p.id }}
                  submit="Nouvel essai"
                  pending="…"
                  buttonClass={small}
                  className="space-y-0"
                />
              )}
              {editable && (
                <ActionForm
                  action={cancelPostAction}
                  hidden={{ id: p.id }}
                  submit="Annuler la publication"
                  pending="…"
                  confirm="Annuler cette publication ?"
                  buttonClass={`${small} text-danger`}
                  className="space-y-0"
                />
              )}
            </div>
          ) : undefined
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge tone={st.tone}>{st.label}</Badge>
        {p.status === "planifie" && p.lastError === AWAITING_ACCESS && <Badge>en attente d&apos;accès Meta</Badge>}
      </div>
      {p.lastError && (
        <div className="mb-4">
          <Alert tone={p.status === "planifie" ? "warning" : "danger"} title={p.lastError} />
        </div>
      )}
      {manage && <ImageRenderer items={pending} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle hint={p.imageFormat ? `${formatOf(p.imageFormat).label}, dessinée depuis le Studio` : undefined}>
            Image
          </CardTitle>
          {p.hasImage ? (
            <Img
              src={`/reseaux-sociaux/image/${p.id}?v=${p.updatedAt.getTime()}`}
              alt={`Image de la publication ${p.visual?.title ?? ""}`}
              className="max-h-[60vh] w-auto rounded-lg"
              data-post-image
            />
          ) : (
            <p className="text-sm text-muted">
              Image pas encore préparée : elle se dessine automatiquement à l&apos;ouverture de cette page ou du
              calendrier par une personne qui peut modifier.
            </p>
          )}
          {p.visual && (
            <p className="mt-2 text-xs">
              <Link href={`/studio/${p.visual.id}`} className="text-accent hover:underline">
                Ouvrir le visuel dans le Studio
              </Link>
            </p>
          )}
          {p.publishedAt && (
            <div className="mt-3 space-y-1 text-sm">
              <p>Publiée le {stamp(p.publishedAt)}.</p>
              {Object.entries(p.external).map(([n, x]) => (
                <p key={n}>
                  {networkLabel(n)} :{" "}
                  {x.permalink ? (
                    <a
                      href={x.permalink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent hover:underline"
                    >
                      voir la publication
                    </a>
                  ) : (
                    "publiée"
                  )}
                </p>
              ))}
            </div>
          )}
        </Card>
        <Card>
          <CardTitle>Légende, réseaux et heure</CardTitle>
          {editable ? (
            <ActionForm action={updatePostAction} hidden={{ id: p.id }} submit="Enregistrer">
              <fieldset>
                <legend className="mb-1.5 text-meta font-medium text-fg/90">Réseaux</legend>
                <div className="flex flex-wrap gap-4">
                  {SOCIAL_NETWORKS.map((n) => (
                    <label key={n.code} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="networks"
                        value={n.code}
                        defaultChecked={p.networks.includes(n.code)}
                        className="h-5 w-5"
                      />
                      {n.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div>
                <Label htmlFor="scheduledAt" required>
                  Date et heure (heure de Paris)
                </Label>
                <Input
                  id="scheduledAt"
                  name="scheduledAt"
                  type="datetime-local"
                  required
                  defaultValue={`${parisDay(p.scheduledAt)}T${parisTime(p.scheduledAt)}`}
                />
              </div>
              <div>
                <Label htmlFor="caption" required>
                  Légende
                </Label>
                <textarea
                  id="caption"
                  name="caption"
                  required
                  maxLength={2200}
                  defaultValue={p.caption}
                  className={area}
                />
              </div>
            </ActionForm>
          ) : (
            <p className="whitespace-pre-wrap text-sm">{p.caption}</p>
          )}
        </Card>
      </div>
    </>
  );
}
