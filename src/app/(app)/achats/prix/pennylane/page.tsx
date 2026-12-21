import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { pennylanePriceReview } from "@/lib/services/finance/pennylane-prices";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases";
import { formatUnitPrice } from "@/lib/finance";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { createItemAction, linkLabelAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Prix depuis Pennylane" };
const day = (d: string) => d.split("-").reverse().join("/");
const num = (v: string | null) => (v === null ? "—" : v.replace(".", ","));
const METHOD: Record<string, string> = { confirme: "confirmé", reference: "référence", libelle: "libellé" };
/** Nom proposé pour un nouvel article : libellé sans référence ni calibre en tête, première lettre en capitale. */
const suggestName = (label: string) => {
  const s = label
    .replace(/^[A-Z0-9./-]*\d[A-Z0-9./-]*\s+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return (s.charAt(0).toUpperCase() + s.slice(1)).slice(0, 120);
};
const guessUnit = (u: string | null) => {
  const n = (u ?? "").toLowerCase();
  return n.startsWith("kg") || n.startsWith("kilo")
    ? "kg"
    : n === "g" || n.startsWith("gr")
      ? "g"
      : n === "l" || n.startsWith("lit")
        ? "L"
        : n.startsWith("bout") || n === "btl"
          ? "bouteille"
          : n.startsWith("col")
            ? "colis"
            : "pièce";
};

export default async function PennylanePricesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.selection !== "all" ? scope.selection : null;
  const canEdit = hasPermission(s.ctx, "purchases.manage");
  const review = est ? await pennylanePriceReview(s.ctx, est) : null;
  const ok = typeof sp.ok === "string" ? sp.ok : null,
    err = typeof sp.err === "string" ? sp.err : null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Prix depuis Pennylane"
        description="Chaque ligne des factures fournisseurs lues dans Pennylane donne le prix de l'article correspondant, ramené à son unité de stock. Le coût des fiches techniques suit donc chaque nouvelle facture, sans saisie. Une ligne douteuse est à confirmer une seule fois : la correspondance sert ensuite pour toutes les factures de ce fournisseur."
        actions={
          <Link href="/achats/prix" className="text-sm text-muted hover:text-fg">
            ← Historique des prix
          </Link>
        }
      />
      {ok && (
        <div className="mb-4">
          <Alert tone="success" title={ok} />
        </div>
      )}
      {err && (
        <div className="mb-4">
          <Alert tone="danger" title={err} />
        </div>
      )}
      {scope.establishments.length > 1 && (
        <form className="mb-4 flex items-end gap-2">
          <div>
            <label htmlFor="pp-e" className="mb-1.5 block text-meta font-medium text-fg/90">
              Établissement
            </label>
            <Select id="pp-e" name="e" defaultValue={est ?? undefined} className="h-9 text-meta">
              {scope.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
          <SubmitOnChange />
          <button className={buttonClass("secondary", "sm")}>Afficher</button>
        </form>
      )}
      {!review ? (
        <EmptyState title="Aucun établissement">Créez un établissement et reliez Pennylane dans Connexions.</EmptyState>
      ) : !review.invoices ? (
        <EmptyState
          title="Aucune facture fournisseur lue"
          action={
            s.tablet ? undefined : (
              <Link href="/connect" className={buttonClass("secondary", "sm")}>
                Connexions
              </Link>
            )
          }
        >
          Reliez Pennylane à cet établissement : les lignes des factures fournisseurs des 120 derniers jours sont lues à
          chaque synchronisation.
        </EmptyState>
      ) : (
        <>
          <Card className="mb-6" data-pennylane-review>
            <CardTitle
              hint={`${pluriel(review.invoices, "facture lue")} · ${pluriel(review.linkedLines, "ligne reliée")}`}
            >
              {review.toConfirm.length
                ? `${pluriel(review.toConfirm.length, "libellé")} à confirmer`
                : "Tout est relié"}
            </CardTitle>
            {!review.toConfirm.length ? (
              <p className="text-sm text-muted">
                Chaque ligne de produit des factures est reliée à un article (les frais, remises et consignes sont
                ignorés).
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Libellé de la facture</th>
                      <th>Dernière facture</th>
                      <th>Article</th>
                    </tr>
                  </thead>
                  <tbody>
                    {review.toConfirm.map((r) => (
                      <tr key={r.key} data-confirm-row>
                        <td>
                          <span className="font-medium">{r.label}</span>
                          <br />
                          <span className="text-xs text-muted">
                            {r.supplier ?? "Fournisseur inconnu"}
                            {r.occurrences > 1 ? ` · ${r.occurrences} lignes` : ""}
                          </span>
                        </td>
                        <td className="text-xs whitespace-nowrap">
                          {day(r.lastDate)}
                          <br />
                          <span className="num">
                            {num(r.quantity)} {r.unit ?? ""} ·{" "}
                            {r.unitPriceHt
                              ? `${num(r.unitPriceHt)} € HT`
                              : r.lineHt
                                ? `${num(r.lineHt)} € HT la ligne`
                                : "prix illisible"}
                          </span>
                        </td>
                        <td className="min-w-[20rem]">
                          {canEdit ? (
                            <>
                              <form action={linkLabelAction} className="flex flex-wrap items-center gap-2">
                                <input type="hidden" name="establishmentId" value={est!} />
                                <input type="hidden" name="supplier" value={r.supplier ?? ""} />
                                <input type="hidden" name="label" value={r.label} />
                                <Select
                                  name="itemId"
                                  defaultValue={r.suggestions[0]?.itemId ?? ""}
                                  aria-label={`Article pour ${r.label}`}
                                  className="h-9 max-w-[16rem] text-meta"
                                  required
                                >
                                  <option value="" disabled>
                                    Choisir un article…
                                  </option>
                                  {r.suggestions.length > 0 && (
                                    <optgroup label="Suggestions">
                                      {r.suggestions.map((x) => (
                                        <option key={x.itemId} value={x.itemId}>
                                          {x.name} ({x.unit}) · {Math.round(x.score * 100)} %
                                        </option>
                                      ))}
                                    </optgroup>
                                  )}
                                  <optgroup label="Tous les articles">
                                    {review.items.map((i) => (
                                      <option key={i.id} value={i.id}>
                                        {i.name} ({i.unit})
                                      </option>
                                    ))}
                                  </optgroup>
                                  <option value="ignore">Pas un produit stocké (ignorer)</option>
                                </Select>
                                <button className={buttonClass("primary", "sm")}>Relier</button>
                              </form>
                              <details className="mt-2 text-xs">
                                <summary className="cursor-pointer text-accent">Créer l&apos;article</summary>
                                <form action={createItemAction} className="mt-2 flex flex-wrap items-center gap-2">
                                  <input type="hidden" name="establishmentId" value={est!} />
                                  <input type="hidden" name="supplier" value={r.supplier ?? ""} />
                                  <input type="hidden" name="label" value={r.label} />
                                  <Input
                                    name="name"
                                    defaultValue={suggestName(r.label)}
                                    aria-label="Nom de l'article"
                                    className="h-9 w-48 text-meta"
                                    required
                                    minLength={2}
                                    maxLength={120}
                                  />
                                  <Select
                                    name="unit"
                                    defaultValue={guessUnit(r.unit)}
                                    aria-label="Unité de stock"
                                    className="h-9 text-meta"
                                  >
                                    {PURCHASE_UNITS.map((u) => (
                                      <option key={u} value={u}>
                                        {u}
                                      </option>
                                    ))}
                                  </Select>
                                  <Select
                                    name="category"
                                    defaultValue="food"
                                    aria-label="Catégorie"
                                    className="h-9 text-meta"
                                  >
                                    <option value="food">Alimentaire</option>
                                    <option value="beverage">Boisson</option>
                                  </Select>
                                  <button className={buttonClass("secondary", "sm")}>Créer et relier</button>
                                </form>
                              </details>
                            </>
                          ) : (
                            <span className="text-xs text-muted">
                              {r.suggestions[0] ? `Suggestion : ${r.suggestions[0].name}` : "Aucune suggestion"}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card>
            <CardTitle hint="Dernière facture Pennylane de chaque article, prix par unité de stock">
              Prix tirés des factures
            </CardTitle>
            {!review.latest.length ? (
              <p className="text-sm text-muted">
                Rien pour l&apos;instant : aucune ligne de facture n&apos;est encore reliée à un article.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className={tableClass} data-pennylane-prices>
                  <thead>
                    <tr>
                      <th>Article</th>
                      <th className="text-right">Prix HT</th>
                      <th>Fournisseur, date</th>
                      <th>Libellé lu</th>
                      <th className="text-right">Lignes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {review.latest.map((l) => (
                      <tr key={l.itemId}>
                        <td>
                          <Link href={`/achats/prix/${l.itemId}`} className="font-medium hover:text-accent">
                            {l.name}
                          </Link>
                        </td>
                        <td className="num text-right whitespace-nowrap">
                          {formatUnitPrice(l.price)} / {l.unit}
                        </td>
                        <td className="text-xs">
                          {l.supplier ?? "—"}
                          <br />
                          <span className="text-muted">{day(l.date)}</span>
                        </td>
                        <td className="text-xs">
                          {l.label} <Badge tone="neutral">{METHOD[l.method] ?? l.method}</Badge>
                        </td>
                        <td className="num text-right">{l.lines}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}
