import Link from "next/link";
import { ArrowRight, Boxes, CalendarRange, Check, ChevronRight, Lock, LineChart, Megaphone, ShieldCheck, type LucideIcon } from "lucide-react";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { PACKS, PACK_CODES, type PackCode } from "@/lib/modules/packs";
import { isCentralPurchasingPath } from "@/lib/purchasing/central";
import { Alert, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { saveModulePacksAction } from "./actions";
import type { ReactNode } from "react";

const PACK_ICON: Record<PackCode, LucideIcon> = { haccp: ShieldCheck, rh: CalendarRange, achats: Boxes, marketing: Megaphone, finance: LineChart };
/** Couleur du module (jetons --mod-* de globals.css), transmise aux enfants par variables CSS. */
const toneStyle = (c: PackCode) => ({ "--tone": `var(--mod-${c})`, "--tone-soft": `var(--mod-${c}-soft)` }) as React.CSSProperties;

/**
 * Accueil quand le côté Finance et Pilotage est masqué (v0.194) : un bloc par pack choisi, avec son tableau de bord
 * et ses écrans du quotidien, seulement ceux que la personne a le droit d'ouvrir. La direction choisit ses packs ici.
 */
export function PacksHome({ ctx, orgName, packs, hiddenNotice, startCard, central = true }: { ctx: AccessContext; orgName: string; packs: readonly PackCode[]; hiddenNotice: boolean; startCard?: ReactNode; central?: boolean }) {
  const mine = PACKS.filter((p) => packs.includes(p.code));
  const canManage = hasPermission(ctx, "structure.manage");
  return (
    <>
      <PageHeader eyebrow={orgName} title="Mes modules" description="Chaque module a son logiciel et son tableau de bord. Ouvrez celui dont vous avez besoin." />
      {hiddenNotice && <div className="mb-6"><Alert tone="info" title="Cette page n'est pas disponible pour l'instant.">Elle fait partie d&apos;un module qui n&apos;est pas activé sur ce compte.</Alert></div>}
      {startCard}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-packs-home>
        {mine.map((p) => {
          const I = PACK_ICON[p.code];
          // Restaurants (v0.235) : sans les écrans réservés à l'administration ALTAIR (tableau de bord Achats, stock, factures).
          const links = p.shortcuts.filter((x) => hasPermission(ctx, x.permission) && (central || !isCentralPurchasingPath(x.href)));
          const main = links.find((x) => x.href === p.dashboard) ?? links[0];
          return (
            // Visuel v0.368 : carte épurée, un filet et une pastille à la couleur du module, liens en lignes séparées, bouton en bas.
            <section key={p.code} data-pack={p.code} style={toneStyle(p.code)}
              className="group/pack relative flex min-w-0 flex-col overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-xs transition-shadow hover:shadow-card">
              <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-[var(--tone)]" />
              <div className="flex flex-1 flex-col p-5 pt-6">
                <div className="mb-3 flex items-center gap-3">
                  <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-[var(--tone-soft)] text-[var(--tone)]"><I className="h-[22px] w-[22px]" /></span>
                  <div className="min-w-0">
                    <h2 className="truncate text-[17px] font-bold leading-tight tracking-[-0.02em] text-fg">{p.label}</h2>
                    <p className="mt-0.5 text-xs font-medium text-muted">{links.length} écran{links.length > 1 ? "s" : ""}</p>
                  </div>
                </div>
                <p className="mb-4 line-clamp-3 text-[13px] leading-relaxed text-muted" title={p.pitch}>{p.pitch}</p>
                {links.length ? (
                  <>
                    <ul className="mb-5 divide-y divide-border/70 border-y border-border/70">
                      {links.map((x) => (
                        <li key={x.href}>
                          <Link href={x.href} className="group/link -mx-2 flex items-center gap-2.5 rounded-lg px-2 py-2.5 text-sm font-medium text-fg/85 hover:bg-[var(--tone-soft)] hover:text-fg">
                            <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--tone)] opacity-60 group-hover/link:opacity-100" />
                            <span className="min-w-0 flex-1 truncate">{x.label}</span>
                            <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted/70 transition-transform group-hover/link:translate-x-0.5 group-hover/link:text-[var(--tone)]" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                    {main && (
                      <Link href={main.href} className={buttonClass("primary", "md") + " mt-auto w-full gap-2"}>
                        Ouvrir {p.label}<ArrowRight aria-hidden className="h-4 w-4" />
                      </Link>
                    )}
                  </>
                ) : <p className="mt-auto rounded-xl bg-surface-2 p-3 text-sm text-muted">Votre accès ne comprend aucun écran de ce module. Demandez-le à la direction.</p>}
              </div>
            </section>
          );
        })}
      </div>
      {canManage && (
        <Card className="mt-8" data-packs-settings>
          <CardTitle hint="Réservé à la direction. Cochez les modules à afficher sur ce compte.">Modules de votre compte</CardTitle>
          <ActionForm action={saveModulePacksAction} submit="Enregistrer les modules" buttonClass={buttonClass("primary", "md")}
            className="flex flex-wrap items-center gap-x-4 gap-y-3 space-y-0 [&>div:last-child]:basis-full">
            <div className="grid w-full basis-full gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {PACK_CODES.map((c) => {
                const p = PACKS.find((x) => x.code === c)!;
                const I = PACK_ICON[c];
                return (
                  <label key={c} style={toneStyle(c)}
                    className="group/opt flex cursor-pointer items-center gap-3 rounded-2xl border border-border bg-surface p-3 transition-colors hover:border-[var(--tone)] has-[:checked]:border-[var(--tone)] has-[:checked]:bg-[var(--tone-soft)]/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--tone)] has-[:focus-visible]:ring-offset-2">
                    <input type="checkbox" name="packs" value={c} defaultChecked={packs.includes(c)} className="peer sr-only" />
                    <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--tone-soft)] text-[var(--tone)]"><I className="h-[18px] w-[18px]" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-fg">{p.label}</span>
                      <span className="block text-xs text-muted group-has-[:checked]/opt:hidden">Masqué</span>
                      <span className="hidden text-xs font-medium text-[var(--tone)] group-has-[:checked]/opt:block">Affiché</span>
                    </span>
                    <span aria-hidden className="grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 border-border text-white peer-checked:border-[var(--tone)] peer-checked:bg-[var(--tone)]">
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="min-w-0 flex-1 basis-64 text-xs leading-relaxed text-muted">Retirer un module le masque seulement : ses données sont gardées et reviennent si vous le cochez à nouveau.</p>
          </ActionForm>
          <p className="mt-3 flex items-start gap-2 border-t border-border pt-4 text-xs leading-relaxed text-muted">
            <Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span><span className="font-semibold text-fg/80">Finance et pilotage</span> : résultat, bénéfice, trésorerie et tableaux de pilotage sont masqués pour l&apos;instant.</span>
          </p>
        </Card>
      )}
    </>
  );
}
