import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { FormPending } from "@/components/ui/form-pending";
import { Ensuite } from "@/components/ui/ensuite";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { lireMessage } from "@/lib/web/message-signe";
import { hasPermission } from "@/lib/auth/permissions";
import { pennylanePriceReview } from "@/lib/services/finance/pennylane-prices";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { formatQuantity, formatUnitPrice } from "@/lib/finance";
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
import { ItemSelect, ItemsProvider } from "./item-select";
import { createItemAction, linkLabelAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Prix depuis Pennylane" };
const day = (d: string) => d.split("-").reverse().join("/");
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
  const ok = lireMessage(s.user.id, sp.ok),
    err = lireMessage(s.user.id, sp.err);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Prix depuis Pennylane"
        description="ALTAIR lit les prix dans vos factures Pennylane et met à jour chaque produit. Le coût de vos plats suit donc tout seul. Une ligne douteuse ? Confirmez-la une fois : ALTAIR s'en souvient pour les prochaines factures de ce fournisseur."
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
            <label htmlFor="pp-e" className="mb-1.5 block text-meta font-medium text-fg">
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
          <button data-soc-fallback className={buttonClass("secondary", "sm")}>
            Afficher
          </button>
        </form>
      )}
      {!review ? (
        <EmptyState title="Aucun établissement">Créez un établissement et reliez Pennylane dans Connexions.</EmptyState>
      ) : !review.invoices ? (
        <EmptyState
          title="Aucune facture fournisseur lue"
          action={
            s.tablet ? undefined : (
              <LienIci href="/administration/connexions" className={buttonClass("secondary", "sm")}>
                Connexions
              </LienIci>
            )
          }
        >
          Reliez Pennylane à cet établissement : les lignes des factures fournisseurs des 120 derniers jours sont lues à
          chaque lecture.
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
              <ItemsProvider items={review.items}>
                <div className="overflow-x-auto">
                  {/* Téléphone : une carte par libellé (le bouton « Relier » sortait de l'écran, audit 23/12). */}
                  <table
                    className={`${tableClass} max-md:[&_tbody_tr]:block max-md:[&_tbody_tr]:border-b max-md:[&_tbody_tr]:border-border max-md:[&_tbody_tr]:py-2 max-md:[&_td]:block max-md:[&_td]:border-0 max-md:[&_td]:py-1 max-md:[&_thead]:sr-only`}
                  >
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
                              {/* Prix au format français (avant : « 2,1 € » et « 29,0000 € » bruts de la facture). */}
                              {r.quantity !== null && `${formatQuantity(r.quantity)} ${r.unit ?? ""} · `}
                              {r.unitPriceHt
                                ? `${formatUnitPrice(r.unitPriceHt)} HT`
                                : r.lineHt
                                  ? `${formatUnitPrice(r.lineHt)} HT la ligne`
                                  : "prix illisible"}
                            </span>
                          </td>
                          <td className="md:min-w-80">
                            {canEdit ? (
                              <>
                                <form action={linkLabelAction} className="flex flex-wrap items-center gap-2">
                                  <FormPending />
                                  <input type="hidden" name="establishmentId" value={est!} />
                                  <input type="hidden" name="supplier" value={r.supplier ?? ""} />
                                  <input type="hidden" name="label" value={r.label} />
                                  <ItemSelect
                                    label={r.label}
                                    suggestions={r.suggestions.map((x) => ({
                                      itemId: x.itemId,
                                      name: x.name,
                                      unit: x.unit,
                                      pct: Math.round(x.score * 100),
                                    }))}
                                  />
                                  <button className={buttonClass("primary", "sm")}>Relier</button>
                                </form>
                                <details className="mt-2 text-xs">
                                  <summary className="cursor-pointer text-accent">Créer l&apos;article</summary>
                                  <form action={createItemAction} className="mt-2 flex flex-wrap items-center gap-2">
                                    <FormPending />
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
              </ItemsProvider>
            )}
          </Card>
          <Ensuite telephone>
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
                  <table className={`${tableClass} ${PHONE_CARDS}`} data-pennylane-prices>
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
                          <td data-label="Prix HT" className="num text-right whitespace-nowrap">
                            {formatUnitPrice(l.price)} / {l.unit}
                          </td>
                          <td data-label="Fournisseur, date" className="text-xs">
                            <div className="min-w-0 max-md:text-right">
                              {l.supplier ?? "—"}
                              <br />
                              <span className="text-muted">{day(l.date)}</span>
                            </div>
                          </td>
                          <td data-label="Libellé lu" className="text-xs">
                            <div className="min-w-0 max-md:text-right">
                              {l.label} <Badge tone="neutral">{METHOD[l.method] ?? l.method}</Badge>
                            </div>
                          </td>
                          <td data-label="Lignes" className="num text-right">
                            {l.lines}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </Ensuite>
        </>
      )}
    </>
  );
}
