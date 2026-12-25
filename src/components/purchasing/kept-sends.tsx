"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { ChevronRight, CloudOff } from "lucide-react";
import { readStored, subscribeStored, writeStored } from "@/lib/react/use-stored";
import { auteurDe, compteOuvert } from "@/lib/web/compte-ouvert";
import { OFFLINE_SEND_PREFIX, keptSends, readKeptForm, type KeptSend } from "@/lib/purchasing/offline-send";

const TEXT = {
  reception: [
    "Une réception attend sur cet appareil : ouvrir pour l'envoyer",
    "Une réception a été refusée au retour du réseau : ouvrir pour la corriger",
  ],
  inventaire: [
    "Un comptage attend sur cet appareil : ouvrir pour l'envoyer",
    "Un comptage a été refusé au retour du réseau : ouvrir pour le corriger",
  ],
} as const;
const read = () => {
  try {
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(OFFLINE_SEND_PREFIX))
      .sort()
      .join("\n");
  } catch {
    return ""; /* stockage indisponible */
  }
};

/**
 * Réception ou comptage gardé sur l'appareil (chantier appli Commande, 23/12/2026) : il part depuis son écran. Quitté avant
 * le retour du réseau (appli fermée, autre page), rien ne le rappelait : la livraison restait « à recevoir ».
 */
export function KeptSends() {
  const raw = useSyncExternalStore(subscribeStored, read, () => "");
  const pathname = usePathname();
  const list = useMemo(
    () =>
      keptSends(raw ? raw.split("\n") : []).filter(
        // Saisie d'une autre société ouverte sur le même appareil : son écran n'existe pas ici, elle attend son compte.
        (k) => k.path !== pathname && auteurDe(readKeptForm(readStored(k.key))?.account, compteOuvert()) !== "ailleurs",
      ),
    [raw, pathname],
  );
  if (!list.length) return null;
  return (
    <ul className="mb-4 space-y-2 print:hidden" data-kept-sends>
      {list.map((k) => (
        <li key={k.key}>
          <Link
            href={k.href}
            className="flex min-h-12 items-center gap-3 rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm font-medium touch-manipulation"
          >
            <CloudOff className="h-5 w-5 shrink-0 text-warning" aria-hidden />
            <span className="min-w-0 flex-1">{TEXT[k.kind][k.refused ? 1 : 0]}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * Saisie gardée pour une commande déjà reçue (ou un inventaire déjà validé) par quelqu'un d'autre : son écran d'envoi
 * n'existe plus, elle ne partira jamais. On le dit et on la retire d'un geste.
 */
export function KeptSendLeft({ kind, id }: { kind: KeptSend["kind"]; id: string }) {
  const raw = useSyncExternalStore(subscribeStored, read, () => "");
  const key = `${OFFLINE_SEND_PREFIX}${kind}.${id}`;
  // Brouillon de saisie de cet écran, devenu inutile.
  useEffect(() => writeStored(`altair.${kind}.${id}`, null), [kind, id]);
  if (!raw.split("\n").includes(key)) return null;
  return (
    <div
      className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm print:hidden"
      data-kept-left
    >
      <p className="min-w-0 flex-1 basis-60 font-medium">
        {kind === "reception"
          ? "Une réception de cette commande était gardée sur cet appareil, mais la commande n'est plus à recevoir : elle ne partira pas."
          : "Un comptage de cet inventaire était gardé sur cet appareil, mais l'inventaire est déjà validé : il ne partira pas."}
      </p>
      <button
        type="button"
        onClick={() => {
          writeStored(key, null);
          writeStored(`${key}.refus`, null);
        }}
        className="min-h-11 rounded-btn border border-border bg-surface px-4 font-semibold touch-manipulation"
      >
        Retirer
      </button>
    </div>
  );
}
