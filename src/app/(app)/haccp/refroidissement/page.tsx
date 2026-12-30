import { ResultatVisible } from "@/components/haccp/resultat-visible";
import type { Metadata } from "next";
import Link from "next/link";
import { Download, Settings2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listCoolingMethods, listCoolings } from "@/lib/services/haccp/haccp-cooling";
import { productTempChoices } from "@/lib/services/haccp/haccp-trace-temperatures";
import {
  COOLING_METHODS,
  COOLING_RULE_SCOPE,
  COOLING_LIMIT,
  coolingMethodLabel,
  formatMinutes,
  suivisOublies,
} from "@/lib/haccp/cooling";
import { dangerExitText, degText, kgText } from "@/lib/haccp/cooling-text";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { StartCoolingForm, type MethodChoice } from "./cooling-forms";
import { SuiviEnCours } from "./suivi-en-cours";
import { RegistreRefroidissements } from "./registre";

export const metadata: Metadata = { title: "Refroidissement rapide" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function CoolingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"),
    canManage = hasPermission(s.ctx, "haccp.manage");
  const today = todayParis();
  const period = { from: minus(today, 30), to: today };
  const [running, rows, allMethods, products] = est
    ? await Promise.all([
        listCoolings(s.ctx, [est.id], period, { inProgressOnly: true }),
        listCoolings(s.ctx, [est.id], period),
        listCoolingMethods(s.ctx, est.id, { includeArchived: true }),
        canRecord ? productTempChoices(s.ctx) : [],
      ])
    : [[], [], [], []];
  const history = rows.filter((r) => r.row.status !== "en_cours" || r.row.cancelledAt);
  const fin = typeof sp.fin === "string" ? rows.find((r) => r.row.id === sp.fin && r.row.endAt)?.row : undefined;
  // Une méthode archivée ne se choisit plus, mais un suivi déjà commencé garde ses étapes et son rappel (C12-179).
  const methods = allMethods.filter((m) => !m.method.archivedAt);
  const methodById = new Map(allMethods.map((m) => [m.method.id, m.method]));
  const choices: MethodChoice[] = methods.length
    ? methods.map(({ method: m, equipmentName }) => ({
        id: m.id,
        name: m.name,
        method: m.method,
        targetTemp: m.targetTemp,
        maxQuantityKg: m.maxQuantityKg,
        container: m.container,
        hint: [
          equipmentName ?? coolingMethodLabel(m.method),
          m.maxQuantityKg ? `${kgText(m.maxQuantityKg)} kg max.` : null,
          `< ${degText(m.targetTemp)} °C en ${formatMinutes(m.maxMinutes)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      }))
    : COOLING_METHODS.map((m) => ({
        id: `type:${m.code}`,
        name: m.label,
        method: m.code,
        hint: m.hint,
        targetTemp: COOLING_LIMIT.targetTemp,
        maxQuantityKg: null,
        container: null,
      }));
  const q = est ? `?e=${est.id}` : "";
  const now = new Date();
  const { encours, oublies } = suivisOublies(running, now);
  const suivi = (r: (typeof running)[number]) => (
    <SuiviEnCours
      key={r.row.id}
      suivi={r}
      methode={r.row.coolingMethodId ? methodById.get(r.row.coolingMethodId) : undefined}
      {...{ q, now, canRecord, canManage }}
      estId={est!.id}
    />
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Refroidissement rapide"
        description={`De 63 °C à moins de 10 °C en 2 h au plus (${COOLING_RULE_SCOPE}). Départ, points intermédiaires et fin sont mesurés, avec l'heure exacte : la courbe est réelle, jamais supposée.`}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <EstablishmentPicker
              action="/haccp/refroidissement"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
            {est && (
              <a
                href={`/haccp/historique/export?${new URLSearchParams({ e: est.id, from: period.from, to: period.to, m: "refroidissement" })}`}
                className="inline-flex h-10 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                <Download className="h-4 w-4" aria-hidden />
                Export Excel
              </a>
            )}
            {canManage && est && (
              <Link
                href={`/haccp/refroidissement/methodes${q}`}
                className="inline-flex h-10 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                <Settings2 className="h-4 w-4" aria-hidden />
                Méthodes et volumes
              </Link>
            )}
          </div>
        }
      />
      {fin && (
        <ResultatVisible key={fin.id}>
          <Alert
            tone={fin.conform ? "success" : "warning"}
            title={`${fin.productLabel} : ${dangerExitText(fin)}, fin à ${fin.endTemp!.replace(".", ",")} °C. ${fin.conform ? "Conforme." : "Non conforme, action corrective enregistrée."}`}
          />
        </ResultatVisible>
      )}
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-6 lg:max-w-2xl">
            {encours.length > 0 && (
              <Card id="a-finir" className="min-w-0 scroll-mt-20 border-warning/50">
                <CardTitle hint="mesurez entre deux envois">En cours ({encours.length})</CardTitle>
                <ul className="space-y-4">{encours.map(suivi)}</ul>
              </Card>
            )}
            {canRecord && (
              <Card className="min-w-0">
                <CardTitle>Nouveau refroidissement</CardTitle>
                <StartCoolingForm establishmentId={est.id} methods={choices} products={products} />
                {!methods.length && canManage && (
                  <p className="mt-3 text-xs text-muted">
                    Astuce&nbsp;: réglez vos méthodes (cellule, bain glacé, paliers), le volume conseillé et le rappel
                    de mesure dans{" "}
                    <Link href={`/haccp/refroidissement/methodes${q}`} className="underline underline-offset-2">
                      Méthodes et volumes
                    </Link>
                    .
                  </p>
                )}
              </Card>
            )}
            {/* C01-241 : sous le formulaire, sinon un oubli de la veille repousse la saisie du jour. */}
            {oublies.length > 0 && (
              <Card
                id={encours.length ? undefined : "a-finir"}
                className="min-w-0 scroll-mt-20 border-danger/40"
                data-cooling-oublies
              >
                <CardTitle hint="commencés il y a plus d'un jour, jamais terminés">
                  À clôturer ({oublies.length})
                </CardTitle>
                <details open={oublies.length === 1}>
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">
                    Terminer ou annuler {oublies.length > 1 ? "ces suivis" : "ce suivi"}
                  </summary>
                  <ul className="mt-2 space-y-4">{oublies.map(suivi)}</ul>
                </details>
              </Card>
            )}
          </div>
          <RegistreRefroidissements history={history} q={q} p={sp.p} etablissement={est.id} />
        </div>
      )}
    </>
  );
}
