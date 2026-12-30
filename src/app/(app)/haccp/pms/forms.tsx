"use client";
import { useActionGardee } from "@/components/ui/action-gardee";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { KeptSelect } from "@/components/ui/kept-select";
import { ChampsLus } from "@/components/ui/champs-lus";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useActionState, useRef, useState } from "react";
import { Alert, Badge } from "@/components/ui/primitives";
import { CCP_QUESTIONS, CCP_QUESTIONS_SHORT, decideCcp, type CcpClass } from "@/lib/haccp/ccp-tree";
import {
  savePmsCcpAction,
  savePmsFamiliesAction,
  savePmsSettingsAction,
  validatePmsAction,
  type PmsFormState,
} from "./actions";

const idle: PmsFormState = { status: "idle", message: null };
const input = "h-12 w-full rounded-btn border border-border bg-field px-3 text-base text-fg";
const area = "w-full rounded-btn border border-border bg-field px-3 py-2 text-base text-fg";
type Settings = {
  responsibleName: string | null;
  onSite: boolean | null;
  takeaway: boolean | null;
  delivery: boolean | null;
  waterSource: string | null;
  waterNote: string | null;
  wasteNote: string | null;
};
const tri = (v: boolean | null) => (v === null ? "" : v ? "oui" : "non");

function YesNo({ name, label, value }: { name: string; label: string; value: boolean | null }) {
  return (
    <label className="block text-meta font-medium text-fg">
      {label}
      <KeptSelect name={name} defaultValue={tri(value)} className={`${input} mt-1.5 font-normal`}>
        <option value="">Non renseigné</option>
        <option value="oui">Oui</option>
        <option value="non">Non</option>
      </KeptSelect>
    </label>
  );
}

