import type { Metadata } from "next";
import Link from "next/link";
import { requestNow } from "@/lib/request-now";
import { requirePage } from "@/lib/auth/session";
import { formatOf, isTemplate, missingFields, parseContent, suggestCaption, templateLabel } from "@/lib/studio/rules";
import {
  SOCIAL_NETWORKS,
  isRenderFormat,
  nextSlot,
  parisDay,
  parisTime,
  parseHashtags,
  withHashtags,
} from "@/lib/social/rules";
import { getBrand, getVisual, listVisuals } from "@/lib/services/marketing/studio";
import { getSocialSettings } from "@/lib/services/marketing/social";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { scheduleAction } from "../actions";

export const metadata: Metadata = { title: "Programmer une publication" };
const area = "min-h-48 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm";

export default async function NewPostPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const visualId = typeof sp.visual === "string" ? sp.visual : null;
  const v = visualId ? await getVisual(s.ctx, visualId).catch(() => null) : null;
  if (!v) {
    const rows = await listVisuals(s.ctx, scope.establishmentIds);
    return (
      <>
        <PageHeader
          eyebrow="Réseaux sociaux"
          title="Visuel du Studio"
          description="Choisissez un visuel : carré, portrait ou Facebook pour le fil, story pour une story."
        />
        {visualId && (
          <div className="mb-4">
            <Alert tone="danger" title="Visuel introuvable." />
          </div>
        )}
        {rows.length === 0 ? (
          <EmptyState
            title="Aucun visuel dans le Studio"
            action={
              <Link href="/studio" className="text-sm text-accent hover:underline">
                Créer un visuel
              </Link>
            }
          >
            Les publications partent d&apos;un visuel du Studio, aux couleurs de votre établissement.
          </EmptyState>
        ) : (
          <Card className="p-0">
            <ul className="divide-y divide-border">
              {rows.map((r) => {
                const ok = isRenderFormat(r.format);
                return (
                  <li key={r.id}>
                    {ok ? (
                      <Link
                        href={`/reseaux-sociaux/nouveau?visual=${r.id}`}
                        className="flex flex-wrap items-center gap-2 px-4 py-3 hover:bg-surface-2"
                        data-pick-visual={r.title}
                      >
                        <Badge tone="info">{templateLabel(r.template)}</Badge>
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.title}</span>
                        <span className="text-xs text-muted">{formatOf(r.format).label}</span>
                      </Link>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-muted">
                        <Badge>{templateLabel(r.template)}</Badge>
                        <span className="min-w-0 flex-1 truncate text-sm">{r.title}</span>
                        <span className="text-xs">Format non publiable</span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </>
    );
  }
  const [brand, settings] = await Promise.all([
    getBrand(s.ctx, v.establishmentId),
    getSocialSettings(s.ctx, v.establishmentId),
  ]);
  const content = isTemplate(v.template) ? parseContent(v.template, v.content) : null;
  const missing = content ? missingFields(content, v.hasPhoto) : ["modèle inconnu"];
  const caption = withHashtags(
    v.caption?.trim() || (content ? suggestCaption(content, brand) : ""),
    parseHashtags(settings.hashtags),
  );
  const slot = nextSlot(new Date(requestNow().getTime() + 15 * 60_000), "11:00");
  const story = v.format === "story";
  return (
    <>
      <PageHeader
        eyebrow="Réseaux sociaux"
        title={`Programmer « ${v.title} »`}
        description={`${templateLabel(v.template)} · ${formatOf(v.format).label}`}
      />
      {!isRenderFormat(v.format) && (
        <div className="mb-4">
          <Alert tone="warning" title="Ce format ne se publie pas : changez-le dans le Studio." />
        </div>
      )}
      {missing.length > 0 && (
        <div className="mb-4">
          <Alert tone="warning" title={`Visuel incomplet : ${missing.join(", ")}.`}>
            <Link href={`/studio/${v.id}`} className="underline">
              Compléter dans le Studio
            </Link>
          </Alert>
        </div>
      )}
      <Card>
        <CardTitle hint="L'image est dessinée à partir du visuel au moment de l'enregistrement, aux couleurs de votre charte.">
          Publication
        </CardTitle>
        <ActionForm
          action={scheduleAction}
          hidden={{ visualId: v.id, kind: story ? "story" : "post", back: "/instagram" }}
          submit={story ? "Programmer la story" : "Programmer"}
          pending="Programmation…"
        >
          <fieldset>
            <legend className="mb-1.5 text-meta font-medium text-fg/90">Réseaux</legend>
            <div className="flex flex-wrap gap-4">
              {SOCIAL_NETWORKS.map((n) => (
                <label key={n.code} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="networks"
                    value={n.code}
                    defaultChecked={settings.networks.includes(n.code)}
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
              defaultValue={`${parisDay(slot)}T${parisTime(slot)}`}
            />
          </div>
          {story ? (
            <input type="hidden" name="caption" value="" />
          ) : (
            <div>
              <Label htmlFor="caption" required>
                Légende
              </Label>
              <textarea id="caption" name="caption" required maxLength={2200} defaultValue={caption} className={area} />
              <p className="text-xs text-muted">2 200 caractères et 30 hashtags au plus (limites d&apos;Instagram).</p>
            </div>
          )}
        </ActionForm>
      </Card>
    </>
  );
}
