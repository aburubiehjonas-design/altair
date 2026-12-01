import type { Metadata } from "next";
import Link from "next/link";
import { Tablet } from "lucide-react";
import { requireAnyPage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/structure";
import { TABLET_MANAGE_PERMISSION, TABLET_MODES, TABLET_MODE_LABEL, listTablets } from "@/lib/services/tablets";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { PairingForm } from "./pairing-form";
import { createTabletAction, renewTabletAction, revokeTabletAction, tabletPhotoAction, tabletSignatureAction } from "./actions";

export const metadata: Metadata = { title: "Tablettes de l'établissement" };

const when = (d: Date | null) => d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "jamais";
const input = "mt-1.5 h-10 w-full rounded-[10px] border border-border bg-field px-3 text-sm font-normal text-fg shadow-xs placeholder:text-muted";

export default async function TabletsPage() {
  const s = await requireAnyPage(["clock.manage", "haccp.manage"]);
  const modes = TABLET_MODES.filter((m) => hasPermission(s.ctx, TABLET_MANAGE_PERMISSION[m]));
  const [ests, list] = await Promise.all([listEstablishments(s.ctx), listTablets(s.ctx)]);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Équipe" title="Tablettes de l'établissement"
        description="Une borne de pointage à l'entrée du personnel et une tablette HACCP en cuisine, sans compte de gérant ouvert dessus. Chaque salarié s'y identifie avec son code PIN (le même pour pointer et pour l'HACCP)."
        actions={<Link href="/aide/applications" className="inline-flex h-9 items-center rounded-[10px] border border-border px-3 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg">Guide d&apos;installation</Link>} />
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_1.2fr]">
        <Card>
          <CardTitle hint="Le code s'affiche ici : tapez-le sur la tablette dans les 15 minutes.">Ajouter une tablette</CardTitle>
          {!ests.length ? <p className="text-sm text-muted">Créez d&apos;abord un établissement.</p> : (
            <PairingForm action={createTabletAction} submit="Créer le code d'appairage">
              <label className="block text-[13px] font-medium text-fg/90">Usage
                <select name="mode" className={input} defaultValue={modes[0]}>{modes.map((m) => <option key={m} value={m}>{TABLET_MODE_LABEL[m]}</option>)}</select>
              </label>
              <label className="block text-[13px] font-medium text-fg/90">Établissement
                <select name="establishmentId" className={input}>{ests.map((e) => <option key={e.e.id} value={e.e.id}>{e.e.name}</option>)}</select>
              </label>
              <label className="block text-[13px] font-medium text-fg/90">Nom de la tablette
                <input name="name" required maxLength={60} placeholder="Entrée du personnel, Cuisine…" className={input} />
              </label>
              {modes.includes("pointeuse") && <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="photo" value="1" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" />
                <span>Borne : prendre une photo au pointage <span className="block text-xs text-muted">Facultatif. Pour lever un doute (qui a pointé pour qui). Photos visibles du responsable seulement, effacées après 31 jours. Prévenez l&apos;équipe avant de l&apos;activer.</span></span></label>}
              {modes.includes("pointeuse") && <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="signature" value="1" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" />
                <span>Borne : faire signer au doigt à chaque pointage <span className="block text-xs text-muted">Facultatif. La signature apparaît dans l&apos;émargement, visible du responsable seulement, effacée après 31 jours.</span></span></label>}
            </PairingForm>
          )}
        </Card>
        <Card className="min-w-0">
          <CardTitle>Tablettes en service</CardTitle>
          {!list.length ? <EmptyState title="Aucune tablette pour l'instant">Ajoutez la borne de pointage et la tablette HACCP : chacune reçoit un code à taper une seule fois.</EmptyState> : (
            <ul className="divide-y divide-border">{list.map((t) => (
              <li key={t.id} className="space-y-2 py-3" data-tablet-row={t.mode}>
                <div className="flex flex-wrap items-center gap-2">
                  <Tablet className="h-4 w-4 text-muted" aria-hidden />
                  <span className="font-medium">{t.name}</span>
                  <Badge tone={t.mode === "haccp" ? "info" : "neutral"}>{TABLET_MODE_LABEL[t.mode]}</Badge>
                  {t.paired ? <Badge tone="success">Appairée</Badge> : t.waitingCode ? <Badge tone="warning">Code en attente</Badge> : <Badge tone="danger">Code expiré</Badge>}
                  {t.photoOnPunch && <Badge tone="neutral">Photo</Badge>}
                  {t.signatureOnPunch && <Badge tone="neutral">Signature</Badge>}
                </div>
                <p className="text-xs text-muted">{t.establishmentName} · créée par {t.createdByName}{t.paired ? ` · vue le ${when(t.lastSeenAt)}` : ""}</p>
                <div className="flex flex-wrap items-start gap-2">
                  <PairingForm action={renewTabletAction} hidden={{ id: t.id }} submit={t.paired ? "Réappairer (nouvelle tablette)" : "Nouveau code"} className="space-y-0"
                    buttonClass="h-8 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50" />
                  {t.mode === "pointeuse" && <ActionForm action={tabletPhotoAction} hidden={{ id: t.id, on: t.photoOnPunch ? "0" : "1" }} submit={t.photoOnPunch ? "Sans photo" : "Avec photo"} className="space-y-0"
                    buttonClass="h-8 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2" />}
                  {t.mode === "pointeuse" && <ActionForm action={tabletSignatureAction} hidden={{ id: t.id, on: t.signatureOnPunch ? "0" : "1" }} submit={t.signatureOnPunch ? "Sans signature" : "Avec signature"} className="space-y-0"
                    buttonClass="h-8 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2" />}
                  <ActionForm action={revokeTabletAction} hidden={{ id: t.id }} submit="Retirer" confirm={`Retirer « ${t.name} » ? Elle n'aura plus accès à ALTAIR.`} className="space-y-0"
                    buttonClass="h-8 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger" />
                </div>
              </li>
            ))}</ul>
          )}
        </Card>
      </div>
      <p className="mt-4 max-w-3xl text-xs leading-relaxed text-muted">Une tablette perdue ou volée : « Retirer » coupe son accès immédiatement. Si la personne qui a créé une tablette quitte l&apos;équipe ou perd ses droits, la tablette s&apos;arrête aussi : réappairez-la.</p>
    </>
  );
}
