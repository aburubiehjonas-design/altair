import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listReplyDrafts, listReplyTemplates } from "@/lib/services/marketing/mail-replies";
import { MAIL_CATEGORIES, mailCategoryLabel } from "@/lib/mail/classify";
import { REPLY_FIELDS, REPLY_PRESETS } from "@/lib/mail/replies";
import { activeMailConfig } from "@/lib/services/core/mail";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import {
  deleteTemplateAction,
  discardReplyAction,
  presetTemplateAction,
  saveTemplateAction,
  sendReplyAction,
} from "./actions";

export const metadata: Metadata = { title: "Réponses à relire" };
const btn =
  "inline-flex h-11 select-none items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-9";
const tab = "inline-flex h-11 items-center rounded-btn border px-3 text-meta lg:h-9";
const primary =
  "inline-flex h-11 select-none items-center justify-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none lg:h-9";
const area =
  "w-full rounded-btn border border-border px-3 py-2 text-base text-fg shadow-xs placeholder:text-muted lg:text-sm";
const when = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
const TABS = [
  ["a_valider", "À relire"],
  ["envoye", "Envoyées"],
  ["ecarte", "Écartées"],
] as const;
type Status = (typeof TABS)[number][0];

function TemplateFields({
  prefix,
  t,
}: {
  prefix: string;
  t?: { name: string; category: string; keyword: string | null; subject: string; body: string; active: boolean };
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Label htmlFor={`${prefix}-n`} required>
          Nom
        </Label>
        <Input
          id={`${prefix}-n`}
          name="name"
          required
          minLength={2}
          maxLength={80}
          defaultValue={t?.name ?? ""}
          placeholder="Ex. Demande de privatisation"
        />
      </div>
      <div className="min-w-0">
        <Label htmlFor={`${prefix}-c`}>Pour les e-mails classés</Label>
        <Select id={`${prefix}-c`} name="category" defaultValue={t?.category ?? "reservation"} className="w-full">
          {MAIL_CATEGORIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="min-w-0">
        <Label htmlFor={`${prefix}-k`}>Et contenant le mot (facultatif)</Label>
        <Input
          id={`${prefix}-k`}
          name="keyword"
          maxLength={60}
          defaultValue={t?.keyword ?? ""}
          placeholder="Ex. privatisation"
        />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor={`${prefix}-s`} required>
          Objet
        </Label>
        <Input id={`${prefix}-s`} name="subject" required maxLength={200} defaultValue={t?.subject ?? "Re: {objet}"} />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor={`${prefix}-b`} required>
          Texte
        </Label>
        <textarea
          id={`${prefix}-b`}
          name="body"
          required
          minLength={10}
          maxLength={5000}
          defaultValue={t?.body ?? "Bonjour {prenom},\n\n\n\nBien cordialement,\n{signature}"}
          className={`${area} min-h-40`}
        />
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2 lg:min-h-9">
        <input type="checkbox" name="active" defaultChecked={t?.active ?? true} className="h-4 w-4" />
        Actif (prépare des brouillons)
      </label>
    </div>
  );
}

/** MAIL-REPLY-001 à 003 : brouillons de réponse à relire, puis envoyer ou écarter ; modèles par catégorie. */
export default async function RepliesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("mail.view");
  const sp = await searchParams;
  const status: Status = TABS.some(([k]) => k === sp.statut) ? (sp.statut as Status) : "a_valider";
  const manage = hasPermission(s.ctx, "mail.manage");
  const [drafts, templates, cfg] = await Promise.all([
    listReplyDrafts(s.ctx, status),
    listReplyTemplates(s.ctx),
    activeMailConfig(s.ctx.organizationId),
  ]);
  const missingPresets = REPLY_PRESETS.filter((p) => !templates.some((t) => t.name === p.name));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Mail"
        title="Réponses à relire"
        description="Pour chaque e-mail reçu qui correspond à un de vos modèles (demande de réservation, facture, devis…), ALTAIR prépare un brouillon de réponse personnalisé. Rien ne part tant que vous n'avez pas relu et cliqué « Envoyer ». Les adresses automatiques (no-reply, newsletters) ne reçoivent jamais de réponse."
      />
      {!cfg && (
        <div className="mb-4">
          <Alert tone="warning" title="Boîte d'envoi non configurée">
            Les brouillons sont préparés, mais l&apos;envoi demande la boîte d&apos;envoi d&apos;ALTAIR (Équipe ›
            E-mails). Votre Gmail relié reste en lecture seule.
          </Alert>
        </div>
      )}
      <nav aria-label="Statut" className="mb-4 flex flex-wrap gap-1">
        {TABS.map(([k, label]) => (
          <Link
            key={k}
            href={`/boite-mail/reponses?statut=${k}`}
            aria-current={k === status ? "page" : undefined}
            className={`${tab} ${k === status ? "border-accent bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="min-w-0 space-y-4">
          {drafts.length === 0 ? (
            <EmptyState title={status === "a_valider" ? "Aucune réponse à relire" : "Rien ici"}>
              {templates.length
                ? "Les brouillons arrivent après chaque lecture de vos boîtes (toutes les 30 minutes)."
                : "Ajoutez un modèle à droite : les prochains e-mails de sa catégorie recevront un brouillon."}
            </EmptyState>
          ) : (
            drafts.map((x) => (
              <Card key={x.d.id} data-reply-draft>
                <div className="mb-3 min-w-0">
                  <p className="text-xs text-muted">
                    {when(x.receivedAt)} · {x.mailbox} · <Badge tone="neutral">{mailCategoryLabel(x.category)}</Badge>
                    {x.template ? ` · modèle « ${x.template} »` : ""}
                  </p>
                  <p className="mt-0.5 text-body font-semibold leading-snug text-fg">
                    <Link href={`/boite-mail/${x.d.messageId}`} className="hover:underline">
                      {x.originalSubject ?? "(sans objet)"}
                    </Link>
                  </p>
                  <p className="text-sm text-muted">
                    De {x.fromName ? `${x.fromName} <${x.fromEmail}>` : x.fromEmail} · {x.snippet}
                  </p>
                </div>
                {status === "a_valider" && manage ? (
                  <div className="space-y-2">
                    <ActionForm
                      action={sendReplyAction}
                      hidden={{ id: x.d.id }}
                      submit={`Envoyer à ${x.d.toEmail}`}
                      pending="Envoi…"
                      confirm={`Envoyer cette réponse à ${x.d.toEmail} ?`}
                      buttonClass={primary}
                    >
                      <div>
                        <Label htmlFor={`s-${x.d.id.slice(0, 8)}`} required>
                          Objet
                        </Label>
                        <Input
                          id={`s-${x.d.id.slice(0, 8)}`}
                          name="subject"
                          required
                          maxLength={200}
                          defaultValue={x.d.subject}
                        />
                      </div>
                      <div>
                        <Label htmlFor={`b-${x.d.id.slice(0, 8)}`} required>
                          Réponse (modifiable)
                        </Label>
                        <textarea
                          id={`b-${x.d.id.slice(0, 8)}`}
                          name="body"
                          required
                          maxLength={10000}
                          defaultValue={x.d.body}
                          className={`${area} min-h-48`}
                        />
                      </div>
                    </ActionForm>
                    <ActionForm
                      action={discardReplyAction}
                      hidden={{ id: x.d.id }}
                      submit="Écarter"
                      pending="…"
                      buttonClass={`${btn} text-danger`}
                      className="space-y-0"
                    />
                  </div>
                ) : (
                  <div className="rounded-xl bg-surface-2/60 p-4 text-sm">
                    <p className="font-medium text-fg">{x.d.subject}</p>
                    <p className="mt-1 whitespace-pre-line text-muted">{x.d.body}</p>
                    {x.d.decidedAt && (
                      <p className="mt-2 text-xs text-muted">
                        {x.d.status === "envoye" ? `Envoyée à ${x.d.toEmail}` : "Écartée"} le {when(x.d.decidedAt)}
                      </p>
                    )}
                  </div>
                )}
              </Card>
            ))
          )}
        </div>
        <div className="min-w-0 space-y-6" id="modeles">
          <Card className="space-y-3">
            <h2 className="text-body font-semibold leading-snug text-fg">Modèles de réponse ({templates.length})</h2>
            <p className="text-xs text-muted">
              Champs remplis tout seuls : {REPLY_FIELDS.map((f) => `{${f.key}}`).join(", ")}. Un seul brouillon par
              conversation ; seulement pour les e-mails des 7 derniers jours.
            </p>
            {templates.map((t) => (
              <details key={t.id} className="rounded-xl bg-surface-2/60 px-3 py-2.5" data-reply-template={t.name}>
                <summary className="cursor-pointer text-sm">
                  <span className="font-medium text-fg">{t.name}</span>{" "}
                  <span className="text-xs text-muted">
                    · {mailCategoryLabel(t.category)}
                    {t.keyword ? ` · « ${t.keyword} »` : ""}
                    {t.active ? "" : " · en pause"}
                  </span>
                </summary>
                {manage ? (
                  <div className="mt-3 space-y-2">
                    <ActionForm
                      action={saveTemplateAction}
                      hidden={{ id: t.id }}
                      submit="Enregistrer"
                      buttonClass={btn}
                    >
                      <TemplateFields prefix={`t-${t.id.slice(0, 8)}`} t={t} />
                    </ActionForm>
                    <ActionForm
                      action={deleteTemplateAction}
                      hidden={{ id: t.id }}
                      submit="Supprimer le modèle"
                      confirm="Supprimer ce modèle ? Les brouillons déjà préparés restent."
                      buttonClass={`${btn} text-danger`}
                      className="space-y-0"
                    />
                  </div>
                ) : (
                  <p className="mt-2 whitespace-pre-line text-sm text-muted">{t.body}</p>
                )}
              </details>
            ))}
            {manage && missingPresets.length > 0 && (
              <div className="space-y-2">
                <p className="text-meta font-medium text-fg/90">Modèles proposés (modifiables ensuite)</p>
                <div className="flex flex-wrap gap-2">
                  {missingPresets.map((p) => (
                    <ActionForm
                      key={p.code}
                      action={presetTemplateAction}
                      hidden={{ code: p.code }}
                      submit={`+ ${p.name}`}
                      buttonClass={btn}
                      className="space-y-0"
                    />
                  ))}
                </div>
              </div>
            )}
          </Card>
          {manage && (
            <Card>
              <h2 className="mb-4 text-body font-semibold leading-snug text-fg">Nouveau modèle</h2>
              <ActionForm action={saveTemplateAction} submit="Créer le modèle" reset buttonClass={primary}>
                <TemplateFields prefix="new" />
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
