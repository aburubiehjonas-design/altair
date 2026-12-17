import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { listTemplates } from "@/lib/services/core/notification-center";
import { TEMPLATE_VARS, channelLabel, renderFor } from "@/lib/notify/catalog";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, Input, Label, PageHeader } from "@/components/ui/primitives";
import { resetTemplateAction, saveTemplateAction } from "../actions";

export const metadata: Metadata = { title: "Modèles de notification" };

const SAMPLE = {
  prenom: "Camille",
  titre: "Planning publié : semaine du 07/12",
  message: "35 h prévues.",
  lien: "https://…/moi?date=2026-12-07",
  organisation: "Votre restaurant",
  expediteur: "L'équipe",
};

export default async function TemplatesPage() {
  const s = await requirePage("members.manage");
  const list = await listTemplates(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="Organisation"
        title="Modèles de notification"
        description="Le texte des e-mails, push et SMS. Sans modification, le texte par défaut part."
      />
      <Card className="p-0">
        <ul className="divide-y divide-border">
          {list.map((c) => (
            <li key={c.code} data-template-row={c.code}>
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-surface-2/60 [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{c.label}</span>
                  {c.channels.some((t) => t.custom) && <Badge tone="accent">Personnalisé</Badge>}
                  <span className="text-xs font-semibold text-accent group-open:hidden">Modifier</span>
                  <span className="hidden text-xs font-semibold text-muted group-open:inline">Fermer</span>
                </summary>
                <div className="grid gap-4 border-t border-border bg-surface-2/40 p-4 lg:grid-cols-3">
                  {c.channels.map((t) => {
                    const preview = renderFor(t.channel, t, SAMPLE);
                    return (
                      <div key={t.channel} className="space-y-3 rounded-xl border border-border bg-surface p-4">
                        <p className="flex items-center gap-2 text-sm font-semibold text-fg">
                          {channelLabel(t.channel)}{" "}
                          {t.custom ? <Badge tone="accent">Personnalisé</Badge> : <Badge>Par défaut</Badge>}
                        </p>
                        <ActionForm
                          action={saveTemplateAction}
                          hidden={{ category: c.code, channel: t.channel }}
                          submit="Enregistrer"
                          className="space-y-2"
                        >
                          {t.limits.subject > 0 && (
                            <div>
                              <Label htmlFor={`s-${c.code}-${t.channel}`}>
                                {t.channel === "email" ? "Objet" : "Titre"}
                              </Label>
                              <Input
                                id={`s-${c.code}-${t.channel}`}
                                name="subject"
                                defaultValue={t.subject}
                                maxLength={t.limits.subject}
                              />
                            </div>
                          )}
                          <div>
                            <Label htmlFor={`b-${c.code}-${t.channel}`}>Texte ({t.limits.body} car. max)</Label>
                            <textarea
                              id={`b-${c.code}-${t.channel}`}
                              name="body"
                              defaultValue={t.body}
                              maxLength={t.limits.body}
                              rows={t.channel === "email" ? 6 : 3}
                              className="w-full rounded-btn border border-border px-3 py-2 text-sm text-fg shadow-xs"
                            />
                          </div>
                        </ActionForm>
                        {t.custom && (
                          <ActionForm
                            action={resetTemplateAction}
                            hidden={{ category: c.code, channel: t.channel }}
                            submit="Texte par défaut"
                            pending="…"
                            buttonClass="text-xs text-muted underline hover:text-fg"
                            className="space-y-1"
                          />
                        )}
                        <details className="text-xs text-muted">
                          <summary className="cursor-pointer">Aperçu</summary>
                          {preview.subject && <p className="mt-1 font-medium text-fg">{preview.subject}</p>}
                          <pre className="mt-1 whitespace-pre-wrap font-sans">{preview.body}</pre>
                        </details>
                      </div>
                    );
                  })}
                  <details className="text-xs text-muted lg:col-span-3">
                    <summary className="cursor-pointer">Variables</summary>
                    <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      {TEMPLATE_VARS.map((v) => (
                        <li key={v.code}>
                          <code className="text-fg">{`{{${v.code}}}`}</code> {v.label.toLowerCase()}
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>
              </details>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
