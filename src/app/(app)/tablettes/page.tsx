import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Tablet } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/structure";
import { TABLET_MODE_LABEL, TABLET_SERVICES, canManageAnyTablet, listTablets } from "@/lib/services/tablets";
import { TABLET_MODULES, TABLET_MODULE_CODES, TABLET_PRESETS, type TabletModule } from "@/lib/tablets/modules";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { PairingForm } from "./pairing-form";
import { createTabletAction, renewTabletAction, revokeTabletAction, updateTabletAction } from "./actions";

export const metadata: Metadata = { title: "Tablettes" };

const when = (d: Date | null) => d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "jamais";
const input = "mt-1.5 h-10 w-full rounded-[10px] border border-border bg-field px-3 text-sm font-normal text-fg shadow-xs placeholder:text-muted";
const smallBtn = "h-8 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50";

function ModuleChecks({ allowed, checked, prefix }: { allowed: readonly TabletModule[]; checked: readonly TabletModule[]; prefix: string }) {
  return (
    <fieldset>
      <legend className="text-[13px] font-medium text-fg/90">Modules affichés</legend>
      <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
        {allowed.map((m) => (
          <label key={m} className="flex items-start gap-2 text-sm" title={TABLET_MODULES[m].hint} data-module-check={m}>
            <input type="checkbox" name="modules" value={m} defaultChecked={checked.includes(m)} id={`${prefix}-${m}`} className="mt-0.5 accent-[var(--accent)]" />
            <span>{TABLET_MODULES[m].label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function ServiceSelect({ value }: { value?: string | null }) {
  return (
    <label className="block text-[13px] font-medium text-fg/90">Service
      <select name="service" className={input} defaultValue={value ?? ""}>
        <option value="">Tous les services</option>
        {TABLET_SERVICES.map((t) => <option key={t} value={t}>{t}</option>)}
        {value && !(TABLET_SERVICES as readonly string[]).includes(value) && <option value={value}>{value}</option>}
      </select>
    </label>
  );
}

export default async function TabletsPage({ searchParams }: { searchParams: Promise<{ modele?: string }> }) {
  const s = await requirePage();
  if (!canManageAnyTablet(s.ctx)) redirect("/acces-refuse?permission=clock.manage");
  const { modele } = await searchParams;
  const preset = TABLET_PRESETS.find((p) => p.code === modele) ?? null;
  const allowed = TABLET_MODULE_CODES.filter((m) => hasPermission(s.ctx, TABLET_MODULES[m].manage));
  const presets = TABLET_PRESETS.filter((p) => p.modules.every((m) => allowed.includes(m)));
  const kiosk = hasPermission(s.ctx, "clock.manage");
  const [ests, list] = await Promise.all([listEstablishments(s.ctx), listTablets(s.ctx)]);
  const presetModules = preset ? preset.modules.filter((m) => allowed.includes(m)) : [];
  return (
    <>
      <PageHeader eyebrow="Administration" title="Tablettes"
        description="Tous les appareils du restaurant au même endroit. Une borne de pointage à l'entrée du personnel, et des tablettes de service (cuisine, bar, manager…) dont vous choisissez les modules. Chaque salarié s'y identifie avec son code et n'y voit que ce que ses propres droits permettent."
        actions={<Link href="/aide/applications" className="inline-flex h-9 items-center rounded-[10px] border border-border px-3 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg">Guide d&apos;installation et mode kiosque</Link>} />
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_1.2fr]">
        <Card>
          <CardTitle hint="Le code s'affiche ici : tapez-le sur la tablette dans les 15 minutes, ou scannez le QR code.">Ajouter une tablette</CardTitle>
          {!ests.length ? <p className="text-sm text-muted">Créez d&apos;abord un établissement.</p> : (
            <>
              {presets.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-2 text-xs" aria-label="Modèles de tablette">
                  <span className="self-center text-muted">Partir d&apos;un modèle :</span>
                  {presets.map((p) => <Link key={p.code} href={`/tablettes?modele=${p.code}`} aria-current={preset?.code === p.code ? "true" : undefined}
                    className={`rounded-full border px-3 py-1 font-semibold ${preset?.code === p.code ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface hover:bg-surface-2"}`}>{p.label}</Link>)}
                </div>
              )}
              <PairingForm key={preset?.code ?? "libre"} action={createTabletAction} submit="Créer le code d'appairage">
                <label className="block text-[13px] font-medium text-fg/90">Usage
                  <select name="mode" className={input} defaultValue={preset || !kiosk ? "modules" : "pointeuse"}>
                    {kiosk && <option value="pointeuse">{TABLET_MODE_LABEL.pointeuse} (arrivée, départ, pauses)</option>}
                    {allowed.length > 0 && <option value="modules">{TABLET_MODE_LABEL.modules} (modules au choix)</option>}
                  </select>
                </label>
                <label className="block text-[13px] font-medium text-fg/90">Établissement
                  <select name="establishmentId" className={input}>{ests.map((e) => <option key={e.e.id} value={e.e.id}>{e.e.name}</option>)}</select>
                </label>
                <label className="block text-[13px] font-medium text-fg/90">Nom de la tablette
                  <input name="name" required maxLength={60} defaultValue={preset?.label ?? ""} placeholder="Entrée du personnel, Cuisine, Bar…" className={input} />
                </label>
                <ServiceSelect value={preset?.service} />
                {allowed.length > 0 && <ModuleChecks allowed={allowed} checked={presetModules} prefix="new" />}
                <p className="text-xs text-muted">Les modules ne servent qu&apos;à la tablette de service. {kiosk && "Borne : à chaque pointage, photo automatique et signature au doigt, sans code. Visibles du responsable seulement dans l'émargement, effacées après 31 jours. Prévenez l'équipe."}</p>
              </PairingForm>
            </>
          )}
        </Card>
        <Card className="min-w-0">
          <CardTitle>Appareils en service</CardTitle>
          {!list.length ? <EmptyState title="Aucune tablette pour l'instant">Ajoutez la borne de pointage et une tablette par poste (cuisine, bar, manager) : chacune reçoit un code à taper une seule fois.</EmptyState> : (
            <ul className="divide-y divide-border">{list.map((t) => (
              <li key={t.id} className="space-y-2 py-3" data-tablet-row={t.mode}>
                <div className="flex flex-wrap items-center gap-2">
                  <Tablet className="h-4 w-4 text-muted" aria-hidden />
                  <span className="font-medium">{t.name}</span>
                  <Badge tone={t.mode === "modules" ? "info" : "neutral"}>{TABLET_MODE_LABEL[t.mode]}</Badge>
                  {!t.paired ? (t.waitingCode ? <Badge tone="warning">Code en attente</Badge> : <Badge tone="danger">Code expiré</Badge>)
                    : t.online ? <Badge tone="success">En ligne</Badge> : <Badge tone="neutral">Hors ligne</Badge>}
                  {t.operatorActive && <Badge tone="info">Salarié identifié</Badge>}
                </div>
                <p className="text-xs text-muted">
                  {t.establishmentName}{t.service ? ` · ${t.service}` : ""} · créée par {t.createdByName}{t.paired ? ` · dernière activité le ${when(t.lastSeenAt)}` : ""}
                </p>
                {t.mode === "modules" && <p className="text-xs">{t.modules.map((m) => TABLET_MODULES[m].label).join(" · ")}</p>}
                <div className="flex flex-wrap items-start gap-2">
                  <PairingForm action={renewTabletAction} hidden={{ id: t.id }} submit={t.paired ? "Réappairer (nouvelle tablette)" : "Nouveau code"} className="space-y-0" buttonClass={smallBtn} />
                  <ActionForm action={revokeTabletAction} hidden={{ id: t.id }} submit="Révoquer" confirm={`Révoquer « ${t.name} » ? Elle n'aura plus accès à ALTAIR, même si elle revient en ligne plus tard.`} className="space-y-0"
                    buttonClass="h-8 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger" />
                </div>
                {t.mode === "modules" && (
                  <details className="rounded-xl border border-border bg-surface-2/40 px-3 py-2">
                    <summary className="cursor-pointer text-xs font-semibold">Modifier le nom, le service ou les modules</summary>
                    <ActionForm action={updateTabletAction} hidden={{ id: t.id }} submit="Enregistrer" className="mt-2 space-y-3" buttonClass={smallBtn}>
                      <label className="block text-[13px] font-medium text-fg/90">Nom
                        <input name="name" required maxLength={60} defaultValue={t.name} className={input} />
                      </label>
                      <ServiceSelect value={t.service} />
                      <ModuleChecks allowed={allowed} checked={t.modules} prefix={t.id} />
                    </ActionForm>
                  </details>
                )}
              </li>
            ))}</ul>
          )}
        </Card>
      </div>
      <p className="mt-4 max-w-3xl text-xs leading-relaxed text-muted">
        Une tablette perdue ou volée : « Révoquer » coupe son accès immédiatement, et elle ne peut plus rien envoyer en revenant en ligne. Une tablette ne donne jamais plus de droits que le compte du salarié qui s&apos;y identifie. Si la personne qui a créé une tablette quitte l&apos;équipe ou perd le droit de gérer l&apos;un de ses modules, la tablette s&apos;arrête aussi : réappairez-la.
      </p>
    </>
  );
}
