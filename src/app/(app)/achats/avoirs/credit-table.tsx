"use client";
/**
 * Demandes d'avoir (audit 360°, chantier 10, tour 23) : l'historique s'allonge d'année en année et chaque ligne partait deux
 * fois. Le serveur envoie les textes déjà mis en forme et les 30 premières demandes ; les autres s'écrivent juste après
 * l'ouverture. L'en-tête vient de la page.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { PHONE_CARDS_LONGUES, PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import { Badge, tableClass } from "@/components/ui/primitives";
import { useStaged } from "@/components/ui/use-staged";

type Tone = Parameters<typeof Badge>[0]["tone"];

export interface CreditView {
  id: string;
  number: string;
  /** Écrit seulement quand il y a plusieurs établissements. */
  establishment: string | null;
  date: string;
  supplier: string;
  order: string;
  asked: string;
  received: string;
  remaining: string;
  tone: Tone;
  status: string;
  /** « sans réponse depuis 9 jours », ou null. */
  waiting: string | null;
}

export function CreditTable({ rows, children }: { rows: readonly CreditView[]; children: ReactNode }) {
  const n = useStaged(rows.length, 30, 120);
  return (
    <table
      className={`${tableClass} ${PHONE_CARDS_TROIS} ${PHONE_CARDS_LONGUES} [--carte:10.25rem] md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5`}
    >
      {children}
      <tbody>
        {(n < rows.length ? rows.slice(0, n) : rows).map((r) => (
          <tr key={r.id}>
            <td className="case-large -order-2">
              {/* Audit Achats 21/12 (4 tours) : numéros sur une ligne (« DA- / 2026- / 0001 » sur tablette). */}
              <Link
                prefetch={false}
                href={`/achats/avoirs/${r.id}`}
                className="whitespace-nowrap font-medium text-accent hover:underline"
              >
                {r.number}
              </Link>
              {r.establishment && <p className="text-xs text-muted">{r.establishment}</p>}
            </td>
            <td className="num" data-label="Date">
              {r.date}
            </td>
            {/* Tour 13 (v0.865) : nom de fournisseur très long sur 2 lignes au plus (9 lignes et hors de l'écran avant). */}
            <td className="case-large" title={r.supplier} data-label="Fournisseur">
              <span className="line-clamp-2 min-w-32 break-words">{r.supplier}</span>
            </td>
            <td className="case-large whitespace-nowrap text-muted md:empty:before:content-['—']" data-label="Commande">
              {r.order}
            </td>
            <td className="num text-right" data-label="Demandé HT">
              {r.asked}
            </td>
            <td
              className="num text-right md:empty:before:text-muted md:empty:before:content-['—']"
              data-label="Reçu HT"
            >
              {r.received}
            </td>
            <td className="num text-right" data-label="Reste HT">
              {r.remaining}
            </td>
            <td data-label="Statut" className="-order-1">
              <Badge tone={r.tone}>{r.status}</Badge>
              {r.waiting && <p className="mt-0.5 text-xs text-warning">{r.waiting}</p>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
