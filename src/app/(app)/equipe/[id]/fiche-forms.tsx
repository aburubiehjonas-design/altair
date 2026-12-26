"use client";
/** Formulaires interactifs de la fiche salarié (v0.211) : disponibilités, mutuelle, document à générer. */
import { suggestedDocTitle } from "@/lib/team/contract-checks";
import { MonthInput } from "@/components/ui/month-input";
import { trouve } from "@/lib/format/sans-accent";
import { shownAvailability } from "@/lib/team/availability";
import { openAppFile } from "@/components/shell/store-app-files";
import { PenLine } from "lucide-react";
import { useMemo, useState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { addCoverageAction, generateDocumentAction, saveAvailabilityAction } from "../fiche-actions";
import { SignPlacement, type EmployerMarksPreview } from "./sign-placement";
const DOC_KEYS = [
  "warningKind",
  "rank",
  "date",
  "detail",
  "endDate",
  "amount",
  "month",
  "stc_salaire",
  "stc_conges",
  "stc_fin_contrat",
  "stc_rupture",
  "stc_autres",
  "sigDx",
  "sigDy",
  "stampDx",
  "stampDy",
  "noStamp",
];

const primary =
  "inline-flex h-10 pointer-coarse:h-12 items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50";
const secondary =
  "inline-flex h-10 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

type Day = {
  weekday: number;
  label: string;
  status: string;
  fromTime: string | null;
  toTime: string | null;
  note: string | null;
};
export function AvailabilityForm({
  employeeId,
  days,
  action = saveAvailabilityAction,
  buttonClass = primary,
  note = "Indicatif pour la personne qui fait le planning : ALTAIR ne bloque pas un shift posé sur un jour indisponible.",
}: {
  employeeId?: string;
  days: Day[];
  /** A-15 (v0.559) : même formulaire dans « Mon espace », enregistré par le salarié lui-même. */
  action?: typeof saveAvailabilityAction;
  buttonClass?: string;
  note?: string;
}) {
  const [st, setSt] = useState<Record<number, string>>(Object.fromEntries(days.map((d) => [d.weekday, d.status])));
  // Page relue (enregistrement, retour dans l'appli) : un jour pas touché à l'écran prend la valeur enregistrée entre-temps.
  const [seen, setSeen] = useState(days);
  if (shownAvailability(seen) !== shownAvailability(days)) {
    const was = new Map(seen.map((d) => [d.weekday, d.status]));
    setSeen(days);
    setSt(
      Object.fromEntries(
        days.map((d) => [d.weekday, st[d.weekday] === was.get(d.weekday) ? d.status : (st[d.weekday] ?? d.status)]),
      ),
    );
  }
  return (
    <ActionForm
      action={action}
      hidden={{ ...(employeeId ? { employeeId } : {}), avant: shownAvailability(days) }}
      submit="Enregistrer les disponibilités"
      buttonClass={buttonClass}
      className="space-y-4"
    >
      <div className="divide-y divide-border rounded-2xl border border-border">
        {days.map((d) => (
          <div key={d.weekday} className="grid gap-2 px-4 py-3 sm:grid-cols-[7rem_1fr]">
            <span className="pt-2 text-sm font-medium">{d.label}</span>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                aria-label={`${d.label} : disponibilité`}
                name={`s${d.weekday}`}
                value={st[d.weekday]}
                onChange={(e) => setSt({ ...st, [d.weekday]: e.target.value })}
                className="h-9 w-auto"
              >
                <option value="disponible">Disponible</option>
                <option value="partiel">Sur un créneau</option>
                <option value="indisponible">Indisponible</option>
              </Select>
              {st[d.weekday] === "partiel" && (
                <>
                  <Input
                    aria-label={`${d.label} : de`}
                    type="time"
                    name={`from${d.weekday}`}
                    defaultValue={d.fromTime ?? ""}
                    className="h-9 w-28"
                  />
                  <span className="text-xs text-muted">à</span>
                  <Input
                    aria-label={`${d.label} : à`}
                    type="time"
                    name={`to${d.weekday}`}
                    defaultValue={d.toTime ?? ""}
                    className="h-9 w-28"
                  />
                </>
              )}
              <Input
                aria-label={`${d.label} : remarque`}
                name={`note${d.weekday}`}
                defaultValue={d.note ?? ""}
                maxLength={200}
                placeholder="Remarque"
                className="h-9 min-w-32 flex-1"
              />
            </div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted">{note}</p>
    </ActionForm>
  );
}

export function CoverageForm({
  employeeId,
  contracts,
  reasons,
  today,
}: {
  employeeId: string;
  contracts: { id: string; label: string }[];
  reasons: readonly { code: string; label: string }[];
  today: string;
}) {
  const [kind, setKind] = useState<"adhesion" | "dispense">("adhesion");
  return (
    <ActionForm
      action={addCoverageAction}
      hidden={{ employeeId, kind }}
      submit={kind === "adhesion" ? "Ajouter la mutuelle" : "Enregistrer la dispense"}
      buttonClass={primary}
      className="space-y-4"
    >
      <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Mutuelle ou dispense">
        {(
          [
            ["adhesion", "Adhésion à la mutuelle", "Le salarié est couvert par la mutuelle d'entreprise."],
            [
              "dispense",
              "Dispense d'adhésion",
              "Le salarié refuse la mutuelle pour un motif prévu par la loi (justificatif à ranger dans ses documents).",
            ],
          ] as const
        ).map(([k, t, d]) => (
          <label
            key={k}
            className={`cursor-pointer rounded-2xl border p-4 text-sm ${kind === k ? "border-accent ring-2 ring-accent-soft" : "border-border"}`}
          >
            <span className="flex items-center gap-2 font-semibold">
              <input type="radio" name="kindChoice" checked={kind === k} onChange={() => setKind(k)} />
              {t}
            </span>
            <span className="mt-1 block text-xs text-muted">{d}</span>
          </label>
        ))}
      </div>
      <div>
        <Label htmlFor="cov-contract">Contrat de travail</Label>
        <Select id="cov-contract" name="contractId" defaultValue={contracts[0]?.id ?? ""}>
          <option value="">Aucun en particulier</option>
          {contracts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Select>
      </div>
      {kind === "adhesion" ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-3">
            <Label htmlFor="cov-insurer" required>
              Organisme (mutuelle)
            </Label>
            <Input id="cov-insurer" name="insurer" maxLength={120} placeholder="Nom de l'organisme" />
          </div>
          <div>
            <Label
              htmlFor="cov-er"
              aide="Ce que le restaurant paie chaque mois pour la mutuelle de ce salarié. Le montant est sur le bulletin de paie."
            >
              Part employeur (€ / mois)
            </Label>
            <Input id="cov-er" name="employerShare" inputMode="decimal" />
          </div>
          <div>
            <Label
              htmlFor="cov-ee"
              aide="Ce qui est retiré chaque mois du salaire pour la mutuelle. Le montant est sur le bulletin de paie."
            >
              Part salarié (€ / mois)
            </Label>
            <Input id="cov-ee" name="employeeShare" inputMode="decimal" />
          </div>
        </div>
      ) : (
        <div>
          <Label htmlFor="cov-reason" required>
            Motif de dispense
          </Label>
          <Select id="cov-reason" name="dispenseReason" defaultValue="">
            <option value="">Choisir un motif</option>
            {reasons.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="cov-start" required>
            Début de couverture
          </Label>
          <Input id="cov-start" name="startDate" type="date" defaultValue={today} />
        </div>
        <div>
          <Label htmlFor="cov-end">Fin (facultatif)</Label>
          <Input id="cov-end" name="endDate" type="date" />
        </div>
      </div>
      <div>
        <Label htmlFor="cov-note">Remarque</Label>
        <Input id="cov-note" name="note" maxLength={300} />
      </div>
      <p className="text-xs text-muted">
        La part employeur doit couvrir au moins 50 % de la cotisation du panier de soins minimal : à vérifier avec votre
        expert-comptable. ALTAIR ne transmet rien à l&apos;organisme ni au logiciel de paie.
      </p>
    </ActionForm>
  );
}

export type DocModel = {
  value: string;
  kind: string;
  contractId: string | null;
  label: string;
  detail: string;
  ready: boolean;
  reason: string | null;
  fixes?: { label: string; href: string }[];
  needsInput: boolean;
  signable: boolean;
  category: string;
  docx?: boolean;
};
const small = "mt-1 h-10 w-full rounded-btn border border-border px-2 text-sm text-fg";

export function GenerateDocumentForm({
  employeeId,
  models,
  categories,
  warningKinds,
  settlementLines,
  today,
  marks = null,
}: {
  employeeId: string;
  models: DocModel[];
  marks?: EmployerMarksPreview | null;
  categories: readonly { code: string; label: string }[];
  warningKinds: readonly { code: string; label: string }[];
  settlementLines: readonly { code: string; label: string }[];
  today: string;
}) {
  const [q, setQ] = useState("");
  const [value, setValue] = useState("");
  const m = models.find((x) => x.value === value) ?? null;
  const [title, setTitle] = useState("");
  const [cat, setCat] = useState("autre");
  const shown = useMemo(() => models.filter((x) => trouve(`${x.label} ${x.detail}`, q)), [models, q]);
  // v0.286 : signature et tampon de l'employeur à placer avant de signer (documents qui ont une colonne « Pour la Société »).
  const signs = !!m && !!marks && (!!marks.signature || !!marks.stamp) && m.kind !== "releve_heures";
  const pick = (v: string) => {
    setValue(v);
    const n = models.find((x) => x.value === v);
    if (n) {
      setTitle(suggestedDocTitle(n));
      setCat(n.category);
    }
  };
  return (
    <ActionForm
      action={generateDocumentAction}
      hidden={{ employeeId }}
      submit={
        signs ? (
          <>
            <PenLine aria-hidden className="h-4 w-4" />
            Signer et tamponner
          </>
        ) : (
          "Générer le document"
        )
      }
      pending="Génération…"
      buttonClass={primary}
      className="space-y-4"
    >
      <div>
        <Label htmlFor="gen-search" required>
          Modèle de document à utiliser
        </Label>
        <Input
          id="gen-search"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Rechercher un modèle"
          className="mb-2"
        />
        <div
          role="radiogroup"
          aria-label="Modèles"
          className="max-h-56 overflow-y-auto rounded-2xl border border-border p-1"
        >
          {shown.length ? (
            shown.map((x) => (
              <label
                key={x.value}
                className={`flex cursor-pointer items-start gap-2 rounded-xl px-3 py-2 text-sm ${value === x.value ? "bg-accent-soft" : "hover:bg-surface-2"} ${x.ready ? "" : "opacity-60"}`}
              >
                <input
                  type="radio"
                  name="model"
                  value={x.value}
                  checked={value === x.value}
                  onChange={() => pick(x.value)}
                  disabled={!x.ready}
                  className="mt-1"
                />
                <span>
                  <span className="font-medium">{x.label}</span>
                  {x.ready || !x.fixes?.length ? (
                    <span className="block text-xs text-muted">{x.ready ? x.detail : x.reason}</span>
                  ) : (
                    <span className="block text-xs text-muted" data-doc-fixes>
                      À compléter :{" "}
                      {x.fixes.map((f, i) => (
                        <span key={f.label}>
                          {i > 0 && " · "}
                          <a href={f.href} className="font-semibold text-accent underline">
                            {f.label}
                          </a>
                        </span>
                      ))}
                    </span>
                  )}
                </span>
              </label>
            ))
          ) : (
            <p className="px-3 py-2 text-sm text-muted">Aucun modèle ne correspond.</p>
          )}
        </div>
      </div>
      <div>
        <Label htmlFor="gen-title" required>
          Nom du document
        </Label>
        <Input
          id="gen-title"
          name="title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          placeholder="Choisissez un modèle"
        />
      </div>
      <div>
        <Label htmlFor="gen-cat">Type de document</Label>
        <Select id="gen-cat" name="category" value={cat} onChange={(e) => setCat(e.target.value)}>
          {categories
            .filter((c) => c.code !== "sante")
            .map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
        </Select>
      </div>
      {m?.kind === "avertissement" && (
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs text-muted">
            Motif
            <select name="warningKind" className={small}>
              {warningKinds.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            Rang
            <select name="rank" className={small}>
              <option value="1">1er</option>
              <option value="2">2e</option>
              <option value="3">3e</option>
            </select>
          </label>
          <label className="text-xs text-muted">
            Date des faits
            <input type="date" name="date" max={today} required className={small} />
          </label>
          <label className="text-xs text-muted sm:col-span-3">
            Faits constatés
            <input name="detail" maxLength={1500} className={small} />
          </label>
        </div>
      )}
      {m?.kind === "fin_essai" && (
        <label className="block text-xs text-muted">
          Fin de l&apos;essai le
          <input type="date" name="endDate" min={today} required className={small} />
        </label>
      )}
      {m?.kind === "releve_heures" && (
        <label className="block text-xs text-muted">
          Mois
          <MonthInput
            name="month"
            max={today.slice(0, 7)}
            defaultValue={today.slice(0, 7)}
            required
            className={small}
          />
        </label>
      )}
      {m?.kind === "acompte" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted">
            Montant (€)
            <input name="amount" inputMode="decimal" className={small} />
          </label>
          <label className="text-xs text-muted">
            Mois
            <MonthInput name="month" className={small} />
          </label>
        </div>
      )}
      {m?.kind === "solde_tout_compte" && (
        <div className="grid gap-3 sm:grid-cols-3">
          {settlementLines.map((l) => (
            <label key={l.code} className="text-xs text-muted">
              {l.label} (€)
              <input name={`stc_${l.code}`} inputMode="decimal" className={small} />
            </label>
          ))}
          <p className="text-xs text-muted sm:col-span-3">
            Montants bruts du dernier bulletin de paie. Sans montant, le reçu sort en projet à compléter.
          </p>
        </div>
      )}
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-fg">Format du fichier généré</legend>
        <label className="flex items-center gap-2 rounded-2xl border border-accent px-4 py-3 text-sm font-semibold ring-2 ring-accent-soft">
          <input type="radio" checked readOnly /> PDF
        </label>
        <p className="mt-1 text-xs text-muted">
          ALTAIR génère en PDF : c&apos;est le format qui se signe et ne se modifie plus ensuite.
        </p>
      </fieldset>
      {signs && marks && <SignPlacement marks={marks} today={today} />}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="visible" /> Le montrer au salarié dans son espace
      </label>
      {m && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={secondary}
            onClick={(e) => {
              const fd = new FormData(e.currentTarget.form!);
              const q = new URLSearchParams({ type: m.kind, ...(m.contractId ? { c: m.contractId } : {}) });
              for (const k of DOC_KEYS) {
                const v = fd.get(k);
                if (typeof v === "string" && v) q.set(k, v);
              }
              void openAppFile(`/equipe/${employeeId}/document?${q.toString()}`, { newTab: true });
            }}
          >
            Aperçu
          </button>
          {m.docx && (
            <a
              href={`/equipe/${employeeId}/document?${new URLSearchParams({ type: m.kind, c: m.contractId ?? "", format: "docx" }).toString()}`}
              className={secondary}
              data-contrat-word
            >
              Word (.docx)
            </a>
          )}
          {m.signable && (
            <button type="submit" name="intent" value="signer" className={secondary}>
              Envoyer au salarié pour signature
            </button>
          )}
        </div>
      )}
    </ActionForm>
  );
}