/** Ce qu'ALTAIR ne peut pas deviner : responsable du plan, activité, eau, déchets. */
export function PmsSettingsForm({
  establishmentId,
  settings,
  waterSources,
}: {
  establishmentId: string;
  settings: Settings;
  waterSources: readonly { code: string; label: string }[];
}) {
  // Premier réglage complet : le volet se referme, sa réponse partait avec lui (tour 107).
  const vu = useRef<HTMLDivElement>(null);
  const [s, action, pending] = useActionGardee(savePmsSettingsAction, undefined, vu);
  return (
    <form action={action} className="space-y-4" data-testid="pms-settings">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input
        type="hidden"
        name={CHAMPS_LUS}
        value={champsLus({
          ...settings,
          onSite: tri(settings.onSite),
          takeaway: tri(settings.takeaway),
          delivery: tri(settings.delivery),
        })}
      />
      <label className="block text-meta font-medium text-fg">
        Responsable du plan (nom et fonction)
        <input
          name="responsibleName"
          maxLength={120}
          defaultValue={settings.responsibleName ?? ""}
          placeholder="Ex. chef de cuisine"
          className={`${input} mt-1.5 font-normal`}
        />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-1">
        <YesNo name="onSite" label="Repas sur place" value={settings.onSite} />
        <YesNo name="takeaway" label="Vente à emporter" value={settings.takeaway} />
        <YesNo name="delivery" label="Livraison" value={settings.delivery} />
      </div>
      <label className="block text-meta font-medium text-fg">
        Origine de l&apos;eau
        <KeptSelect
          name="waterSource"
          defaultValue={settings.waterSource ?? ""}
          className={`${input} mt-1.5 font-normal`}
        >
          <option value="">Non renseignée</option>
          {waterSources.map((w) => (
            <option key={w.code} value={w.code}>
              {w.label}
            </option>
          ))}
        </KeptSelect>
      </label>
      <label className="block text-meta font-medium text-fg">
        Précision sur l&apos;eau (facultatif)
        <input
          name="waterNote"
          maxLength={300}
          defaultValue={settings.waterNote ?? ""}
          placeholder="Ex. adoucisseur entretenu par…"
          className={`${input} mt-1.5 font-normal`}
        />
      </label>
      <label className="block text-meta font-medium text-fg">
        Déchets
        <textarea
          name="wasteNote"
          maxLength={600}
          rows={3}
          defaultValue={settings.wasteNote ?? ""}
          placeholder="Ex. poubelles à pédale, local poubelles en cour, collecte de la ville chaque soir, huiles usagées reprises par un collecteur."
          className={`${area} mt-1.5 font-normal`}
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="h-12 w-full rounded-xl border border-border bg-surface text-base font-semibold text-fg hover:border-accent disabled:opacity-50"
      >
        {pending ? "Enregistrement…" : "Enregistrer"}
      </button>
      <div aria-live="polite" ref={vu}>
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}

/** Le responsable valide le plan tel qu'il est affiché. */
export function PmsValidateButton({
  establishmentId,
  empreinte,
  label,
}: {
  establishmentId: string;
  /** Empreinte du plan affiché : un plan changé entre-temps par un collègue n'est pas validé sans avoir été relu (C01-289). */
  empreinte: string;
  label: string;
}) {
  const [s, action, pending] = useActionState(sansCoupure(validatePmsAction, { uneFois: true }), idle);
  return (
    <form action={action} data-testid="pms-validate">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="empreinte" value={empreinte} />
      <button
        type="submit"
        disabled={pending}
        className="h-12 w-full rounded-xl bg-accent px-4 text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
      >
        {pending ? "Validation…" : label}
      </button>
      <div aria-live="polite" className="mt-2">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}

function Feedback({ s }: { s: PmsFormState }) {
  return (
    <div aria-live="polite">
      {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
    </div>
  );
}
const saveBtn =
  "h-12 w-full rounded-xl border border-border bg-surface text-base font-semibold text-fg hover:border-accent disabled:opacity-50";

/** HX-06 : familles de production de l'établissement (cases à cocher ; aucune = déduites des réglages). */
export function PmsFamiliesForm({
  establishmentId,
  families,
  selected,
}: {
  establishmentId: string;
  families: readonly { code: string; label: string }[];
  selected: readonly string[];
}) {
  const [s, action, pending] = useActionState(sansCoupure(savePmsFamiliesAction), idle);
  return (
    <form action={action} className="space-y-3" data-testid="pms-families">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <ChampsLus valeurs={{ family: selected.join(",") }} reponse={s} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {families.map((f) => (
          <label key={f.code} className="flex min-h-12 items-center gap-3 rounded-xl border border-border px-3 text-sm">
            <input
              type="checkbox"
              name="family"
              value={f.code}
              defaultChecked={selected.includes(f.code)}
              className="size-5"
            />
            {f.label}
          </label>
        ))}
      </div>
      <button type="submit" disabled={pending} className={saveBtn}>
        {pending ? "Enregistrement…" : "Enregistrer les familles"}
      </button>
      <Feedback s={s} />
    </form>
  );
}

const CLS_TONE: Record<CcpClass, "danger" | "warning" | "neutral"> = { CCP: "danger", PRPo: "warning", BPH: "neutral" };

/** HX-06 : arbre de décision d'une famille, 4 cases par étape (cochée = oui), classement mis à jour à chaque clic. */
export function PmsCcpForm({
  establishmentId,
  family,
  steps,
}: {
  establishmentId: string;
  family: string;
  steps: { step: string; label: string; answers: boolean[] }[];
}) {
  const [s, action, pending] = useActionState(sansCoupure(savePmsCcpAction), idle);
  const [answers, setAnswers] = useState(() => Object.fromEntries(steps.map((x) => [x.step, x.answers])));
  return (
    <form action={action} className="space-y-3" data-testid={`pms-ccp-${family}`}>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="family" value={family} />
      <ChampsLus
        valeurs={Object.fromEntries(steps.flatMap((x) => x.answers.map((v, i) => [`${x.step}.${i}`, v ? "on" : ""])))}
        reponse={s}
      />
      {/* C01-272 : au téléphone, les questions écrites en tête de colonne poussaient « Résultat » hors de l'écran. */}
      <p className="text-xs text-muted sm:hidden">{CCP_QUESTIONS_SHORT.map((q, i) => `Q${i + 1} ${q}`).join(" · ")}</p>
      <div className="overflow-x-auto">
        <table data-arbre className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-2 pr-2">Étape</th>
              {CCP_QUESTIONS_SHORT.map((q, i) => (
                <th key={q} className="px-1 py-2 text-center" title={CCP_QUESTIONS[i]}>
                  Q{i + 1}
                  <span className="block font-normal max-sm:hidden">{q}</span>
                </th>
              ))}
              <th className="py-2 pl-2">Résultat</th>
            </tr>
          </thead>
          <tbody>
            {steps.map((x) => {
              const a = answers[x.step]!;
              const d = decideCcp(a);
              return (
                <tr key={x.step} className="border-t border-border">
                  <td className="py-2 pr-2">{x.label}</td>
                  {a.map((v, i) => (
                    <td key={i} className="px-1 text-center">
                      {/* Tour 10 HACCP (v0.871) : case de 24 px seule au téléphone ; toute la cellule (44 px) se touche. */}
                      <label className="inline-grid min-h-11 min-w-11 cursor-pointer place-items-center">
                        <input
                          type="checkbox"
                          name={`${x.step}.${i}`}
                          checked={v}
                          aria-label={`${x.label} : ${CCP_QUESTIONS[i]}`}
                          onChange={(e) =>
                            setAnswers((p) => ({
                              ...p,
                              [x.step]: p[x.step]!.map((w, j) => (j === i ? e.target.checked : w)),
                            }))
                          }
                          className="size-6"
                        />
                      </label>
                    </td>
                  ))}
                  <td className="py-2 pl-2" title={d.why}>
                    <Badge tone={CLS_TONE[d.cls]}>{d.cls}</Badge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button type="submit" disabled={pending} className={saveBtn}>
        {pending ? "Enregistrement…" : "Confirmer"}
      </button>
      <Feedback s={s} />
    </form>
  );
}
