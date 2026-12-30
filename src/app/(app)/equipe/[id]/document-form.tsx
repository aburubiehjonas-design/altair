"use client";
/** Fenêtre « Générer un document » de la fiche salarié : choix du modèle, champs propres au modèle, aperçu et envoi. */
import { suggestedDocTitle } from "@/lib/team/contract-checks";
import { MonthInput } from "@/components/ui/month-input";
import { trouveMots } from "@/lib/format/sans-accent";
import { openAppFile } from "@/components/shell/store-app-files";
import { PenLine } from "lucide-react";
import { useMemo, useState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { generateDocumentAction } from "../fiche-actions";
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
const small = "mt-1 h-10 w-full rounded-btn border border-border px-2 text-sm text-fg";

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
type Codes = readonly { code: string; label: string }[];

function LigneModele({ x, choisi, onPick }: { x: DocModel; choisi: boolean; onPick: () => void }) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-2 rounded-xl px-3 py-2 text-sm ${choisi ? "bg-accent-soft" : "hover:bg-surface-2"} ${x.ready ? "" : "opacity-60"}`}
    >
      <input
        type="radio"
        name="model"
        value={x.value}
        checked={choisi}
        onChange={onPick}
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
  );
}

function ChoixModele({
  shown,
  q,
  setQ,
  value,
  pick,
}: {
  shown: DocModel[];
  q: string;
  setQ: (v: string) => void;
  value: string;
  pick: (v: string) => void;
}) {
  return (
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
          shown.map((x) => <LigneModele key={x.value} x={x} choisi={value === x.value} onPick={() => pick(x.value)} />)
        ) : (
          <p className="px-3 py-2 text-sm text-muted">Aucun modèle ne correspond.</p>
        )}
      </div>
    </div>
  );
}

/** Ce que le modèle choisi demande en plus : motif, date, montant, mois. */
function ChampsModele({
  kind,
  warningKinds,
  settlementLines,
  today,
}: {
  kind: string;
  warningKinds: Codes;
  settlementLines: Codes;
  today: string;
}) {
  return (
    <>
      {kind === "avertissement" && (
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
      {kind === "fin_essai" && (
        <label className="block text-xs text-muted">
          Fin de l&apos;essai le
          <input type="date" name="endDate" min={today} required className={small} />
        </label>
      )}
      {kind === "releve_heures" && (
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
      {kind === "acompte" && (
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
      {kind === "solde_tout_compte" && (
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
    </>
  );
}

function ActionsModele({ employeeId, m }: { employeeId: string; m: DocModel }) {
  return (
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
  );
}

/** Le modèle choisi reste dans la liste quoi qu'on cherche ensuite : caché, il ne partait plus avec le formulaire (C12-291). */
export const modelesAffiches = <T extends Pick<DocModel, "value" | "label" | "detail">>(
  models: T[],
  q: string,
  value: string,
) => models.filter((x) => x.value === value || trouveMots(`${x.label} ${x.detail}`, q));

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
  const shown = useMemo(() => modelesAffiches(models, q, value), [models, q, value]);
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
      uneFois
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
      <ChoixModele shown={shown} q={q} setQ={setQ} value={value} pick={pick} />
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
      {m && <ChampsModele kind={m.kind} warningKinds={warningKinds} settlementLines={settlementLines} today={today} />}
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
      {m && <ActionsModele employeeId={employeeId} m={m} />}
    </ActionForm>
  );
}
