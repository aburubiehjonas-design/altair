"use client";
/** Photos par lot : avancement, erreurs, images écartées et résultat. */
import { Alert } from "@/components/ui/primitives";
import { shortName } from "./lot-lecture";
import { type Lot } from "./lot-etat";

export function MessagesLot({ l }: { l: Lot }) {
  const { busy, error, aside, done } = l;
  return (
    <div aria-live="polite" className="space-y-3 empty:hidden">
      {busy && <Alert tone="info" title={busy} />}
      {error && <Alert tone="danger" title={error} />}
      {aside.length > 0 && (
        <Alert
          tone="warning"
          title={`${aside.length} image${aside.length > 1 ? "s" : ""} du fichier ne ${aside.length > 1 ? "seront" : "sera"} pas posée${aside.length > 1 ? "s" : ""} :`}
        >
          <ul className="mt-1 list-disc pl-5" data-photo-lot-aside>
            {aside.map((x, i) => (
              <li key={i} className="break-words">
                {shortName(x.file)} : {x.reason}
              </li>
            ))}
          </ul>
        </Alert>
      )}
      {done && (
        <Alert
          tone={done.failed.length ? "warning" : "success"}
          title={`${done.placed} photo${done.placed > 1 ? "s" : ""} posée${done.placed > 1 ? "s" : ""} sur vos produits.`}
        >
          {done.failed.length ? (
            <ul className="mt-1 list-disc pl-5">
              {done.failed.map((f) => (
                <li key={f.file}>
                  {shortName(f.file)} : {f.reason}
                </li>
              ))}
            </ul>
          ) : (
            `Elles s'affichent partout : Commander, panier, mercuriales, stock.${done.skipped ? ` ${done.skipped} déjà en place, pas reposée${done.skipped > 1 ? "s" : ""}.` : ""}`
          )}
        </Alert>
      )}
    </div>
  );
}
