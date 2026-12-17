import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import {
  AiActionError,
  canDecideKind,
  getAiAction,
  type NegotiationPayload,
  type PriceChangePayload,
} from "@/lib/services/steering/ai-actions";
import { activeMailConfig } from "@/lib/services/core/mail";
import { AI_ACTION_STATUS_LABEL, type AiActionStatus } from "@/lib/intelligence/actions";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader, buttonClass } from "@/components/ui/primitives";
import {
  applyPriceChangeAction,
  discardAiActionAction,
  markActionDoneAction,
  validateNegotiationAction,
} from "../../actions";

export const metadata: Metadata = { title: "Action à valider" };

const FIGURE_LABEL: Record<string, string> = {
  prix_avant: "Prix avant (€ HT)",
  prix_actuel: "Prix actuel (€ HT)",
  hausse_pct: "Hausse (%)",
  impact_annuel: "Impact annuel estimé (€ HT)",
  meilleure_offre: "Meilleure offre (€ HT)",
  base: "Base de comparaison",
  economie_12_mois: "Économie estimée sur 12 mois (€ HT)",
};
const area =
  "min-h-72 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs font-mono text-meta leading-relaxed";

export default async function AiActionPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("ai.use");
  const { id } = await params;
  const row = await getAiAction(s.ctx, id).catch((e) => {
    if (e instanceof AiActionError) return null;
    throw e;
  });
  if (!row) notFound();
  const canDecide = canDecideKind(s.ctx, row.kind) && row.status === "pending";
  if (row.kind === "price_change") return <PriceChange row={row} canDecide={canDecide} />;
  const p = row.payload as unknown as NegotiationPayload;
  const mail = await activeMailConfig(s.ctx.organizationId);
  return (
    <>
      <PageHeader
        eyebrow="Actions à valider"
        title={row.title}
        description="E-mail préparé par ALTAIR à partir de vos factures et offres fournisseurs. Relisez-le, corrigez-le si besoin, puis validez."
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={row.status === "pending" ? "warning" : row.status === "discarded" ? "neutral" : "success"}>
          {AI_ACTION_STATUS_LABEL[row.status as AiActionStatus]}
        </Badge>
        {row.sourceHref && (
          <Link href={row.sourceHref} className="text-xs text-accent hover:underline">
            Voir les prix du produit
          </Link>
        )}
        <Link href="/intelligence/actions" className="text-xs text-muted hover:underline">
          Toutes les actions
        </Link>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <Card>
          <CardTitle hint={`Fournisseur : ${p.supplierName}`}>E-mail</CardTitle>
          {canDecide ? (
            <>
              {!mail && (
                <div className="mb-3">
                  <Alert tone="info" title="Aucune boîte Gmail connectée">
                    Connectez-la dans Connect pour envoyer depuis ALTAIR, ou copiez le texte dans votre messagerie puis
                    cliquez sur « Envoyé hors ALTAIR ».
                  </Alert>
                </div>
              )}
              {!p.to && (
                <div className="mb-3">
                  <Alert tone="warning" title="Adresse du fournisseur absente">
                    Saisissez-la ci-dessous ; pensez aussi à la compléter sur la fiche du fournisseur.
                  </Alert>
                </div>
              )}
              <ActionForm
                action={validateNegotiationAction}
                hidden={{ id: row.id }}
                submit="Valider et envoyer"
                pending="Envoi…"
                confirm="Envoyer cet e-mail au fournisseur ?"
              >
                <div>
                  <Label htmlFor="a-to" required>
                    Destinataire
                  </Label>
                  <Input id="a-to" name="to" type="email" defaultValue={p.to} required />
                </div>
                <div>
                  <Label htmlFor="a-subject" required>
                    Objet
                  </Label>
                  <Input id="a-subject" name="subject" defaultValue={p.subject} required />
                </div>
                <div>
                  <Label htmlFor="a-text" required>
                    Texte
                  </Label>
                  <textarea id="a-text" name="text" defaultValue={p.text} className={area} required />
                </div>
              </ActionForm>
            </>
          ) : (
            <div className="space-y-2 text-sm">
              <p>
                <span className="text-muted">À : </span>
                {p.to || "Donnée manquante"}
              </p>
              <p>
                <span className="text-muted">Objet : </span>
                {p.subject}
              </p>
              <pre
                className="whitespace-pre-wrap rounded-xl border border-border bg-surface-2/60 p-4 font-sans text-sm"
                data-action-text
              >
                {p.text}
              </pre>
              {row.discardReason && <p className="text-muted">Écartée : {row.discardReason}</p>}
            </div>
          )}
        </Card>
        <div className="space-y-4">
          <Card>
            <CardTitle hint="Calculés par ALTAIR, estimations de gestion">Chiffres utilisés</CardTitle>
            <dl className="space-y-1 text-sm">
              {Object.entries(p.figures ?? {}).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2">
                  <dt className="text-muted">{FIGURE_LABEL[k] ?? k}</dt>
                  <dd className="num">{v === null ? "Donnée manquante" : v.replace(".", ",")}</dd>
                </div>
              ))}
            </dl>
          </Card>
          {canDecide && (
            <Card className="space-y-4">
              <ActionForm
                action={markActionDoneAction}
                hidden={{ id: row.id }}
                submit="Envoyé hors ALTAIR"
                pending="…"
                buttonClass={buttonClass("secondary", "sm")}
              />
              <ActionForm
                action={discardAiActionAction}
                hidden={{ id: row.id }}
                submit="Écarter"
                pending="…"
                buttonClass={buttonClass("secondary", "sm")}
              >
                <div>
                  <Label htmlFor="a-reason" required>
                    Pourquoi ?
                  </Label>
                  <Input id="a-reason" name="reason" required minLength={3} />
                </div>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

const eur = (v: string | null | undefined) => (v ? `${v.replace(".", ",")} €` : "Donnée manquante");
const fr = (iso: string) => iso.split("-").reverse().join("/");

function PriceChange({ row, canDecide }: { row: Awaited<ReturnType<typeof getAiAction>>; canDecide: boolean }) {
  const p = row.payload as unknown as PriceChangePayload & { appliedPriceTtc?: string };
  const lines: [string, string][] = [
    ["Vendus sur la période", `${p.quantity} (du ${fr(p.periodFrom)} au ${fr(p.periodTo)})`],
    ["Prix moyen encaissé", `${eur(p.averagePriceHt)} HT`],
    ["Coût matière", `${eur(p.unitCost)} HT`],
    ["Marge moyenne du groupe", `${eur(p.groupMargin)} HT`],
    ["Prix moyen visé", `${eur(p.targetPriceHt)} HT`],
    ["Prix actuel de la fiche", `${eur(p.currentPriceTtc)} TTC`],
    ["Prix proposé", `${eur(p.proposedPriceTtc)} TTC`],
  ];
  return (
    <>
      <PageHeader
        eyebrow="Actions à valider"
        title={row.title}
        description="Prix proposé par ALTAIR pour un plat très vendu mais peu rentable : il rejoint la marge moyenne de son groupe, arrondi aux 10 centimes supérieurs. Estimation de gestion, à volume constant."
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={row.status === "pending" ? "warning" : row.status === "discarded" ? "neutral" : "success"}>
          {AI_ACTION_STATUS_LABEL[row.status as AiActionStatus]}
        </Badge>
        {row.sourceHref && (
          <Link href={row.sourceHref} className="text-xs text-accent hover:underline">
            Ouvrir la fiche technique
          </Link>
        )}
        <Link href="/intelligence/actions" className="text-xs text-muted hover:underline">
          Toutes les actions
        </Link>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <Card>
          <CardTitle hint={`Produit vendu : ${p.matchLabel}`}>{p.recipeName}</CardTitle>
          <dl className="mb-4 space-y-1 text-sm" data-price-change>
            {lines.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2">
                <dt className="text-muted">{k}</dt>
                <dd className="num">{v}</dd>
              </div>
            ))}
          </dl>
          {canDecide ? (
            <ActionForm
              action={applyPriceChangeAction}
              hidden={{ id: row.id }}
              submit="Appliquer à la fiche"
              pending="Application…"
              confirm="Changer le prix de vente de la fiche technique ?"
            >
              <div>
                <Label htmlFor="a-price" required>
                  Nouveau prix TTC (€)
                </Label>
                <Input
                  id="a-price"
                  name="price"
                  inputMode="decimal"
                  defaultValue={p.proposedPriceTtc.replace(".", ",")}
                  required
                />
              </div>
              <Alert tone="info" title="La caisse n'est pas modifiée">
                ALTAIR met à jour la fiche technique (coûts, marges, alertes). Changez aussi le prix dans Cashpad pour
                qu&apos;il s&apos;applique aux ventes.
              </Alert>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted">
              {p.appliedPriceTtc
                ? `Prix appliqué : ${eur(p.appliedPriceTtc)} TTC.`
                : row.discardReason
                  ? `Écartée : ${row.discardReason}`
                  : AI_ACTION_STATUS_LABEL[row.status as AiActionStatus]}
            </p>
          )}
        </Card>
        {canDecide && (
          <Card className="space-y-4">
            <ActionForm
              action={markActionDoneAction}
              hidden={{ id: row.id }}
              submit="Traité hors ALTAIR"
              pending="…"
              buttonClass={buttonClass("secondary", "sm")}
            />
            <ActionForm
              action={discardAiActionAction}
              hidden={{ id: row.id }}
              submit="Écarter"
              pending="…"
              buttonClass={buttonClass("secondary", "sm")}
            >
              <div>
                <Label htmlFor="a-reason" required>
                  Pourquoi ?
                </Label>
                <Input id="a-reason" name="reason" required minLength={3} />
              </div>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
