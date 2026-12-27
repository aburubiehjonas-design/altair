/** Parties de la page HACCP › Contrôle qualité des plats (découpée au tour 121 de l'audit 360°, chantier 12). */
import { StagedRows } from "@/components/ui/staged-rows";
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { Img } from "@/components/ui/img";
import { VERDICT_LABEL, deltaText, weightVerdict } from "@/lib/quality/dish";
import { dishStats, dishTargets, listDishChecks } from "@/lib/services/compliance/dish-quality";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, Label, Select, tableClass } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { CancelForm } from "../cancel-form";
import { cancelDishCheckAction, recordDishCheckAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { PhoneMore } from "@/components/ui/phone-more";

type Checks = Awaited<ReturnType<typeof listDishChecks>>;
type Dishes = Awaited<ReturnType<typeof dishTargets>>;

const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";
const radio =
  "flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-btn border border-border px-3 py-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft";

/** Saisie au passe : poids, dressage, température, photo. */
export function ControlerAssiette({ est, dishes, today }: { est: string; dishes: Dishes; today: number }) {
  return (
    <Card className="min-w-0" id="controler">
      <CardTitle hint={`${pluriel(today, "contrôle")} aujourd'hui`}>Contrôler une assiette</CardTitle>
      <ActionForm
        uneFois
        action={recordDishCheckAction}
        hidden={{ establishmentId: est }}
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
          <legend className="mb-1.5 text-meta font-medium text-fg">Température de service conforme&nbsp;?</legend>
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
          <Label htmlFor="q-c">Remarque (obligatoire si le dressage ou la température ne va pas)</Label>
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
  );
}

/** Une ligne du tableau (fonction, pas composant : la mise en cartes lit de vrais tr et td). */
const lignePlat = (r: ReturnType<typeof dishStats>[number]) => (
  <tr key={r.recipeId}>
    <td className="font-medium">{r.recipeName}</td>
    <td data-label="Contrôles" className="num text-right">
      {r.count}
    </td>
    <td data-label="Conformes" className="num text-right">
      <Badge tone={r.conform === r.count ? "success" : r.conform * 10 >= r.count * 8 ? "warning" : "danger"}>
        {r.conform} / {r.count}
      </Badge>
    </td>
    <td data-label="Trop légères" className="num text-right">
      {r.light}
    </td>
    <td data-label="Trop lourdes" className="num text-right">
      {r.heavy}
    </td>
    <td data-label="Dressage à revoir" className="num text-right">
      {r.platingKo}
    </td>
    <td data-label="Température à revoir" className="num text-right">
      {r.temperatureKo}
    </td>
    <td data-label="Écart moyen" className="num text-right">
      {r.avgDeltaG === null ? "—" : `${r.avgDeltaG > 0 ? "+" : r.avgDeltaG < 0 ? "−" : ""}${Math.abs(r.avgDeltaG)} g`}
    </td>
  </tr>
);

/** Les plats les moins réguliers d'abord, sur 30 jours. */
export function RegulariteParPlat({ checks }: { checks: Checks }) {
  const stats = dishStats(checks);
  const active = checks.filter((c) => !c.cancelledAt);
  const cancelled = checks.length - active.length;
  return (
    <Card>
      <CardTitle
        hint={`${pluriel(active.length, "contrôle")} en 30 jours, ${pluriel(active.filter((c) => c.conform).length, "conforme")}${cancelled ? `, ${pluriel(cancelled, "annulé")}` : ""}. Les plats les moins réguliers d'abord.`}
      >
        Régularité par plat
      </CardTitle>
      {!stats.length ? (
        <EmptyState title="Aucun contrôle sur 30 jours">
          Dès le premier contrôle, ce tableau montre les assiettes trop légères, trop lourdes, mal dressées ou à la
          mauvaise température, plat par plat.
        </EmptyState>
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
                <th className="text-right">Dressage à revoir</th>
                <th className="text-right">Température à revoir</th>
                <th className="text-right">Écart moyen</th>
              </tr>
            </thead>
            <tbody>
              <StagedRows first={30} rows={stats.map(lignePlat)} />
            </tbody>
          </table>
          <MotsDuTableau
            mots={{
              "Trop légères": "Les assiettes plus légères que le poids prévu, au-delà de la marge acceptée.",
              "Trop lourdes": "Les assiettes plus lourdes que le poids prévu : ce sont des ingrédients donnés en trop.",
              "Dressage à revoir": "Les assiettes dont la présentation ne convenait pas.",
              "Température à revoir": "Les assiettes servies à une température non conforme.",
              "Écart moyen": "De combien l'assiette s'éloigne du poids prévu, en moyenne. « + » : trop lourde.",
            }}
          />
        </div>
      )}
    </Card>
  );
}

function ligneControle(c: Checks[number], canCancel: boolean) {
  const w = weightVerdict(c.weightG, c.targetWeightG, c.tolerancePct);
  return (
    <li
      key={c.id}
      className={`flex flex-wrap items-start justify-between gap-2 py-2 ${c.cancelledAt ? "ligne-annulee" : ""}`}
    >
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
          {w.deltaG !== null && w.verdict !== "conforme" ? ` : ${deltaText(w.deltaG, w.deltaPermille)}` : ""}
          {" · "}dressage {c.platingOk ? "conforme" : "non conforme"}
          {c.temperatureOk === false ? " · température non conforme" : ""}
        </p>
        {c.comment && <p className="text-xs text-muted">{c.comment}</p>}
        {c.cancelledAt && (
          <p className="mt-1 text-xs">
            <Badge>Annulé</Badge> {c.cancelReason}
          </p>
        )}
      </div>
      <div className="ml-auto flex items-center gap-2">
        {c.hasPhoto && (
          <a href={`/haccp/qualite/photo?id=${c.id}`} target="_blank" rel="noreferrer">
            <Img
              src={`/haccp/qualite/photo?id=${c.id}&taille=miniature`}
              alt={`Assiette ${c.recipeName}`}
              className="h-14 w-20 rounded-xl border border-border object-cover"
            />
          </a>
        )}
        <Badge tone={c.conform ? "success" : "danger"}>{c.conform ? "Conforme" : "Non conforme"}</Badge>
        {canCancel && !c.cancelledAt && (
          <CancelForm id={c.id} action={cancelDishCheckAction} quoi={`${c.recipeName}, ${fmtDateTime(c.checkedAt)}`} />
        )}
      </div>
    </li>
  );
}

/** Les 100 derniers contrôles, avec leur photo. */
export function DerniersControles({ checks, canCancel }: { checks: Checks; canCancel: boolean }) {
  return (
    <Card>
      <CardTitle hint={checks.length > 100 ? `les 100 derniers sur ${checks.length} en 30 jours` : "30 derniers jours"}>
        Derniers contrôles
      </CardTitle>
      {!checks.length ? (
        <EmptyState title="Aucun contrôle">Les assiettes contrôlées s&apos;affichent ici, avec leur photo.</EmptyState>
      ) : (
        <PhoneMore count={Math.min(checks.length, 100)} step={10} partout>
          <ul className="divide-y divide-border text-sm" data-testid="dish-checks">
            <StagedRows first={30} rows={checks.slice(0, 100).map((c) => ligneControle(c, canCancel))} />
          </ul>
        </PhoneMore>
      )}
    </Card>
  );
}
