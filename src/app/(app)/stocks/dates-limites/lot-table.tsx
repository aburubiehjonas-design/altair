"use client";
/**
 * Lots suivis avec date limite (audit 360°, chantier 10, tour 23). Avec 900 lots, la page pesait 5 Mo : chaque ligne partait
 * deux fois, avec son formulaire et ses choix. Le serveur envoie les textes déjà mis en forme et les 30 premiers lots, les
 * plus urgents ; les autres s'écrivent juste après l'ouverture.
 */
import { deNom } from "@/lib/format/lieu";
import Link from "next/link";
import { memo, useEffect, useRef } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { KeptSelect } from "@/components/ui/kept-select";
import { PHONE_CARDS_LONGUES, PHONE_CARDS_TABLETTE, vide } from "@/components/ui/phone-cards";
import { PresDeLecran } from "@/components/ui/pres-de-lecran";
import { Badge, buttonClass, tableClass } from "@/components/ui/primitives";
import { useStaged } from "@/components/ui/use-staged";
import { closeExpiryLotAction } from "./actions";

const small = buttonClass("secondary", "sm") + " h-8 text-xs";

export interface LotView {
  id: string;
  itemId: string;
  name: string;
  kind: string;
  expires: string;
  tone?: "danger" | "warning" | "success";
  state: string;
  received: string;
  /** Null : stock du produit inconnu. */
  remaining: string | null;
  receivedOn: string;
  fromOrder: boolean;
  lotNumber: string | null;
  reason: string;
  /** Adresse de la déclaration de perte, pour un lot à traiter. */
  loss: string | null;
}

export function LotTable({
  rows,
  establishmentId,
  canManage,
  reasons,
}: {
  rows: readonly LotView[];
  establishmentId: string;
  canManage: boolean;
  reasons: readonly { code: string; label: string }[];
}) {
  const n = useStaged(rows.length, 30, 120, 5);
  // Venu d'une alerte (« #lot-… ») sur un lot pas encore écrit : la page descend jusqu'à lui dès qu'il arrive.
  const target = useRef<string | null>(null);
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id.startsWith("lot-") && !document.getElementById(id)) target.current = id;
  }, []);
  useEffect(() => {
    const el = target.current && document.getElementById(target.current);
    if (!el) return;
    target.current = null;
    el.scrollIntoView();
  }, [n]);
  return (
    <div className="overflow-x-auto">
      <table
        className={`${tableClass} ${PHONE_CARDS_TABLETTE} ${PHONE_CARDS_LONGUES} [--carte:14.75rem] md:[--carte:10.5rem]`}
      >
        <thead>
          <tr>
            <th>Produit</th>
            <th>Date limite</th>
            <th>État</th>
            <th className="text-right">Reçu</th>
            <th className="text-right">Reste estimé</th>
            <th>Réception</th>
            <th>Lot</th>
            {canManage && <th>Clore</th>}
          </tr>
        </thead>
        <tbody>
          {(n < rows.length ? rows.slice(0, n) : rows).map((r, i) => (
            <LotRow
              key={r.id}
              debut={i < 30}
              r={r}
              establishmentId={establishmentId}
              canManage={canManage}
              reasons={reasons}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Un lot : gardé tel quel pendant que les lots suivants s'écrivent (900 lots redessinés à chaque paquet, tour 59). */
const LotRow = memo(function LotRow({
  debut,
  r,
  establishmentId,
  canManage,
  reasons,
}: {
  /** Parmi les 30 premiers, écrits par le serveur. */
  debut: boolean;
  r: LotView;
  establishmentId: string;
  canManage: boolean;
  reasons: readonly { code: string; label: string }[];
}) {
  return (
    <tr id={`lot-${r.id}`} data-expiry={r.name}>
      <td>
        <Link
          prefetch={false}
          href={`/stocks/produits/${r.itemId}?e=${establishmentId}`}
          className="font-medium hover:text-accent"
        >
          {r.name}
        </Link>
      </td>
      <td data-label="Date limite" className="num">
        <div className="min-w-0">
          <span className="text-xs text-muted">{r.kind}</span> {r.expires}
        </div>
      </td>
      <td data-label="État">
        <Badge tone={r.tone}>{r.state}</Badge>
      </td>
      <td data-label="Reçu" className="num text-right">
        {r.received}
      </td>
      <td data-label="Reste estimé" className="num text-right">
        <div className="min-w-0">
          {r.remaining ?? (
            <span
              data-manque="Produit jamais compté, ou laissé vide au dernier inventaire : stock inconnu."
              className="text-xs text-muted"
              title="Produit jamais compté, ou laissé vide au dernier inventaire : stock inconnu"
            >
              Donnée manquante
            </span>
          )}
        </div>
      </td>
      <td data-label="Réception" className="text-muted">
        <div className="min-w-0">
          {r.receivedOn}
          {r.fromOrder && <span className="ml-1 text-xs">commande</span>}
        </div>
      </td>
      <td data-label="Lot" className={`text-muted ${vide(!r.lotNumber)}`}>
        {r.lotNumber ?? "—"}
      </td>
      {canManage && (
        <td className="case-pleine">
          <div className="flex flex-wrap items-center gap-2">
            <PresDeLecran className="h-11 w-76 max-w-full md:h-8 md:w-72" deja={debut}>
              <ActionForm
                action={closeExpiryLotAction}
                hidden={{ id: r.id }}
                submit="Clore"
                pending="…"
                confirm={`Clore ce lot ${deNom(r.name)} ? Il sort des dates limites et ne peut pas être rouvert.`}
                className="flex items-center gap-1 space-y-0"
                buttonClass={small}
              >
                <KeptSelect
                  name="reason"
                  aria-label={`Motif de clôture ${r.name}`}
                  defaultValue={r.reason}
                  className="h-8 rounded-btn border border-border px-2 text-xs text-fg"
                >
                  {reasons.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </KeptSelect>
              </ActionForm>
            </PresDeLecran>
            {r.loss && (
              <Link
                prefetch={false}
                href={r.loss}
                className="inline-flex items-center py-1.5 text-xs text-accent hover:underline"
              >
                Déclarer une perte
              </Link>
            )}
          </div>
        </td>
      )}
    </tr>
  );
});
