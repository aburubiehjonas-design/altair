import { StagedRows } from "@/components/ui/staged-rows";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { BANK_CATEGORIES, RECURRENCES, bankCategoryLabel } from "@/lib/bank/rules";
import { listPlanItems } from "@/lib/services/finance/bank-tresorerie";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { archivePlanAction, planAction } from "../actions";

export const metadata: Metadata = { title: "Flux prévus" };
const day = (iso: string) => iso.split("-").reverse().join("/");
/** Sorties d'abord : ce sont presque toujours elles que l'on prévoit. */
const PLAN_GROUPS: { label: string; dirs: string[] }[] = [
  { label: "Sorties", dirs: ["out"] },
  { label: "Entrées", dirs: ["in"] },
  { label: "Sortie ou entrée", dirs: ["any"] },
];
const sel = "h-11 w-full rounded-btn border border-border px-3 text-sm text-fg lg:h-10";

export default async function PlanPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("bank.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const manage = hasPermission(s.ctx, "bank.manage");
  const items = await listPlanItems(s.ctx, est.id);
  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Flux prévus"
        actions={
          <EstablishmentPicker action="/banque/previsions" establishments={scope.establishments} selected={est.id} />
        }
        description="Les sorties et entrées que vous connaissez à l'avance (loyer, salaires, URSSAF, TVA, emprunt, subvention…) : elles entrent dans la prévision de trésorerie."
      />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[1fr_380px]">
        <Card className="min-w-0 p-0">
          {items.length ? (
            <ul className="divide-y divide-border">
              <StagedRows
                first={30}
                rows={items.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
                    <span className="min-w-0 grow basis-full sm:basis-0">
                      <span className="font-medium">{p.label}</span>
                      <span className="block text-xs text-muted">
                        {bankCategoryLabel(p.category)} · {RECURRENCES.find((r) => r.code === p.recurrence)?.label} à
                        partir du {day(p.startDate)}
                        {p.endDate ? ` jusqu'au ${day(p.endDate)}` : ""}
                      </span>
                    </span>
                    <span
                      className={`num font-semibold max-sm:grow ${Money.of(p.amount).isNegative() ? "" : "text-success"}`}
                    >
                      {formatEUR(Money.of(p.amount))}
                    </span>
                    {manage && (
                      <ActionForm
                        action={archivePlanAction}
                        hidden={{ id: p.id }}
                        submit="Retirer"
                        confirm="Retirer cette ligne ? Elle ne compte plus dans la prévision de trésorerie. Pour la remettre, il faudra la saisir à nouveau."
                        className="space-y-1 [&>button]:mb-0 [&>div:not(:empty)]:mt-2"
                        buttonClass="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-danger hover:bg-surface-2 px-3 text-xs"
                      />
                    )}
                  </li>
                ))}
              />
            </ul>
          ) : (
            <p className="p-4 text-sm text-muted">Aucun flux prévu.</p>
          )}
        </Card>
        {manage && (
          <Card>
            <h2 className="mb-3 text-lead font-semibold text-fg">Ajouter un flux</h2>
            <ActionForm
              action={planAction}
              hidden={{ establishmentId: est.id }}
              submit="Ajouter"
              reset
              buttonClass="inline-flex h-12 w-full items-center justify-center rounded-btn bg-accent font-semibold text-white shadow-accent hover:bg-accent-strong px-4 text-sm lg:h-10"
            >
              <div>
                <Label htmlFor="p-label" required>
                  Libellé
                </Label>
                <Input id="p-label" name="label" required maxLength={120} placeholder="Ex. Loyer" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="p-dir" required>
                    Sens
                  </Label>
                  <select id="p-dir" name="direction" className={sel}>
                    <option value="out">Sortie</option>
                    <option value="in">Entrée</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="p-amount" required>
                    Montant (€)
                  </Label>
                  <Input id="p-amount" name="amount" required inputMode="decimal" placeholder="2 500,00" />
                </div>
              </div>
              <div>
                <Label htmlFor="p-cat" required>
                  Catégorie
                </Label>
                <select id="p-cat" name="category" required defaultValue="" className={sel}>
                  <option value="" disabled>
                    Choisir…
                  </option>
                  {PLAN_GROUPS.map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {BANK_CATEGORIES.filter((c) => g.dirs.includes(c.dir)).map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="p-start" required>
                    Première date
                  </Label>
                  <Input id="p-start" name="startDate" type="date" required defaultValue={todayParis()} />
                </div>
                <div>
                  <Label htmlFor="p-rec" required>
                    Répétition
                  </Label>
                  <select id="p-rec" name="recurrence" defaultValue="monthly" className={sel}>
                    {RECURRENCES.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <Label htmlFor="p-end">Jusqu&apos;au (facultatif)</Label>
                <Input id="p-end" name="endDate" type="date" />
              </div>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
