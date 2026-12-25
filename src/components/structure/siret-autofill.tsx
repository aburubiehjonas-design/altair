"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { Building2, Loader2 } from "lucide-react";
import { lookupSiretAction, type SiretLookupResult } from "@/app/(app)/administration/siret-actions";
import type { CompanyFacts } from "@/lib/structure/company-facts";
import { estCoupureReseau, selonPanne } from "@/lib/web/coupure-reseau";

/** Champs de la fiche que l'annuaire peut remplir. */
export type FillKey =
  | "legalName"
  | "legalForm"
  | "siren"
  | "vatNumber"
  | "tradeName"
  | "addressLine"
  | "postalCode"
  | "city"
  | "apeCode"
  | "representativeName"
  | "representativeTitle"
  | "registeredAddress"
  | "urssaf";

const LABELS: Record<FillKey, string> = {
  legalName: "raison sociale",
  legalForm: "forme juridique",
  siren: "SIREN",
  vatNumber: "TVA intracommunautaire",
  tradeName: "nom",
  addressLine: "adresse",
  postalCode: "code postal",
  city: "ville",
  apeCode: "code APE",
  representativeName: "représentant légal",
  representativeTitle: "qualité",
  registeredAddress: "siège social",
  urssaf: "URSSAF",
};

function valueOf(f: CompanyFacts, k: FillKey): string | null {
  if (k === "representativeName") return f.representative?.name ?? null;
  if (k === "representativeTitle") return f.representative?.title ?? null;
  if (k === "tradeName") return f.tradeName ?? f.legalName ?? null;
  return f[k] ?? null;
}

const fmtDate = (iso: string | null) =>
  iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("/") : null;

/**
 * Remplissage par le SIRET : surveille le champ `inputId` ; dès qu'un SIRET valide (ou un SIREN si `allowSiren`) y est tapé,
 * la fiche de l'annuaire public remplit les champs listés dans `fill` (identifiant HTML de chaque champ). Les champs de
 * `onlyIfEmpty` ne sont remplis que s'ils sont vides (ex. le nom choisi pour l'établissement). Tout reste modifiable ; rien
 * n'est enregistré avant le bouton du formulaire.
 */
