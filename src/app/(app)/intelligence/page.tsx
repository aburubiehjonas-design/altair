import type { Metadata } from "next";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, type Permission } from "@/lib/auth/permissions";
import {
  AssistantError,
  getAiSettings,
  getConversation,
  listConversations,
  toolLabel,
} from "@/lib/services/steering/assistant";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, PageHeader } from "@/components/ui/primitives";
import { askAction, deleteConversationAction } from "./actions";

export const metadata: Metadata = { title: "Assistant" };
/** Exemples de questions, chacune affichée seulement si le rôle peut voir les données de l'outil correspondant. */
const SUGGESTIONS: { q: string; perm?: Permission }[] = [
  { q: "Comment s'est passé le mois dernier par rapport au précédent ?" },
  { q: "Quelles alertes dois-je traiter aujourd'hui ?" },
  { q: "Combien de couverts réservés ce soir ?", perm: "reservations.view" },
  { q: "Où en sont mes devis ?", perm: "quotes.view" },
  { q: "Quels produits sont sous le stock minimum ?", perm: "stock.view" },
  { q: "Combien d'heures sont planifiées cette semaine ?", perm: "team.view" },
  { q: "Combien ai-je acheté ce mois-ci, et quelles commandes sont en retard ?", perm: "purchases.view" },
  { q: "Comment puis-je améliorer mon bénéfice ce mois-ci ?" },
  { q: "Où en suis-je par rapport à mon objectif du mois ?", perm: "finance.view" },
];
const area = "min-h-24 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm";
const send =
  "inline-flex h-11 items-center justify-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-5 text-sm font-semibold text-white disabled:opacity-50";

export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("ai.use");
  const sp = await searchParams;
  const cid = typeof sp.c === "string" ? sp.c : null;
  const [settings, convs, conv] = await Promise.all([
    getAiSettings(s.ctx),
    listConversations(s.ctx),
    cid
      ? getConversation(s.ctx, cid).catch((e) => {
          if (e instanceof AssistantError) return null;
          throw e;
        })
      : Promise.resolve(null),
  ]);
  const ready = settings.hasKey && settings.status === "connected";
  const admin = hasPermission(s.ctx, "connect.manage");
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Intelligence"
        title="Assistant"
        description="Posez vos questions en français : l'assistant répond à partir des chiffres d'ALTAIR que vous pouvez déjà consulter, sans rien modifier."
      />
      {!ready && (
        <div className="mb-4">
          <Alert tone="info" title="Assistant non activé">
            {s.org.isDemo ? (
              "Organisation de démonstration : l'assistant n'est pas relié à un service d'IA."
            ) : admin ? (
              <>
                Ajoutez une clé Anthropic dans les{" "}
                <Link href="/intelligence/reglages" className="font-medium text-accent underline underline-offset-2">
                  réglages de l&apos;assistant
                </Link>
                .
              </>
            ) : (
              "La direction doit ajouter une clé Anthropic dans les réglages de l'assistant."
            )}{" "}
            En attendant, les{" "}
            <Link href="/intelligence/recommandations" className="font-medium text-accent underline underline-offset-2">
              recommandations
            </Link>{" "}
            fonctionnent sans clé.
          </Alert>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
        <nav
          aria-label="Conversations"
          className="order-2 space-y-1 lg:order-1 lg:self-start lg:rounded-[var(--radius-card)] lg:border lg:border-border lg:bg-surface lg:p-3 lg:shadow-xs"
        >
          <Link
            href="/intelligence"
            className="mb-2 flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 last:mb-0"
          >
            Nouvelle conversation
          </Link>
          {convs.map((c) => (
            <Link
              key={c.id}
              href={`/intelligence?c=${c.id}`}
              aria-current={c.id === conv?.id ? "page" : undefined}
              className={`block truncate rounded-btn px-3 py-2 text-sm hover:bg-surface-2 ${c.id === conv?.id ? "bg-accent-soft" : ""}`}
            >
              {c.title}
            </Link>
          ))}
        </nav>
        <div className="order-1 min-w-0 space-y-4 lg:order-2">
          {conv ? (
            <div className="space-y-3" data-conversation>
              {conv.messages.map((m) =>
                m.role === "user" ? (
                  <div
                    key={m.id}
                    className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-accent-soft px-4 py-2 text-sm whitespace-pre-line"
                  >
                    {m.content}
                  </div>
                ) : (
                  <Card key={m.id} className="max-w-full text-sm" data-answer>
                    <div className="flex items-start gap-2">
                      <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
                      <p className="min-w-0 whitespace-pre-line">{m.content}</p>
                    </div>
                    {m.tools.length > 0 && (
                      <p className="mt-2 text-xs text-muted">
                        Sources ALTAIR : {[...new Set(m.tools.map((t) => toolLabel(t.name)))].join(", ")}
                      </p>
                    )}
                  </Card>
                ),
              )}
              <span id="fin" />
            </div>
          ) : (
            ready && (
              <div className="grid gap-2 sm:grid-cols-2">
                {SUGGESTIONS.filter((x) => !x.perm || hasPermission(s.ctx, x.perm)).map(({ q }) => (
                  <ActionForm
                    key={q}
                    action={askAction}
                    hidden={{ q }}
                    submit={q}
                    pending="L'assistant réfléchit…"
                    className="space-y-1"
                    buttonClass="h-auto min-h-11 w-full rounded-xl border border-border bg-surface px-3 py-2 text-left text-sm shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50"
                  />
                ))}
              </div>
            )
          )}
          {ready && (
            <ActionForm
              action={askAction}
              hidden={conv ? { c: conv.id } : undefined}
              submit="Envoyer"
              pending="L'assistant réfléchit… (jusqu'à une minute)"
              reset
              buttonClass={send}
            >
              <label htmlFor="ai-q" className="sr-only">
                Votre question
              </label>
              <textarea
                id="ai-q"
                name="q"
                required
                minLength={2}
                maxLength={2000}
                className={area}
                placeholder={conv ? "Une autre question…" : "Ex. Quel est mon coût nourriture ce mois-ci ?"}
              />
            </ActionForm>
          )}
          {conv && (
            <ActionForm
              action={deleteConversationAction}
              hidden={{ c: conv.id }}
              submit="Supprimer cette conversation"
              pending="…"
              confirm="Supprimer cette conversation ?"
              className="space-y-1"
              buttonClass="text-xs text-muted underline hover:text-danger"
            />
          )}
          <p className="rounded-[var(--radius-card)] border border-dashed border-border-strong bg-surface/60 px-4 py-3 text-xs leading-relaxed text-muted">
            Les réponses reprennent les calculs d&apos;ALTAIR (estimations, hors comptabilité officielle). Vos questions
            et les chiffres utiles sont transmis au service d&apos;IA d&apos;Anthropic pour répondre.
          </p>
        </div>
      </div>
    </>
  );
}
