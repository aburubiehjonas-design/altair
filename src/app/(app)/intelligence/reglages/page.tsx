import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { getAiSettings } from "@/lib/services/steering/assistant";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, Input, Label, PageHeader } from "@/components/ui/primitives";
import { removeAiKeyAction, saveAiSettingsAction } from "../actions";

export const metadata: Metadata = { title: "Réglages de l'assistant" };

export default async function AiSettingsPage() {
  const s = await requirePage("connect.manage");
  const st = await getAiSettings(s.ctx);
  const tone = st.status === "connected" ? "success" : st.status === "error" ? "danger" : "neutral";
  const label = st.status === "connected" ? "Activé" : st.status === "error" ? "En erreur" : "Non activé";
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Intelligence"
        title="Réglages de l'assistant"
        description="L'assistant utilise Claude, le modèle d'Anthropic, payé à l'usage avec votre clé. ALTAIR bloque les questions quand le plafond du mois est atteint."
      />
      <div className="grid max-w-4xl gap-6 lg:grid-cols-2">
        <Card className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-body font-semibold text-fg">Clé Anthropic</h2>
            <Badge tone={tone}>{label}</Badge>
          </div>
          {st.lastError && <Alert tone="danger" title={st.lastError} />}
          <p className="text-sm">
            <span className="num font-semibold" data-ai-spent>
              {st.spentUsd.replace(".", ",")} $
            </span>{" "}
            dépensés ce mois-ci sur un plafond de {st.monthlyCapUsd.replace(".", ",")} $ (estimation au tarif public du
            modèle {st.model}).
          </p>
          {s.org.isDemo ? (
            <Alert tone="info" title="Organisation de démonstration : aucune clé ne s'ajoute ici." />
          ) : (
            <ActionForm
              action={saveAiSettingsAction}
              submit={st.hasKey ? "Enregistrer" : "Enregistrer et vérifier la clé"}
              pending="Vérification…"
              buttonClass="inline-flex h-11 items-center justify-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-5 text-sm font-semibold text-white disabled:opacity-50"
            >
              <div>
                <Label htmlFor="ai-key" required={!st.hasKey}>
                  {st.hasKey ? "Remplacer la clé (laisser vide pour la garder)" : "Clé (commence par sk-ant-)"}
                </Label>
                <Input
                  id="ai-key"
                  name="apiKey"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={st.hasKey ? "•••••••• (enregistrée, chiffrée)" : "sk-ant-…"}
                />
              </div>
              <div>
                <Label htmlFor="ai-cap" required>
                  Plafond mensuel (dollars)
                </Label>
                <Input
                  id="ai-cap"
                  name="cap"
                  inputMode="decimal"
                  defaultValue={st.monthlyCapUsd.replace(".", ",")}
                  required
                />
              </div>
            </ActionForm>
          )}
          {st.hasKey && (
            <ActionForm
              action={removeAiKeyAction}
              submit="Supprimer la clé"
              pending="…"
              confirm="Supprimer la clé ? L'assistant sera désactivé."
              className="space-y-1"
              buttonClass="h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-danger shadow-xs hover:border-danger hover:bg-surface-2 lg:h-9"
            />
          )}
        </Card>
        <Card className="space-y-2 text-sm">
          <h2 className="text-body font-semibold text-fg">Obtenir une clé</h2>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Créez un compte sur console.anthropic.com (adresse de l&apos;entreprise).</li>
            <li>
              Dans Billing, ajoutez un moyen de paiement et un petit crédit ; fixez aussi une limite de dépense
              mensuelle chez Anthropic.
            </li>
            <li>
              Dans API Keys, créez une clé nommée « ALTAIR » et collez-la ici. Ne l&apos;envoyez jamais par e-mail ou
              par message.
            </li>
          </ol>
          <p className="text-muted">
            L&apos;assistant ne lit que ce que la personne qui pose la question peut déjà voir, et ne peut rien
            modifier. Une question coûte en général quelques centimes.
          </p>
        </Card>
      </div>
    </>
  );
}
