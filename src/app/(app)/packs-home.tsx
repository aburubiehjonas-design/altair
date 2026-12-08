import Link from "next/link";
import { ArrowUpRight, Boxes, CalendarRange, Megaphone, ShieldCheck, type LucideIcon } from "lucide-react";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { PACKS, PACK_CODES, type PackCode } from "@/lib/modules/packs";
import { isCentralPurchasingPath } from "@/lib/purchasing/central";
import { Alert, Badge, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { saveModulePacksAction } from "./actions";
import type { ReactNode } from "react";

const PACK_ICON: Record<PackCode, LucideIcon> = { haccp: ShieldCheck, rh: CalendarRange, achats: Boxes, marketing: Megaphone };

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
      <div className="grid gap-4 lg:grid-cols-3" data-packs-home>
        {mine.map((p) => {
          const I = PACK_ICON[p.code];
          // Restaurants (v0.235) : sans les écrans réservés à l'administration ALTAIR (tableau de bord Achats, stock, factures).
          const links = p.shortcuts.filter((x) => hasPermission(ctx, x.permission) && (central || !isCentralPurchasingPath(x.href)));
          const main = links.find((x) => x.href === p.dashboard) ?? links[0];
          return (
            <Card key={p.code} className="flex flex-col" data-pack={p.code} style={{ "--tone": `var(--mod-${p.code})`, "--tone-soft": `var(--mod-${p.code}-soft)` } as React.CSSProperties}>
              <div className="mb-3 flex items-center gap-3">
                <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-[var(--tone-soft)] text-[var(--tone)]"><I className="h-5 w-5" /></span>
                <h2 className="text-[17px] font-bold tracking-[-0.02em] text-fg">{p.label}</h2>
              </div>
              <p className="mb-4 text-sm leading-snug text-muted">{p.pitch}</p>
              {links.length ? (
                <>
                  <ul className="mb-4 space-y-1">
                    {links.map((x) => (
                      <li key={x.href}>
                        <Link href={x.href} className="group flex items-center justify-between rounded-lg px-2 py-1.5 text-sm font-medium text-fg/80 hover:bg-surface-2 hover:text-fg">
                          {x.label}<ArrowUpRight aria-hidden className="h-4 w-4 text-muted opacity-0 transition-opacity group-hover:opacity-100" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {main && <Link href={main.href} className={buttonClass("primary", "sm") + " mt-auto"}>Ouvrir {p.label}</Link>}
                </>
              ) : <p className="mt-auto text-sm text-muted">Votre accès ne comprend aucun écran de ce module. Demandez-le à la direction.</p>}
            </Card>
          );
        })}
      </div>
      {canManage && (
        <Card className="mt-6" data-packs-settings>
          <CardTitle hint="Réservé à la direction">Modules de votre compte</CardTitle>
          <ActionForm action={saveModulePacksAction} submit="Enregistrer les modules" buttonClass={buttonClass("secondary", "sm")}>
            <div className="flex flex-wrap gap-3">
              {PACK_CODES.map((c) => {
                const p = PACKS.find((x) => x.code === c)!;
                return (
                  <label key={c} className="flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40">
                    <input type="checkbox" name="packs" value={c} defaultChecked={packs.includes(c)} className="accent-[var(--accent)]" />
                    {p.label}
                  </label>
                );
              })}
            </div>
            <p className="text-xs text-muted">Retirer un module le masque seulement : ses données sont gardées et reviennent si vous le cochez à nouveau.</p>
          </ActionForm>
          <p className="mt-3 text-xs text-muted"><Badge tone="neutral">Finance et pilotage</Badge> Résultat, bénéfice, trésorerie et tableaux de pilotage sont masqués pour l&apos;instant.</p>
        </Card>
      )}
    </>
  );
}
