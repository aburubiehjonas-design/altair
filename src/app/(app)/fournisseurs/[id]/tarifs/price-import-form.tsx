"use client";
import { deNom } from "@/lib/format/lieu";
import { FileDrop } from "@/components/purchasing/file-drop";
import { memo, useActionState, useCallback, useMemo, useRef, useState } from "react";
import { AlertTriangle, Camera } from "lucide-react";
import {
  applyPriceListAction,
  previewPriceListAction,
  type ApplyState,
  type PreviewRow,
  type PriceImportState,
} from "./actions";
import { Alert, Badge, Button, Input, Label, Select, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { useChanged } from "@/lib/react/use-changed";
import { pluriel } from "@/lib/format/pluriel";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { MESSAGE_COUPURE, envoiSansCoupure, sansCoupure } from "@/lib/web/coupure-reseau";

const idle: PriceImportState = { status: "idle" };
/** Assez net pour lire un tarif, sous la limite d'envoi. */
const READ_PHOTO = { maxSide: 2000, quality: 0.85 };
// Tour 16 (v0.875) : une coupure de réseau pendant la lecture du fichier affiche un message au lieu de la page d'erreur.
const readList = (p: PriceImportState, f: FormData): Promise<PriceImportState> =>
  envoiSansCoupure(previewPriceListAction(p, f), { status: "error" as const, message: MESSAGE_COUPURE });
/** Photo prise de travers : redressée sur l'appareil, puis relue une seule fois. */
const previewSansCoupure = async (p: PriceImportState, f: FormData): Promise<PriceImportState> => {
  const r = await readList(p, f);
  const photo = f.get("file");
  if (r.status !== "error" || !r.turn || !(photo instanceof File)) return r;
  const upright = await shrinkPhoto(photo, { ...READ_PHOTO, turn: r.turn });
  if (upright === photo) return r;
  f.set("file", new File([upright], photo.name, { type: "image/jpeg" }));
  return readList(p, f);
};
const applyIdle: ApplyState = { status: "idle", message: null };
const fr = (v: string) => v.replace(".", ",");
const eur = (v: string | null) => {
  if (v === null) return "—";
  const [i = "0", f = ""] = v.split(".");
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${f.replace(/0+$/, "").padEnd(2, "0")} €`;
};

/** Seuil à la française : « 20 », « 5,5 » (pas de décimale inutile). */
const pctLabel = (v: string) =>
  v
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "")
    .replace(".", ",");
const statusOf = (
  thresholdPct: string,
): Record<PreviewRow["status"], { label: string; tone: "danger" | "warning" | "success" | "neutral" | "info" }> => ({
  hausse_forte: { label: `Hausse > ${pctLabel(thresholdPct)} %`, tone: "danger" },
  hausse: { label: "Hausse", tone: "warning" },
  baisse: { label: "Baisse", tone: "success" },
  identique: { label: "Inchangé", tone: "neutral" },
  nouveau: { label: "Premier prix", tone: "info" },
  non_reconnu: { label: "Produit non reconnu", tone: "neutral" },
  prix_illisible: { label: "Sans prix lisible", tone: "neutral" },
  doublon: { label: "Déjà lu plus haut", tone: "neutral" },
  sans_colis: { label: "Colis non renseigné", tone: "neutral" },
  unite_differente: { label: "Unité à vérifier", tone: "warning" },
});
/** D'où vient la TVA d'une ligne, dit sous le choix. */
const VAT_FROM = { fichier: "du fichier", fiche: "de la fiche", famille: "selon la famille" } as const;
/** La TVA de la fiche va changer : la ligne vaut d'être appliquée même si son prix est le même. */
const vatMoves = (r: PreviewRow) => !!r.vat && r.vat.rate !== "" && r.vat.rate !== r.vat.before;
const applicable = (r: PreviewRow) => r.itemId !== null && r.newPrice !== null;

/** `baseSupplierId` (v0.238) : la mercuriale met à jour la Base Achats ALTAIR (fournisseur de la base) et tous les restaurants. */
/** `accounts` (v0.302) : établissements abonnés ; ceux cochés reçoivent leurs propres prix, aucun = prix de la base pour tous. */
/** `suppliers` (v0.4xx, Mercuriales › Importer) : choix du fournisseur dans le formulaire, « Reconnaître tout seul » par défaut. */
export function PriceImportForm({
  supplierId,
  today,
  thresholdPct,
  baseSupplierId = null,
  accounts = [],
  usedBy = [],
  suppliers = null,
}: {
  supplierId: string;
  today: string;
  thresholdPct: string;
  baseSupplierId?: string | null;
  accounts?: { id: string; name: string }[];
  usedBy?: string[];
  suppliers?: { id: string; name: string }[] | null;
}) {
  const [s, a, p] = useActionState(previewSansCoupure, idle);
  const aSubmit = useKeptSubmit(s, a);
  // Chaque lecture repart de zéro : le même fichier relu (autre colonne de prix, fichier corrigé) gardait les cases d'avant,
  // et la confirmation « bonne colonne » restait cochée.
  const [reading, setReading] = useState(0);
  if (useChanged(s)) setReading((n) => n + 1);
  return (
    <div className="space-y-5">
      <form action={a} onSubmit={aSubmit} className="space-y-3">
        {suppliers ? (
          <div data-price-supplier>
            <Label htmlFor="t-supplier">Fournisseur</Label>
            <Select id="t-supplier" name="supplierId" defaultValue={supplierId} className="sm:max-w-sm">
              <option value="">Reconnaître tout seul</option>
              {suppliers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </div>
        ) : (
          <input type="hidden" name="supplierId" value={supplierId} />
        )}
        {baseSupplierId && <input type="hidden" name="baseSupplierId" value={baseSupplierId} />}
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
          <DropZone reading={p} />
          <div>
            <Label htmlFor="t-date" required>
              Prix applicables au
            </Label>
            <Input id="t-date" name="effectiveDate" type="date" defaultValue={today} required />
          </div>
        </div>
        {baseSupplierId && accounts.length > 0 && (
          <fieldset className="rounded-xl border border-border p-3" data-price-accounts>
            <legend className="px-1 text-sm font-medium">Pour quel(s) établissement(s) ?</legend>
            <div className="mt-1 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {accounts.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="account" value={c.id} className="h-4 w-4 accent-[var(--accent)]" />
                  {c.name}
                  {usedBy.includes(c.id) ? (
                    ""
                  ) : (
                    <span className="text-xs text-muted">(ne l&apos;utilise pas encore)</span>
                  )}
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">
              Cochés : seuls leurs prix changent, et un nouveau prix leur est réservé. Aucun coché : prix de la base,
              pour tous les établissements qui n&apos;ont pas leur propre prix.
            </p>
          </fieldset>
        )}
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <legend className="mb-1 text-xs text-muted">Les prix du fichier sont</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="basis" value="unit" defaultChecked className="h-4 w-4 accent-[var(--accent)]" />{" "}
            par unité de stock (kg, L, pièce…)
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="basis" value="pack" className="h-4 w-4 accent-[var(--accent)]" /> par colis
            (divisés par le contenu du colis)
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor="t-col" className="text-xs text-muted">
            Photo ou PDF avec plusieurs prix par ligne : lire
          </label>
          <select
            id="t-col"
            name="priceColumn"
            defaultValue=""
            className="rounded-lg border border-border bg-surface px-2 py-1 text-sm"
            data-price-column
          >
            <option value="">la dernière colonne de prix</option>
            <option value="1">la 1re colonne de prix</option>
            <option value="2">la 2e colonne de prix</option>
            <option value="3">la 3e colonne de prix</option>
          </select>
        </div>
        <Button type="submit" size="sm" disabled={p} data-price-read>
          {p ? "Lecture…" : "Lire le fichier"}
        </Button>
        {s.status === "error" && <Alert tone="danger" title={s.message} />}
      </form>
      {s.status === "preview" && (
        <Preview
          key={reading}
          supplierId={s.supplierId}
          baseSupplierId={baseSupplierId}
          state={s}
          thresholdPct={thresholdPct}
        />
      )}
    </div>
  );
}

/**
 * Zone où déposer la mercuriale à la souris (ou toucher pour choisir le fichier) : le fichier déposé est lu aussitôt (v0.206).
 */
function DropZone({ reading }: { reading: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string | null>(null);
  const take = async (files: FileList | null) => {
    const raw = files?.[0];
    if (!raw || !input.current) return;
    setName(raw.name);
    // Photo de téléphone réduite dans le navigateur (2 000 px, JPEG) : sous la limite d'envoi et lue plus vite.
    const blob = raw.type.startsWith("image/") ? await shrinkPhoto(raw, READ_PHOTO) : raw;
    const f = blob === raw ? raw : new File([blob], raw.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
    const dt = new DataTransfer();
    dt.items.add(f);
    input.current.files = dt.files;
    input.current.form?.requestSubmit();
  };
  return (
    <div>
      <Label htmlFor="t-file" required>
        Mercuriale (photo, PDF ou Excel)
      </Label>
      <FileDrop
        htmlFor="t-file"
        name={name}
        reading={reading}
        hint="ou touchez pour choisir une photo ou un fichier"
        onFiles={(f) => void take(f)}
      />
      <input
        ref={input}
        id="t-file"
        name="file"
        type="file"
        accept=".xlsx,.csv,.txt,.pdf,image/*"
        required
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files;
          if (!f?.length) return;
          if (f[0]!.type.startsWith("image/")) void take(f);
          else {
            setName(f[0]!.name);
            e.target.form?.requestSubmit();
          }
        }}
      />
      {/* L'appli Android ne propose pas l'appareil photo dans le choix d'un fichier : bouton à part, au doigt seulement. */}
      <label
        className={`${buttonClass("secondary", "sm")} mt-2 hidden w-full cursor-pointer justify-center focus-within:ring-2 focus-within:ring-accent pointer-coarse:inline-flex`}
        data-price-camera
      >
        <Camera className="h-4 w-4" aria-hidden /> Prendre une photo
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          className="sr-only"
          onChange={(e) => {
            if (e.target.files?.length) void take(e.target.files);
          }}
        />
      </label>
    </div>
  );
}

/** Une ligne du fichier, redessinée seulement quand sa case change (une mercuriale compte des centaines de lignes). */
const PriceRow = memo(function PriceRow({
  row: x,
  status,
  checked,
  onToggle,
  vat,
  vatOptions,
  onVat,
}: {
  row: PreviewRow;
  /** Taux choisi à la main ; absent = celui proposé. */
  vat: string | undefined;
  vatOptions: { value: string; label: string }[];
  onVat: (row: PreviewRow, rate: string) => void;
  status: ReturnType<typeof statusOf>[PreviewRow["status"]];
  checked: boolean;
  onToggle: (line: number) => void;
}) {
  const ok = applicable(x);
  return (
    <tr className={cn(x.status === "hausse_forte" && "bg-danger/8", !ok && "text-muted")}>
      <td>
        {ok ? (
          <input
            type="checkbox"
            aria-label={`Appliquer ${x.itemName}`}
            checked={checked}
            onChange={() => onToggle(x.line)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
        ) : x.proposal ? (
          <input
            type="checkbox"
            aria-label={`Créer ${x.proposal.name}`}
            checked={checked}
            onChange={() => onToggle(x.line)}
            className="h-4 w-4 accent-[var(--accent)]"
            data-price-create
          />
        ) : null}
      </td>
      <td>
        <span className="font-medium">{x.name ?? x.ref}</span>
        {x.ref && x.name && <span className="ml-1.5 text-xs text-muted">{x.ref}</span>}
        <span className="block text-xs text-muted">
          {x.place ?? `ligne ${x.line}`} · {x.rawPrice.replace(/^(\d+)\.(\d+)$/, "$1,$2") || "sans prix"}
          {x.fileUnit && ` · ${x.fileUnit}`}
        </span>
      </td>
      <td data-label="Produit ALTAIR">
        {x.itemName ? (
          <>
            {x.itemName}
            <span className="block text-xs text-muted">par {x.matchedBy === "ref" ? "référence" : "désignation"}</span>
          </>
        ) : x.proposal ? (
          <>
            <span className="font-medium text-accent">Nouveau produit</span>
            <span className="block text-xs text-muted">
              {[x.proposal.family, `par ${x.proposal.unit}`].filter(Boolean).join(" · ")}
            </span>
          </>
        ) : (
          "—"
        )}
      </td>
      <td data-label="Ancien prix" className="num text-right">
        {x.oldPrice ? eur(x.oldPrice) : <span className="text-xs">Donnée manquante</span>}
      </td>
      <td data-label="Nouveau prix" className="num text-right font-medium">
        {x.proposal
          ? `${eur(x.proposal.priceHt)} / ${x.proposal.unit}`
          : x.newPrice
            ? `${eur(x.newPrice)}${x.unit ? ` / ${x.unit}` : ""}`
            : "—"}
      </td>
      <td data-label="TVA">
        {x.vat && (ok || x.proposal) ? (
          <span className="inline-block">
            <select
              aria-label={`TVA ${deNom(x.itemName ?? x.proposal?.name ?? "ce produit")}`}
              value={vat ?? x.vat.rate}
              onChange={(e) => onVat(x, e.target.value)}
              className={cn(
                "h-11 rounded-lg border bg-surface px-2 text-sm lg:h-9",
                (vat ?? x.vat.rate) ? "border-border" : "border-warning",
              )}
              data-price-vat
            >
              <option value="">À choisir</option>
              {vatOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className="block text-xs text-muted">
              {vat !== undefined && vat !== x.vat.rate ? "choisie ici" : x.vat.from ? VAT_FROM[x.vat.from] : "inconnue"}
              {x.vat.before &&
                x.vat.before !== (vat ?? x.vat.rate) &&
                `, avant : ${vatOptions.find((o) => o.value === x.vat!.before)?.label ?? x.vat.before}`}
            </span>
          </span>
        ) : (
          "—"
        )}
      </td>
      <td
        data-label="Variation"
        className={cn(
          "num text-right",
          x.status === "hausse_forte" && "font-semibold text-danger",
          x.status === "baisse" && "text-success",
        )}
      >
        {x.variation !== null ? (
          <>
            {x.status === "hausse_forte" && <AlertTriangle className="mr-1 inline h-3.5 w-3.5" aria-hidden />}
            {x.variation.startsWith("-") ? "−" + fr(x.variation.slice(1)) : "+" + fr(x.variation)} %
          </>
        ) : (
          "—"
        )}
      </td>
      <td data-label="État">
        {x.proposal ? <Badge tone="info">À créer</Badge> : <Badge tone={status.tone}>{status.label}</Badge>}
      </td>
    </tr>
  );
});

/** Lignes montrées d'un coup : au-delà, le bouton « Enregistrer » se retrouvait 60 écrans plus bas. */
const PAGE = 50;

function Preview({
  supplierId,
  baseSupplierId,
  state,
  thresholdPct,
}: {
  supplierId: string;
  baseSupplierId: string | null;
  state: Extract<PriceImportState, { status: "preview" }>;
  thresholdPct: string;
}) {
  const STATUS = useMemo(() => statusOf(thresholdPct), [thresholdPct]);
  const [shown, setShown] = useState(PAGE);
  // Les unités à vérifier et les fortes hausses d'abord : ce sont elles qu'il faut vérifier avant d'appliquer.
  const rows = useMemo(
    () => [
      ...state.rows.filter((x) => x.status === "unite_differente"),
      ...state.rows.filter((x) => x.status === "hausse_forte"),
      ...state.rows.filter((x) => x.status !== "hausse_forte" && x.status !== "unite_differente"),
    ],
    [state.rows],
  );
  const t = pctLabel(thresholdPct);
  const [r, a, p] = useActionState(sansCoupure(applyPriceListAction), applyIdle);
  const aSubmit = useKeptSubmit(r, a);
  const [checked, setChecked] = useState<Set<number>>(
    () =>
      new Set(
        state.rows
          .filter((x) => applicable(x) && x.status !== "unite_differente" && (x.status !== "identique" || vatMoves(x)))
          .map((x) => x.line),
      ),
  );
  const counts = useMemo(() => {
    const c = { strong: 0, up: 0, down: 0, unknown: 0, unit: 0 };
    for (const x of state.rows) {
      if (x.status === "hausse_forte") c.strong++;
      if (x.status === "hausse") c.up++;
      if (x.status === "unite_differente") c.unit++;
      if (x.status === "baisse") c.down++;
      if (!applicable(x) && !x.proposal) c.unknown++;
    }
    return c;
  }, [state.rows]);
  const [creating, setCreating] = useState<Set<number>>(
    () => new Set(state.rows.filter((x) => x.proposal).map((x) => x.line)),
  );
  const selected = state.rows.filter((x) => checked.has(x.line) && applicable(x));
  const toCreate = state.rows.filter((x) => x.proposal && creating.has(x.line));
  const toggleCreate = useCallback(
    (line: number) =>
      setCreating((v) => {
        const n = new Set(v);
        if (n.has(line)) n.delete(line);
        else n.add(line);
        return n;
      }),
    [],
  );
  const [vats, setVats] = useState<Record<number, string>>({});
  /** Taux changé à la main : la ligne est cochée avec, sinon le choix se perdait. */
  const chooseVat = useCallback((row: PreviewRow, rate: string) => {
    setVats((v) => ({ ...v, [row.line]: rate }));
    (applicable(row) ? setChecked : setCreating)((v) => new Set(v).add(row.line));
  }, []);
  /** Seuls le taux du fichier et celui choisi ici sont envoyés : sans eux, la fiche garde le sien ou reçoit celui de sa famille. */
  const vatSent = (x: PreviewRow) => {
    const mine = vats[x.line];
    if (mine !== undefined) return { vatRate: mine || null };
    return x.vat?.from === "fichier" ? { vatRate: x.vat.rate } : {};
  };
  const createPayload = JSON.stringify(
    toCreate.map((x) => ({
      name: x.proposal!.name,
      unit: x.proposal!.unit,
      ref: x.ref,
      priceHt: x.proposal!.priceHt,
      ...vatSent(x),
    })),
  );
  const payload = JSON.stringify(
    selected.map((x) => ({
      itemId: x.itemId,
      priceHt: x.newPrice,
      ref: x.ref,
      unit: x.unit,
      packSize: x.packSize,
      offerPriceHt: state.basis === "pack" ? x.filePrice : null,
      offerPackSize: x.filePack,
      ...vatSent(x),
    })),
  );
  const toggle = useCallback(
    (line: number) =>
      setChecked((v) => {
        const n = new Set(v);
        if (n.has(line)) n.delete(line);
        else n.add(line);
        return n;
      }),
    [],
  );

  if (r.status === "success") return <Alert tone="success" title={r.message!}></Alert>;
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <input type="hidden" name="supplierId" value={supplierId} />
      {baseSupplierId && <input type="hidden" name="baseSupplierId" value={baseSupplierId} />}
      <input type="hidden" name="fileName" value={state.fileName} />
      <input type="hidden" name="effectiveDate" value={state.effectiveDate} />
      <input type="hidden" name="lines" value={payload} />
      <input type="hidden" name="basis" value={state.basis} />
      <input type="hidden" name="create" value={createPayload} />
      {state.accounts.map((id) => (
        <input key={id} type="hidden" name="account" value={id} />
      ))}
      <p className="text-xs text-muted">
        {state.supplierName && (
          <span className="mr-1 font-semibold text-fg" data-price-recognized>
            Fournisseur reconnu : {state.supplierName} ·
          </span>
        )}
        {state.fileName} ·{" "}
        {state.sheets.length
          ? `${pluriel(state.sheets.length, "feuille lue")} : ${state.sheets.join(", ")}`
          : state.headerLine
            ? `en-tête ligne ${state.headerLine}`
            : "lu sur la photo, vérifiez les prix"}{" "}
        · colonnes lues : {[state.columns.ref, state.columns.name, state.columns.price].filter(Boolean).join(", ")} ·{" "}
        {pluriel(state.rows.length, "ligne")}
      </p>
      <div className="flex flex-wrap gap-2 text-xs">
        {counts.strong > 0 && (
          <Badge tone="danger">
            {pluriel(counts.strong, "hausse")} &gt; {t} %
          </Badge>
        )}
        <Badge tone="warning">{pluriel(counts.up, "hausse")}</Badge>
        <Badge tone="success">{pluriel(counts.down, "baisse")}</Badge>
        {counts.unknown > 0 && (
          <Badge>{pluriel(counts.unknown, "ligne non applicable", "lignes non applicables")}</Badge>
        )}
      </div>
      {/* Tout cocher / Tout décocher (Jonas, 13/12/2026) : prix et nouveaux produits ensemble. */}
      <div className="flex gap-2" data-price-check-all>
        <button
          type="button"
          onClick={() => {
            setChecked(new Set(state.rows.filter(applicable).map((x) => x.line)));
            setCreating(new Set(state.rows.filter((x) => x.proposal).map((x) => x.line)));
          }}
          className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:border-border-strong"
        >
          Tout cocher
        </button>
        <button
          type="button"
          onClick={() => {
            setChecked(new Set());
            setCreating(new Set());
          }}
          className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:border-border-strong"
          data-price-uncheck-all
        >
          Tout décocher
        </button>
      </div>
      {counts.unit > 0 && (
        <Alert
          tone="warning"
          title={`${pluriel(counts.unit, "prix", "prix")} dans une autre unité que la fiche produit`}
        >
          <p className="text-sm" data-price-unit-doubt>
            Exemple : prix au carton pour un produit suivi au kilo. Ces lignes sont décochées. Cochez-les seulement si
            le nouveau prix affiché est le bon.
          </p>
        </Alert>
      )}
      {counts.strong > 0 && (
        <Alert
          tone="danger"
          title={`${pluriel(counts.strong, "produit augmente", "produits augmentent")} de plus de ${t} %`}
        >
          Vérifiez ces lignes avant d&apos;appliquer : erreur d&apos;unité, de colis, ou vraie hausse à négocier.
        </Alert>
      )}
      <div className="@container overflow-x-auto rounded-xl border border-border px-3 lg:px-0">
        <table
          data-phone-cards
          className="@max-3xl:table-cartes w-full border-collapse text-sm [&_td]:border-t [&_td]:border-border/60 [&_td]:px-3 [&_td]:py-2.5 [&_th]:bg-surface-2/70 [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted"
        >
          <thead>
            <tr>
              <th className="w-8">
                <span className="sr-only">Appliquer</span>
              </th>
              <th>Ligne du fichier</th>
              <th>Produit ALTAIR</th>
              <th className="text-right">Ancien prix</th>
              <th className="text-right">Nouveau prix</th>
              <th>TVA</th>
              <th className="text-right">Variation</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((x) => (
              <PriceRow
                key={x.line}
                row={x}
                status={STATUS[x.status]}
                checked={(applicable(x) ? checked : creating).has(x.line)}
                onToggle={applicable(x) ? toggle : toggleCreate}
                vat={vats[x.line]}
                vatOptions={state.vatOptions}
                onVat={chooseVat}
              />
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > shown && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-price-more>
          <Button type="button" variant="secondary" size="sm" onClick={() => setShown(shown + PAGE)}>
            Voir {Math.min(PAGE, rows.length - shown)} lignes de plus
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setShown(rows.length)}>
            Tout afficher
          </Button>
          <span className="text-muted">
            {shown} lignes affichées sur {rows.length}. Les lignes cochées plus bas seront aussi enregistrées.
          </span>
        </div>
      )}
      <p className="text-xs text-muted">
        Produit non reconnu : renseignez sa référence fournisseur ou un nom identique sur la fiche produit, puis
        relancez l&apos;import. Les factures restent la référence pour la valeur du stock.
      </p>
      {state.priceColumns && (
        <Alert
          tone="warning"
          title={`Ce document a jusqu'à ${state.priceColumns.count} prix par ligne : vous lisez la colonne ${state.priceColumns.chosen}.`}
        >
          <p className="text-sm">
            Prix au kilo ou au colis ? Vérifiez quelques lignes. Si ce n&apos;est pas la bonne colonne, choisissez-la
            au-dessus et relisez le document.
          </p>
          <label className="mt-2 flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" required className="h-4 w-4 accent-[var(--accent)]" data-price-column-ok />
            J&apos;ai vérifié que la colonne lue est le bon prix
          </label>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={p || (!selected.length && !toCreate.length)} data-price-apply>
          {toCreate.length
            ? `Enregistrer : ${selected.length} prix et ${toCreate.length} nouveau${toCreate.length > 1 ? "x" : ""} produit${toCreate.length > 1 ? "s" : ""}`
            : `Appliquer ${selected.length} prix`}
        </Button>
        {!selected.length && !toCreate.length && (
          <p className="text-xs text-muted">Cochez au moins une ligne pour continuer.</p>
        )}
        {r.status === "error" && <Alert tone="danger" title={r.message!} />}
      </div>
    </form>
  );
}
