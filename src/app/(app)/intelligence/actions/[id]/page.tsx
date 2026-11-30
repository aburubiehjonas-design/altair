import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { AiActionError, getAiAction, type NegotiationPayload } from "@/lib/services/ai-actions";
import { activeMailConfig } from "@/lib/services/mail";
import { AI_ACTION_STATUS_LABEL, type AiActionStatus } from "@/lib/intelligence/actions";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader, buttonClass } from "@/components/ui/primitives";
import { discardAiActionAction, markActionDoneAction, validateNegotiationAction } from "../../actions";

export const metadata: Metadata = { title: "Action à valider" };

const FIGURE_LABEL: Record<string, string> = { prix_avant: "Prix avant (€ HT)", prix_actuel: "Prix actuel (€ HT)", hausse_pct: "Hausse (%)", impact_annuel: "Impact annuel estimé (€ HT)", meilleure_offre: "Meilleure offre (€ HT)", base: "Base de comparaison", economie_12_mois: "Économie estimée sur 12 mois (€ HT)" };
const area = "min-h-72 w-full rounded-xl border border-border bg-surface-2 px-3 py-2 font-mono text-[13px] leading-relaxed";

export default async function AiActionPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("ai.use");
  const { id } = await params;
  const row = await getAiAction(s.ctx, id).catch((e) => { if (e instanceof AiActionError) return null; throw e; });
  if (!row) notFound();
  const p = row.payload as unknown as NegotiationPayload;
  const canDecide = hasPermission(s.ctx.role, "purchases.manage") && row.status === "pending";
  const mail = await activeMailConfig(s.ctx.organizationId);
  return (
    <>
      <PageHeader eyebrow="Actions à valider" title={row.title}
        description="E-mail préparé par ALTAIR à partir de vos factures et offres fournisseurs. Relisez-le, corrigez-le si besoin, puis validez." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={row.status === "pending" ? "warning" : row.status === "discarded" ? "neutral" : "success"}>{AI_ACTION_STATUS_LABEL[row.status as AiActionStatus]}</Badge>
        {row.sourceHref && <Link href={row.sourceHref} className="text-xs text-accent hover:underline">Voir les prix du produit</Link>}
        <Link href="/intelligence/actions" className="text-xs text-muted hover:underline">Toutes les actions</Link>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <Card>
          <CardTitle hint={`Fournisseur : ${p.supplierName}`}>E-mail</CardTitle>
          {canDecide ? (
            <>
              {!mail && <div className="mb-3"><Alert tone="info" title="Aucune boîte Gmail connectée">Connectez-la dans Connect pour envoyer depuis ALTAIR, ou copiez le texte dans votre messagerie puis cliquez sur « Envoyé hors ALTAIR ».</Alert></div>}
              {!p.to && <div className="mb-3"><Alert tone="warning" title="Adresse du fournisseur absente">Saisissez-la ci-dessous ; pensez aussi à la compléter sur la fiche du fournisseur.</Alert></div>}
              <ActionForm action={validateNegotiationAction} hidden={{ id: row.id }} submit="Valider et envoyer" pending="Envoi…" confirm="Envoyer cet e-mail au fournisseur ?">
                <div><Label htmlFor="a-to" required>Destinataire</Label><Input id="a-to" name="to" type="email" defaultValue={p.to} required /></div>
                <div><Label htmlFor="a-subject" required>Objet</Label><Input id="a-subject" name="subject" defaultValue={p.subject} required /></div>
                <div><Label htmlFor="a-text" required>Texte</Label><textarea id="a-text" name="text" defaultValue={p.text} className={area} required /></div>
              </ActionForm>
            </>
          ) : (
            <div className="space-y-2 text-sm">
              <p><span className="text-muted">À : </span>{p.to || "Donnée manquante"}</p>
              <p><span className="text-muted">Objet : </span>{p.subject}</p>
              <pre className="whitespace-pre-wrap rounded-xl border border-border bg-surface-2 p-3 font-sans text-sm" data-action-text>{p.text}</pre>
              {row.discardReason && <p className="text-muted">Écartée : {row.discardReason}</p>}
            </div>
          )}
        </Card>
        <div className="space-y-4">
          <Card>
            <CardTitle hint="Calculés par ALTAIR, estimations de gestion">Chiffres utilisés</CardTitle>
            <dl className="space-y-1 text-sm">
              {Object.entries(p.figures ?? {}).map(([k, v]) => <div key={k} className="flex justify-between gap-2"><dt className="text-muted">{FIGURE_LABEL[k] ?? k}</dt><dd className="num">{v === null ? "Donnée manquante" : v.replace(".", ",")}</dd></div>)}
            </dl>
          </Card>
          {canDecide && (
            <Card className="space-y-4">
              <ActionForm action={markActionDoneAction} hidden={{ id: row.id }} submit="Envoyé hors ALTAIR" pending="…" buttonClass={buttonClass("secondary", "sm")} />
              <ActionForm action={discardAiActionAction} hidden={{ id: row.id }} submit="Écarter" pending="…" buttonClass={buttonClass("secondary", "sm")}>
                <div><Label htmlFor="a-reason" required>Pourquoi ?</Label><Input id="a-reason" name="reason" required minLength={3} /></div>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
