import { serviceDay } from "@/lib/haccp/service-time";
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { sansFicheTechnique } from "@/lib/haccp/hors-pack";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { hasPermission } from "@/lib/auth/permissions";
import { DEFAULT_TOLERANCE_PCT, VERDICT_LABEL, deltaText, weightVerdict } from "@/lib/quality/dish";
import { dishStats, dishTargets, listDishChecks } from "@/lib/services/compliance/dish-quality";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import {
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  tableClass,
} from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { recordDishCheckAction, setDishTargetAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Contrôle qualité des plats" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";
const radio =
  "flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-btn border border-border px-3 py-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft";
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

export default async function QualitePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"),
    canTarget = hasPermission(s.ctx, "recipes.manage");
  const today = todayParis();
  const from = minus(today, 29);
  const [dishes, checks] = est
    ? await Promise.all([dishTargets(s.ctx), listDishChecks(s.ctx, est.id, from, today)])
    : [[], []];
  const stats = dishStats(checks);
  const todayChecks = checks.filter((c) => serviceDay(c.checkedAt) === serviceDay(new Date()));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Contrôle qualité des plats"
        description={`Au passe : pesez l'assiette, jugez le dressage, prenez une photo. ALTAIR compare au poids de la fiche technique (tolérance de ${DEFAULT_TOLERANCE_PCT} % par défaut) et suit chaque plat sur 30 jours.`}
        actions={
          <EstablishmentPicker action="/haccp/qualite" establishments={scope.establishments} selected={est?.id ?? ""} />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : !dishes.length ? (
        <EmptyState
          title="Aucune fiche technique"
          action={
            canTarget && !pathHidden("/menus", viewOf(s.org!)) ? (
              <Link href="/menus" className="text-sm text-accent hover:underline">
                Créer les fiches techniques
              </Link>
            ) : undefined
          }
        >
          {sansFicheTechnique(viewOf(s.org!), !s.tablet && hasPermission(s.ctx, "recipes.manage"))}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-6">
            {canRecord && (
              <Card className="min-w-0" id="controler">
                <CardTitle hint={`${pluriel(todayChecks.length, "contrôle")} aujourd'hui`}>
                  Contrôler une assiette
                </CardTitle>
                <ActionForm
                  uneFois
                  action={recordDishCheckAction}
                  hidden={{ establishmentId: est.id }}
                  submit="Enregistrer le contrôle"
                  reset
                >
                  <div>
                    <Label htmlFor="q-r" required>
                      Plat
                    </Label>
                    <Select id="q-r" name="recipeId" required className="h-12 text-base">
                      <option value="">Choisir…</option>
                      {dishes.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                          {d.portionWeightG ? ` (${d.portionWeightG} g)` : ""}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="q-w">Poids pesé (g)</Label>
                    <Input
                      id="q-w"
                      name="weightG"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={20000}
                      className="h-12 text-lg"
                      placeholder="Ex. 320"
                    />
                  </div>
                  <fieldset>
                    <legend className="mb-1.5 text-meta font-medium text-fg">
                      Dressage conforme&nbsp;? <span className="text-danger">*</span>
                    </legend>
                    <div className="flex gap-2">
                      <label className={radio}>
                        <input type="radio" name="platingOk" value="oui" required defaultChecked /> Oui
                      </label>
                      <label className={radio}>
                        <input type="radio" name="platingOk" value="non" /> Non
                      </label>
                    </div>
                  </fieldset>
                  <fieldset>
                    <legend className="mb-1.5 text-meta font-medium text-fg">
                      Température de service conforme&nbsp;?
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      <label className={radio}>
                        <input type="radio" name="temperatureOk" value="oui" /> Oui
                      </label>
                      <label className={radio}>
                        <input type="radio" name="temperatureOk" value="non" /> Non
                      </label>
                      <label className={radio}>
                        <input type="radio" name="temperatureOk" value="" defaultChecked /> Non contrôlée
                      </label>
                    </div>
                  </fieldset>
                  <div>
                    <Label htmlFor="q-c">Remarque (obligatoire si le dressage ne va pas)</Label>
                    <textarea
                      id="q-c"
                      name="comment"
                      rows={2}
                      maxLength={1000}
                      className={area}
                      placeholder="Ex. sauce débordante, garniture manquante"
                    />
                  </div>
                  <div>
                    <Label htmlFor="q-p">Photo de l&apos;assiette</Label>
                    <PhoneFileInput
                      id="q-p"
                      name="photo"
                      accept="image/jpeg,image/png,image/webp"
                      capture="environment"
                      required={false}
                      title="Prendre l'assiette en photo"
                      hint="Facultatif"
                    />
                  </div>
                </ActionForm>
              </Card>
            )}
            {canTarget && (
              <Card className="min-w-0">
                <CardTitle hint="Poids d'une portion servie, tolérance et dressage attendu">Cibles par plat</CardTitle>
                <ul className="divide-y divide-border text-sm">
                  {dishes.map((d) => (
                    <li key={d.id} className="py-2">
                      <details>
                        <summary className="flex cursor-pointer flex-wrap justify-between gap-2">
                          <span className="font-medium">{d.name}</span>
                          <span className="text-xs text-muted">
                            {d.portionWeightG
                              ? `${d.portionWeightG} g ± ${d.tolerancePct ?? DEFAULT_TOLERANCE_PCT} %`
                              : "Pas de poids cible"}
                          </span>
                        </summary>
                        <ActionForm
                          action={setDishTargetAction}
                          hidden={{ recipeId: d.id }}
                          submit="Enregistrer"
                          buttonClass={small}
                          className="mt-2 space-y-2"
                        >
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <Label htmlFor={`t-w-${d.id}`}>Poids (g)</Label>
                              <Input
                                id={`t-w-${d.id}`}
                                name="portionWeightG"
                                type="number"
                                min={1}
                                max={20000}
                                defaultValue={d.portionWeightG ?? ""}
                              />
                            </div>
                            <div>
                              <Label htmlFor={`t-t-${d.id}`}>Tolérance (%)</Label>
                              <Input
                                id={`t-t-${d.id}`}
                                name="tolerancePct"
                                type="number"
                                min={1}
                                max={50}
                                placeholder={String(DEFAULT_TOLERANCE_PCT)}
                                defaultValue={d.tolerancePct ?? ""}
                              />
                            </div>
                          </div>
                          <div>
                            <Label htmlFor={`t-p-${d.id}`}>Dressage attendu</Label>
                            <Input
                              id={`t-p-${d.id}`}
                              name="platingStandard"
                              maxLength={500}
                              defaultValue={d.platingStandard ?? ""}
                              placeholder="Ex. assiette creuse, viande à gauche, sauce à part"
                            />
                          </div>
                        </ActionForm>
                      </details>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
          <div className="min-w-0 space-y-6">
            <Card>
              <CardTitle hint="30 derniers jours, les plats les moins réguliers d'abord">Régularité par plat</CardTitle>
              {!stats.length ? (
                <EmptyState title="Aucun contrôle sur 30 jours">Rien pour l&apos;instant.</EmptyState>
              ) : (
                <div className="overflow-x-auto">
                  <table data-cartes className={tableClass} data-testid="dish-stats">
                    <thead>
                      <tr>
                        <th>Plat</th>
                        <th className="text-right">Contrôles</th>
                        <th className="text-right">Conformes</th>
                        <th className="text-right">Trop légères</th>
                        <th className="text-right">Trop lourdes</th>
                        <th className="text-right">Dressage KO</th>
                        <th className="text-right">Écart moyen</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.map((r) => (
                        <tr key={r.recipeId}>
                          <td>{r.recipeName}</td>
                          <td data-label="Contrôles" className="num text-right">
                            {r.count}
                          </td>
                          <td data-label="Conformes" className="num text-right">
                            <Badge
                              tone={
                                r.conform === r.count ? "success" : r.conform * 10 >= r.count * 8 ? "warning" : "danger"
                              }
                            >
                              {r.conform} / {r.count}
                            </Badge>
                          </td>
                          <td data-label="Trop légères" className="num text-right">
                            {r.light}
                          </td>
                          <td data-label="Trop lourdes" className="num text-right">
                            {r.heavy}
                          </td>
                          <td data-label="Dressage KO" className="num text-right">
                            {r.platingKo}
                          </td>
                          <td data-label="Écart moyen" className="num text-right">
                            {r.avgDeltaG === null
                              ? "—"
                              : `${r.avgDeltaG > 0 ? "+" : r.avgDeltaG < 0 ? "−" : ""}${Math.abs(r.avgDeltaG)} g`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <MotsDuTableau
                    mots={{
                      "Trop légères": "Les assiettes plus légères que le poids prévu, au-delà de la marge acceptée.",
                      "Trop lourdes":
                        "Les assiettes plus lourdes que le poids prévu : ce sont des ingrédients donnés en trop.",
                      "Dressage KO": "Les assiettes dont la présentation ne convenait pas.",
                      "Écart moyen": "De combien l'assiette s'éloigne du poids prévu, en moyenne. « + » : trop lourde.",
                    }}
                  />
                </div>
              )}
            </Card>
            <Card>
              <CardTitle
                hint={checks.length > 100 ? `les 100 derniers sur ${checks.length} en 30 jours` : "30 derniers jours"}
              >
                Derniers contrôles
              </CardTitle>
              {!checks.length ? (
                <EmptyState title="Aucun contrôle">Rien pour l&apos;instant.</EmptyState>
              ) : (
                <ul className="divide-y divide-border text-sm" data-testid="dish-checks">
                  {checks.slice(0, 100).map((c) => {
                    const w = weightVerdict(c.weightG, c.targetWeightG, c.tolerancePct);
                    return (
                      <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <p className="font-medium">
                            {c.recipeName}{" "}
                            <span className="text-xs font-normal text-muted">
                              · {fmtDateTime(c.checkedAt)} · {c.by}
                            </span>
                          </p>
                          <p className="text-xs">
                            {c.weightG ? `${c.weightG} g${c.targetWeightG ? ` pour ${c.targetWeightG} g` : ""} · ` : ""}
                            {VERDICT_LABEL[w.verdict]}
                            {w.deltaG !== null && w.verdict !== "conforme"
                              ? ` (${deltaText(w.deltaG, w.deltaPermille)})`
                              : ""}
                            {" · "}dressage {c.platingOk ? "conforme" : "non conforme"}
                            {c.temperatureOk === false ? " · température non conforme" : ""}
                          </p>
                          {c.comment && <p className="text-xs text-muted">{c.comment}</p>}
                        </div>
                        <div className="flex items-center gap-2">
                          {c.hasPhoto && (
                            <a href={`/haccp/qualite/photo?id=${c.id}`} target="_blank" rel="noreferrer">
                              <Img
                                src={`/haccp/qualite/photo?id=${c.id}`}
                                alt={`Assiette ${c.recipeName}`}
                                className="h-14 w-20 rounded-xl border border-border object-cover"
                              />
                            </a>
                          )}
                          <Badge tone={c.conform ? "success" : "danger"}>
                            {c.conform ? "Conforme" : "Non conforme"}
                          </Badge>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
