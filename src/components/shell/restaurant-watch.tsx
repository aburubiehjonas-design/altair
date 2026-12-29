"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { CLE_COMPTE } from "@/lib/web/onglet-du-compte";

/**
 * Deux onglets, deux restaurants (audit du 23/12, tour 31) : le restaurant choisi vaut pour tout le navigateur. L'onglet resté
 * sur le premier continue de l'afficher, puis passe au second dès le premier enregistrement ou lien. Il prévient donc aussitôt.
 * Une page dont l'adresse porte son restaurant (« ?e= ») n'est pas concernée.
 */
export function RestaurantWatch({ owner, chosen }: { owner: string; chosen: string }) {
  const [other, setOther] = useState<string | null>(null);
  const pinned = !!useSearchParams().get("e");
  const mine = `${owner}|${chosen}`;
  useEffect(() => {
    try {
      if (localStorage.getItem(CLE_COMPTE) !== mine) localStorage.setItem(CLE_COMPTE, mine);
    } catch {
      // Stockage refusé (navigation privée) : pas d'avertissement possible.
    }
    // Même compte seulement : un autre compte ou une autre société a déjà son message (`SessionWatch`).
    const onStorage = (e: StorageEvent) => {
      if (e.key === CLE_COMPTE && e.newValue?.startsWith(`${owner}|`)) setOther(e.newValue);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [mine, owner]);

  if (!other || other === mine || pinned) return null;
  return (
    <div
      role="alert"
      data-restaurant-watch
      className="fixed inset-x-0 top-[var(--encoche-haut,env(safe-area-inset-top))] z-[69] flex justify-center p-3 print:hidden"
    >
      <div className="flex w-full max-w-xl flex-wrap items-center gap-3 rounded-2xl border border-warning/40 bg-surface px-4 py-3 text-sm text-fg shadow-float">
        <TriangleAlert className="h-5 w-5 shrink-0 text-warning" aria-hidden />
        <p className="min-w-0 flex-1 basis-60">
          Vous avez choisi un autre restaurant dans un autre onglet. Cette page montre encore le précédent :
          rechargez-la avant de continuer.
        </p>
        <button
          type="button"
          onClick={() => location.reload()}
          className="inline-flex min-h-11 items-center rounded-btn bg-accent px-4 font-semibold text-white"
        >
          Recharger
        </button>
      </div>
    </div>
  );
}
