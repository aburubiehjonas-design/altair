"use client";
import { PRICE_TO_CONFIRM, isUnpriced } from "@/lib/purchasing/unpriced-note";
import { unitCount } from "@/lib/format/quantite";
import { AlertTriangle, Check } from "lucide-react";
import { Alert, Button, Label, Select } from "@/components/ui/primitives";
import { D, formatUnitPrice } from "@/lib/finance";
import { writeStored } from "@/lib/react/use-stored";
import { norm, okNum } from "./formulaire-commun";
import { type Reception, type ReceptionLine } from "./reception-etat";

/** Réception commencée puis quittée : la reprendre ou repartir de zéro. */
export function ReceptionDraftNotice({ r }: { r: Reception }) {
  const { draftKey, found, setDone, setDraftSeen, setExtra, setTemps, setVals } = r;
  if (!found) return null;
  return (
    <Alert tone="warning" title="Une réception commencée a été retrouvée sur cet appareil">
      <div className="mt-2 flex flex-wrap gap-2" data-reception-draft>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            setVals((v) => ({ ...v, ...found.vals }));
            setTemps(found.temps);
            setExtra(found.extra);
            setDone(new Set(found.done));
            setDraftSeen(true);
          }}
        >
          Reprendre
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            writeStored(draftKey, null);
            setDraftSeen(true);
          }}
        >
          Recommencer
        </Button>
      </div>
    </Alert>
  );
}

/** Un produit de la livraison : ses valeurs envoyées, et le bouton qui ouvre sa fenêtre. */
export function ReceptionRow({ r, l, haccp }: { r: Reception; l: ReceptionLine; haccp: boolean }) {
  const { done, extra, openWindow, sentP, sentQ, signedTemp, temps, tooWarm, vals } = r;
  const v = vals[l.id]!,
    x = extra[l.id] ?? {};
  const less = okNum(v.q) && new D(norm(v.q)).lt(l.quantity);
  const gap = okNum(v.q) && !new D(norm(v.q)).eq(l.quantity);
  const priceGap = okNum(v.p) && !new D(norm(v.p)).eq(l.unitPriceHt);
  // Commandé sans prix : le prix livré n'est pas un écart (C03-290).
  const unpriced = isUnpriced(l.unitPriceHt);
  const bad = less || (!unpriced && okNum(v.p) && new D(norm(v.p)).gt(l.unitPriceHt)) || tooWarm(l);
  return (
    <li>
      <input type="hidden" name={`ro:${l.id}`} value={l.base.quantity} />
      <input type="hidden" name={`rq:${l.id}`} value={sentQ(l, v.q)} />
      <input type="hidden" name={`rp:${l.id}`} value={sentP(l, v.p)} />
      <input type="hidden" name={`rn:${l.id}`} value={x.note ?? ""} />
      <input type="hidden" name={`rk:${l.id}`} value={x.kind ?? "dlc"} />
      <input type="hidden" name={`rd:${l.id}`} value={x.dlc ?? ""} />
      <input type="hidden" name={`rl:${l.id}`} value={x.lot ?? ""} />
      {haccp && l.temp && (
        <>
          <input type="hidden" name={`rc:${l.id}`} value={l.temp.category} />
          <input type="hidden" name={`rt:${l.id}`} value={signedTemp(l, temps[l.id] ?? "") ?? ""} />
        </>
      )}
      <button
        type="button"
        onClick={() => openWindow(l.id)}
        data-reception-line={l.name}
        data-state={bad ? "ecart" : done.has(l.id) ? "conforme" : "a_valider"}
        className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left touch-manipulation ${bad ? "border-danger/50 bg-danger/5" : done.has(l.id) ? "border-success/40 bg-success/5" : "border-border bg-surface hover:border-accent"}`}
      >
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{l.name}</span>
          <span className="num block text-xs text-muted">
            Commandé {unitCount(l.quantity, l.unit)}
            {l.size && ` de ${unitCount(l.size.toString(), l.base.unit)}`} ·{" "}
            {unpriced ? `prix ${PRICE_TO_CONFIRM}` : `${formatUnitPrice(l.unitPriceHt)} HT`}
            {!unpriced && l.size && ` le ${l.unit.toLowerCase()}`}
            {(gap || priceGap) && (
              <>
                {" "}
                <span className="whitespace-nowrap">
                  · reçu {okNum(v.q) ? unitCount(norm(v.q), l.unit) : `${v.q} ${l.unit}`}
                </span>
                {priceGap && ` à ${okNum(v.p) ? formatUnitPrice(norm(v.p)) : `${v.p.trim() || "…"} €`}`}
              </>
            )}
            {temps[l.id]?.trim() && <> · {signedTemp(l, temps[l.id]!)!.replace(".", ",")} °C</>}
            {x.note && <> · « {x.note} »</>}
          </span>
        </span>
        {bad ? (
          <span className="flex items-center gap-1 text-xs font-bold text-danger">
            <AlertTriangle className="h-4 w-4" aria-hidden />
            Écart
          </span>
        ) : done.has(l.id) ? (
          <span className="text-xs font-bold text-success">
            <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Conforme
          </span>
        ) : (
          <span className="text-xs font-semibold text-muted">Conforme</span>
        )}
      </button>
    </li>
  );
}

/** État des emballages et étiquettes, déclaré par la personne qui reçoit. */
export function ReceptionVisual({ r }: { r: Reception }) {
  const { setVisual, visual } = r;
  return (
    <div className="max-w-sm" data-reception-visual>
      <Label htmlFor="r-visual">Emballages et étiquettes</Label>
      <Select id="r-visual" name="rpk" value={visual} onChange={(e) => setVisual(e.target.value)}>
        <option value="">Non vérifiés</option>
        <option value="ok">Vérifiés : intacts et lisibles</option>
        <option value="ko">Problème constaté (emballage ou étiquette)</option>
      </Select>
      {visual === "ko" && (
        <p className="mt-1.5 text-xs text-muted" role="status">
          Un écart sera ouvert au registre HACCP et les responsables seront prévenus. Touchez le produit concerné
          ci-dessus pour écrire ce que vous avez vu.
        </p>
      )}
    </div>
  );
}
