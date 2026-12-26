"use client";
/**
 * Formulaires d'un risque du DUERP, préparés à leur ouverture seulement : les 24 risques du modèle en écrivaient 24, avec
 * toutes leurs listes, dans une page que l'on vient d'abord lire (C06-115).
 */
import { ActionForm } from "@/components/ui/action-form";
import { LazyDetails } from "@/components/ui/lazy-details";
import { OpenedSince, useLoadedAt } from "@/components/ui/opened-since";
import { Input, Label, Select } from "@/components/ui/primitives";
import { ACTION_STATUSES, GRAVITY, HAZARDS, PROBABILITY } from "@/lib/compliance/duerp";
import type { getDuerp } from "@/lib/services/compliance/compliance-duerp";
import { archiveRiskAction, saveRiskAction } from "./actions";
import { opener, small } from "./styles";

const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";
const box = "rounded-xl border border-border bg-surface-2/60 p-4";

type Risk = Awaited<ReturnType<typeof getDuerp>>["units"][number]["risks"][number];

function RiskFields({ k, r }: { k: string; r?: Risk }) {
  return (
    <div className="grid gap-2 md:grid-cols-2 md:items-end">
      <div>
        <Label htmlFor={`g-${k}`} aide="À quel point une personne peut se blesser si l'accident arrive.">
          Gravité (évaluée par l&apos;établissement)
        </Label>
        <Select id={`g-${k}`} name="gravity" defaultValue={r?.gravity ? String(r.gravity) : ""}>
          <option value="">À évaluer</option>
          {GRAVITY.map((g, i) => (
            <option key={g} value={i + 1}>
              {i + 1} · {g}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor={`p-${k}`} aide="Est-ce que cet accident peut arriver souvent ou presque jamais ?">
          Probabilité
        </Label>
        <Select id={`p-${k}`} name="probability" defaultValue={r?.probability ? String(r.probability) : ""}>
          <option value="">À évaluer</option>
          {PROBABILITY.map((p, i) => (
            <option key={p} value={i + 1}>
              {i + 1} · {p}
            </option>
          ))}
        </Select>
      </div>
      <div className="xl:col-span-2">
        <Label htmlFor={`hz-${k}`} required>
          Famille de danger
        </Label>
        <Select id={`hz-${k}`} name="hazard" defaultValue={r?.hazard ?? "autre"}>
          {HAZARDS.map((h) => (
            <option key={h.code} value={h.code}>
              {h.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="xl:col-span-2">
        <Label htmlFor={`si-${k}`} required>
          Situation dangereuse
        </Label>
        <Input id={`si-${k}`} name="situation" maxLength={500} required defaultValue={r?.situation ?? ""} />
      </div>
      <div className="md:col-span-2">
        <Label htmlFor={`me-${k}`}>Mesures de prévention existantes</Label>
        <textarea
          id={`me-${k}`}
          name="existingMeasures"
          maxLength={1000}
          rows={2}
          className={area}
          defaultValue={r?.existingMeasures ?? ""}
        />
      </div>
      <div className="md:col-span-2">
        <Label htmlFor={`a-${k}`}>Action de prévention prévue</Label>
        <Input id={`a-${k}`} name="plannedAction" maxLength={1000} defaultValue={r?.plannedAction ?? ""} />
      </div>
      <div className="xl:col-span-2">
        <Label htmlFor={`o-${k}`}>Responsable</Label>
        <Input id={`o-${k}`} name="actionOwner" maxLength={120} defaultValue={r?.actionOwner ?? ""} />
      </div>
      <div className="grid grid-cols-2 gap-2 xl:col-span-2">
        <div>
          <Label htmlFor={`d-${k}`}>Échéance</Label>
          <Input id={`d-${k}`} name="actionDue" type="date" defaultValue={r?.actionDue ?? ""} />
        </div>
        <div>
          <Label htmlFor={`s-${k}`}>État</Label>
          <Select id={`s-${k}`} name="actionStatus" defaultValue={r?.actionStatus ?? ""}>
            <option value="">—</option>
            {ACTION_STATUSES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </div>
  );
}

export function RiskEdit({ r, unitId }: { r: Risk; unitId: string }) {
  const loadedAt = useLoadedAt(r);
  return (
    <LazyDetails
      className="mt-1"
      summary="Évaluer ou modifier"
      summaryLabel={`Évaluer ou modifier : ${r.situation}`}
      summaryClassName={opener}
    >
      {() => (
        <div className="mt-2 grid gap-3 lg:grid-cols-[1fr_auto] xl:grid-cols-1">
          <ActionForm action={saveRiskAction} hidden={{ id: r.id, unitId }} submit="Enregistrer" className={box}>
            <OpenedSince loadedAt={loadedAt} />
            <RiskFields k={r.id} r={r} />
          </ActionForm>
          <ActionForm
            action={archiveRiskAction}
            hidden={{ id: r.id }}
            submit="Retirer ce risque"
            buttonClass={small}
            confirm="Retirer ce risque du brouillon ? Les versions publiées restent intactes."
          />
        </div>
      )}
    </LazyDetails>
  );
}

export function RiskAdd({ unitId, unit }: { unitId: string; unit: string }) {
  return (
    <LazyDetails summary="Ajouter un risque" summaryLabel={`Ajouter un risque : ${unit}`} summaryClassName={opener}>
      {() => (
        <ActionForm action={saveRiskAction} hidden={{ unitId }} submit="Ajouter" reset className={`mt-2 ${box}`}>
          <RiskFields k={`new-${unitId}`} />
        </ActionForm>
      )}
    </LazyDetails>
  );
}
