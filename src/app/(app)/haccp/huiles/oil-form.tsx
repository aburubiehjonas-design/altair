"use client";
import { tauxTape, temperatureTapee } from "@/lib/haccp/offline-queue";
import { useEffect, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { recordOilAction } from "../actions";
import {
  HACCP_WAIT_MS,
  TECHNICAL_FAILURE,
  isOffline,
  keepOffline,
  messageGarde,
  useEnvoiGarde,
  useMessageGarde,
} from "../offline-sync";
import { avecDelai, sansCoupure, serveurEnPanne } from "@/lib/web/coupure-reseau";
import { oilFromForm, oilProblem } from "@/lib/haccp/offline-actions";
import { Alert, Input, Label } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { tonReponse } from "@/lib/haccp/ton-reponse";

const idle: FormState = { status: "idle", message: null };

export function OilForm({
  establishmentId,
  fryers,
  kinds,
  polarMax,
  tempMax,
}: {
  establishmentId: string;
  fryers: { id: string; name: string }[];
  kinds: readonly { code: string; label: string }[];
  polarMax: string;
  tempMax: string;
}) {
  // HX-18 (v0.614) : sans réseau (ou serveur injoignable), le contrôle est gardé sur l'appareil avec son heure réelle
  // et envoyé tout seul au retour du réseau (bandeau en haut des pages HACCP), comme le refroidissement.
  const [s, action, pending] = useEnvoiGarde(
    sansCoupure(async (prev: FormState, fd: FormData): Promise<FormState> => {
      // Tour 12 HACCP (v0.880) : même identifiant d'appareil pour l'envoi et la copie gardée, jamais compté deux fois.
      const clientRef = crypto.randomUUID();
      fd.set("clientRef", clientRef);
      const keep = (): FormState => {
        const name = fryers.find((f) => f.id === String(fd.get("equipmentId") ?? ""))?.name ?? "friteuse";
        const a = oilFromForm(fd, establishmentId, name, () => clientRef, new Date());
        return a && keepOffline(a)
          ? { status: "success", message: messageGarde("contrôle gardé", "envoyé") }
          : { status: "error", message: "Pas de réseau et stockage indisponible : notez le contrôle et refaites-le." };
      };
      const refusal = oilProblem(fd, tempMax, polarMax);
      if (refusal) return { status: "error", message: refusal };
      if (isOffline()) return keep();
      try {
        const r = await avecDelai(recordOilAction(prev, fd), HACCP_WAIT_MS);
        return r?.status === "error" && r.message === TECHNICAL_FAILURE ? keep() : r;
      } catch (e) {
        if (e instanceof TypeError || serveurEnPanne(e)) return keep(); // réseau coupé, ou ALTAIR en panne
        throw e;
      }
    }),
    idle,
  );
  const message = useMessageGarde(s);
  const actionSubmit = useKeptSubmit(s, action, { offline: true });
  const [fryer, setFryer] = useState(fryers[0]?.id ?? "");
  const [kind, setKind] = useState("controle");
  const [temp, setTemp] = useState("");
  const [polar, setPolar] = useState("");
  const ref = useRef<HTMLFormElement>(null);
  if (useChanged(s) && s.status === "success") {
    setTemp("");
    setPolar("");
  }
  useEffect(() => {
    if (s.status === "success") {
      ref.current?.reset();
    }
  }, [s]);
  // Seulement pour un contrôle : « Changement d'huile » touché après une valeur haute ne demande rien (C01-189).
  const out =
    kind === "controle" && (temperatureTapee(temp) > temperatureTapee(tempMax) || tauxTape(polar) > tauxTape(polarMax));
  const big = "h-12 text-base";
  return (
    <form ref={ref} action={action} onSubmit={actionSubmit} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="equipmentId" value={fryer} />
      <input type="hidden" name="kind" value={kind} />
      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-meta font-medium text-fg">Friteuse</legend>
        <div className="grid grid-cols-2 gap-2">
          {fryers.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={fryer === f.id}
              onClick={() => setFryer(f.id)}
              className={`min-h-12 rounded-btn border px-2 py-1 text-sm [overflow-wrap:anywhere] font-medium ${fryer === f.id ? "border-accent bg-accent-soft" : "border-border"}`}
            >
              {f.name}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-meta font-medium text-fg">Type</legend>
        <div className="flex gap-2">
          {kinds.map((k, i) => (
            <button
              key={k.code}
              type="button"
              aria-pressed={kind === k.code}
              onClick={() => setKind(k.code)}
              className={`min-h-12 flex-auto rounded-btn border px-1 text-xs font-medium ${i ? "" : "shrink-0"} ${kind === k.code ? "border-accent bg-accent-soft" : "border-border"}`}
            >
              {k.label.split(" (")[0]}
            </button>
          ))}
        </div>
      </fieldset>
      {kind === "controle" && (
        <div className="grid grid-cols-2 items-end gap-3">
          <div>
            <Label htmlFor="oil-t">Température (°C)</Label>
            <Input
              id="oil-t"
              name="temperature"
              className={big}
              inputMode="decimal"
              value={temp}
              onChange={(e) => setTemp(e.target.value)}
              placeholder={`≤ ${tempMax}`}
            />
          </div>
          <div>
            <Label
              htmlFor="oil-p"
              aide="Le chiffre affiché par le testeur d'huile. Au-delà de 25 %, l'huile doit être changée. Sans testeur, laissez vide."
            >
              Composés polaires (%)
            </Label>
            <Input
              id="oil-p"
              name="polarPct"
              className={big}
              inputMode="decimal"
              value={polar}
              onChange={(e) => setPolar(e.target.value)}
              placeholder={`≤ ${polarMax}`}
            />
          </div>
        </div>
      )}
      {out && (
        <div>
          <Label htmlFor="oil-a" required>
            Action corrective
          </Label>
          <Input
            id="oil-a"
            name="correctiveAction"
            required
            className={`${big} border-danger`}
            maxLength={500}
            placeholder="Ex. huile changée, thermostat baissé"
          />
        </div>
      )}
      <div>
        <Label htmlFor="oil-c">Commentaire</Label>
        <Input id="oil-c" name="comment" className={big} maxLength={500} />
      </div>
      <div aria-live="polite">{message && <Alert tone={tonReponse(s.status, message)} title={message} />}</div>
      <button
        type="submit"
        disabled={pending || !fryer}
        className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white hover:bg-accent-strong disabled:opacity-50 shadow-accent"
      >
        {pending ? "Enregistrement…" : "Enregistrer"}
      </button>
    </form>
  );
}
