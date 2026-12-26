"use client";
/** Étiquette à vérifier avant d'imprimer : la fiche qui s'ouvre quand on touche un produit. */
import { Printer, X } from "lucide-react";
import { Alert, Input, Select } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import {
  KITCHEN_LABEL_KINDS,
  LABEL_FORMATS,
  SERVICES,
  MAX_LABEL_DAYS,
  type LabelFormat,
} from "@/lib/haccp/kitchen-labels";
import { fromItems } from "./etiquette-commun";
import { AllergenesEtiquette } from "./fiche-allergenes";
import { DureeEtiquette } from "./fiche-duree";
import { useFiche, type FicheEtiquette, type FicheProps } from "./fiche-etat";
import { OptionsEtiquette } from "./fiche-options";
import { PreparateurEtiquette } from "./fiche-preparateur";

export function CheckSheet(props: FicheProps) {
  const { choice, kind, establishmentId, today, preparers, me, canManage, format, onFormat, pending, onClose } = props;
  const f = useFiche(props);
  const { preparer, copies, setNom, illisible, declares, service, setService, error, print, onSubmit } = f;

  return (
    <form action={print} onSubmit={onSubmit} data-label-sheet className="flex max-h-[calc(100dvh-2.5rem)] flex-col">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="kind" value={kind} />
      {choice.id && <input type="hidden" name={fromItems(kind) ? "itemId" : "recipeId"} value={choice.id} />}
      <input type="hidden" name="preparedBy" value={preparer} />
      <input type="hidden" name="copies" value={copies} />
      <input type="hidden" name="format" value={format} />
      {kind === "temoin" && <input type="hidden" name="service" value={service} />}
      {/* Appli HACCP, tour 47 : la fiche tient dans l'écran, seul le milieu défile. Avec une hauteur fixe au milieu, le bouton du bas
          était coupé sur un petit téléphone ou un téléphone couché. */}
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4 [@media(max-height:480px)]:py-2">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">
            {KITCHEN_LABEL_KINDS.find((k) => k.code === kind)!.label}
          </p>
          {choice.id ? (
            <h2 className="wrap-anywhere text-xl font-bold leading-tight">{choice.name}</h2>
          ) : (
            <Input
              name="productLabel"
              required
              defaultValue={choice.name}
              onChange={(e) => setNom(e.target.value)}
              maxLength={160}
              aria-label={kind === "temoin" ? "Nom du plat" : declares ? "Nom de la préparation" : "Nom du produit"}
              placeholder={
                kind === "temoin" ? "Nom du plat servi" : declares ? "Nom de la préparation" : "Nom du produit"
              }
              className="mt-1 h-12 text-base"
            />
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-surface-2"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
        {illisible && (
          <div role="status" data-label-alphabet>
            <Alert
              tone="warning"
              title={`« ${illisible.slice(0, 20)} » ne s'imprime pas : l'étiquette ne connaît pas cet alphabet.`}
            >
              Écrivez aussi ce nom en lettres latines, pour que toute l&apos;équipe le lise.
            </Alert>
          </div>
        )}
        <DureeEtiquette f={f} choice={choice} kind={kind} today={today} canManage={canManage} />

        <PreparateurEtiquette f={f} preparers={preparers} me={me} canManage={canManage} />

        <AllergenesEtiquette f={f} choice={choice} kind={kind} />

        {kind === "temoin" && (
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Service">
            {SERVICES.map((x) => (
              <button
                key={x.code}
                type="button"
                onClick={() => setService(x.code)}
                aria-pressed={service === x.code}
                className={cn(
                  "min-h-11 rounded-xl border text-sm font-semibold",
                  service === x.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
                )}
              >
                {x.label}
              </button>
            ))}
          </div>
        )}

        <NombreEtiquettes f={f} format={format} onFormat={onFormat} />

        <OptionsEtiquette f={f} kind={kind} today={today} />

        {error && <Alert tone="danger" title={error} />}
      </div>

      <div className="shrink-0 border-t border-border px-5 py-4 [@media(max-height:480px)]:py-2">
        <BoutonImprimer f={f} pending={pending} />
      </div>
    </form>
  );
}

/** Combien d'étiquettes, et sur quel rouleau. */
function NombreEtiquettes({ f, format, onFormat }: { f: FicheEtiquette } & Pick<FicheProps, "format" | "onFormat">) {
  const { copies, setCopies } = f;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold">Étiquettes</span>
        <button
          type="button"
          aria-label="Une étiquette de moins"
          onClick={() => setCopies((c) => Math.max(1, c - 1))}
          className="grid h-11 w-11 place-items-center rounded-lg border border-border bg-surface-2 text-lg"
        >
          −
        </button>
        <span className="num w-8 text-center text-lg font-bold" aria-live="polite">
          {copies}
        </span>
        <button
          type="button"
          aria-label="Une étiquette de plus"
          onClick={() => setCopies((c) => Math.min(20, c + 1))}
          className="grid h-11 w-11 place-items-center rounded-lg border border-border bg-surface-2 text-lg"
        >
          +
        </button>
      </div>
      <Select
        aria-label="Format de l'étiquette"
        value={format}
        onChange={(e) => onFormat(e.target.value as LabelFormat)}
        className="h-11 w-auto text-sm"
      >
        {LABEL_FORMATS.map((x) => (
          <option key={x.code} value={x.code}>
            {x.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** Le bouton du bas dit ce qui manque avant d'imprimer. */
function BoutonImprimer({ f, pending }: { f: FicheEtiquette } & Pick<FicheProps, "pending">) {
  const { copies, dateKind, n, preview, tropLong, originPassed, needPreparer, needAllergens } = f;
  return (
    <button
      type="submit"
      disabled={pending || !preview || needPreparer || needAllergens || (originPassed && dateKind === "dlc")}
      data-label-print
      className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-accent text-lg font-bold text-white shadow-sm touch-manipulation disabled:opacity-50"
    >
      <Printer className="h-6 w-6" aria-hidden />
      {pending
        ? "Impression…"
        : originPassed && dateKind === "dlc"
          ? "DLC passée"
          : !preview
            ? n !== null && !Number.isInteger(n)
              ? "Jours sans virgule"
              : tropLong
                ? `${MAX_LABEL_DAYS} jours au plus`
                : "Indiquez la durée"
            : needPreparer
              ? "Touchez le préparateur"
              : needAllergens
                ? "Cochez les allergènes"
                : copies > 1
                  ? `Imprimer ${copies} étiquettes`
                  : "Imprimer"}
    </button>
  );
}