export function SiretAutofill({
  inputId,
  fill,
  onlyIfEmpty = [],
  allowSiren = false,
  onFacts,
  lookup = lookupSiretAction,
  hint,
  footnote,
}: {
  inputId: string;
  fill: Partial<Record<FillKey, string>>;
  onlyIfEmpty?: FillKey[];
  allowSiren?: boolean;
  /** Remplissage complémentaire (ex. convention collective) ; renvoie les libellés des champs remplis. */
  onFacts?: (f: CompanyFacts) => string[] | void;
  /** Recherche à utiliser (par défaut : celle des pages connectées ; la page d'inscription a la sienne, limitée par adresse IP). */
  lookup?: (raw: string) => Promise<SiretLookupResult>;
  /** Phrase d'aide avant la saisie, et note sous la fiche trouvée (textes par défaut si absents). */
  hint?: string;
  footnote?: string;
}) {
  const [facts, setFacts] = useState<CompanyFacts | null>(null);
  const [filled, setFilled] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const last = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cfg = useRef({ fill, onlyIfEmpty, onFacts, lookup });
  useEffect(() => {
    cfg.current = { fill, onlyIfEmpty, onFacts, lookup };
  });

  useEffect(() => {
    const input = document.getElementById(inputId) as HTMLInputElement | null;
    if (!input) return;
    // Le numéro déjà enregistré n'est pas relu à l'ouverture : seule une saisie déclenche la recherche.
    last.current = input.value.replace(/\D/g, "") || null;
    const run = () => {
      const n = input.value.replace(/\D/g, "");
      if (!(n.length === 14 || (allowSiren && n.length === 9)) || n === last.current) return;
      last.current = n;
      start(async () => {
        // Réseau coupé : le formulaire en cours reste à l'écran, à remplir à la main ou à réessayer.
        const r = await cfg.current.lookup(n).catch((e: unknown) => {
          if (!estCoupureReseau(e)) throw e;
          return {
            ok: false as const,
            error: selonPanne(e, "Pas de connexion : retapez le SIRET plus tard ou remplissez à la main."),
          };
        });
        if (!r.ok) {
          last.current = null;
          setFacts(null);
          setFilled([]);
          setError(r.error);
          return;
        }
        const done: string[] = [];
        for (const [k, id] of Object.entries(cfg.current.fill) as [FillKey, string][]) {
          const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
          const v = valueOf(r.facts, k);
          if (!el || !v || (cfg.current.onlyIfEmpty.includes(k) && el.value.trim())) continue;
          el.value = v;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          done.push(LABELS[k]);
        }
        done.push(...(cfg.current.onFacts?.(r.facts) ?? []));
        setError(null);
        setFacts(r.facts);
        setFilled(done);
      });
    };
    const onInput = () => {
      // Le numéro change : l'erreur du numéro d'avant ne reste pas affichée sous un champ corrigé ou vidé.
      setError(null);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(run, 300);
    };
    input.addEventListener("input", onInput);
    return () => {
      input.removeEventListener("input", onInput);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [inputId, allowSiren]);

  if (!pending && !facts && !error) {
    return (
      <p className="mt-1 text-xs text-muted" data-siret-hint>
        {hint ?? "Tapez le SIRET : la fiche se remplit toute seule depuis l'annuaire public des entreprises."}
      </p>
    );
  }
  return (
    <div
      className="mt-2 rounded-xl border border-accent/25 bg-accent-soft/40 p-3 text-xs"
      aria-live="polite"
      data-siret-autofill
    >
      {pending && (
        <p className="flex items-center gap-2 text-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Recherche dans l&apos;annuaire des entreprises…
        </p>
      )}
      {!pending && error && (
        <p className="text-warning" role="status">
          {error}
        </p>
      )}
      {!pending && facts && (
        <div className="space-y-1.5" data-siret-facts={facts.siret}>
          <p className="flex items-start gap-2 text-meta font-semibold text-fg">
            <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
            {facts.legalName}
            {facts.legalForm ? ` · ${facts.legalForm}` : ""}
          </p>
          {(facts.closed || facts.companyClosed) && (
            <p className="font-semibold text-danger">
              {facts.companyClosed ? "Société cessée" : "Établissement fermé"} selon l&apos;annuaire : vérifiez le
              numéro.
            </p>
          )}
          <dl className="grid gap-x-4 gap-y-0.5 text-muted sm:grid-cols-2">
            <div>
              SIREN <span className="num text-fg">{facts.siren}</span> · SIRET{" "}
              <span className="num text-fg">{facts.siret}</span>
            </div>
            <div>
              TVA <span className="num text-fg">{facts.vatNumber}</span>
              {facts.vatComputed ? " (calculée depuis le SIREN)" : ""}
            </div>
            <div>
              Créée le <span className="text-fg">{fmtDate(facts.createdOn) ?? "Donnée manquante"}</span>
            </div>
            <div>
              Effectif <span className="text-fg">{facts.headcount ?? "Donnée manquante"}</span>
            </div>
            <div>
              Code APE <span className="num text-fg">{facts.apeCode ?? "Donnée manquante"}</span>
              {facts.idcc ? (
                <>
                  {" "}
                  · IDCC <span className="num text-fg">{facts.idcc}</span>
                </>
              ) : null}
            </div>
            <div>
              Représentant{" "}
              <span className="text-fg">
                {facts.representative
                  ? `${facts.representative.name}${facts.representative.title ? `, ${facts.representative.title}` : ""}`
                  : "Donnée manquante"}
              </span>
            </div>
            <div className="sm:col-span-2">
              Siège <span className="text-fg">{facts.registeredAddress ?? "Donnée manquante"}</span>
            </div>
            {facts.urssaf && (
              <div className="sm:col-span-2">
                URSSAF <span className="text-fg">{facts.urssaf}</span> (déduite du département, à vérifier sur un
                bordereau)
              </div>
            )}
          </dl>
          <p className="text-muted">
            {filled.length ? `Rempli : ${filled.join(", ")}.` : "Aucun champ à remplir."}{" "}
            {footnote ?? "Relisez puis enregistrez. Capital social et ville du RCS ne sont pas publiés par l'annuaire."}
          </p>
        </div>
      )}
    </div>
  );
}
