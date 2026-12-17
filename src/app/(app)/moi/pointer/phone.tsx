"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MapPin } from "lucide-react";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";
import { phonePunchAction } from "../actions";
import { SignaturePad } from "@/components/ui/signature-pad";

const KIND_CLASS: Record<ClockKind, string> = {
  in: "bg-success",
  out: "bg-danger",
  break_start: "bg-warning",
  break_end: "bg-accent",
};

type Pos = { lat: number; lng: number; accuracy: number };

/** Lit la position du téléphone (GPS précis, sans cache). Rien n'est envoyé si la zone n'est pas demandée. */
function locate(): Promise<Pos | null> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

/** Boutons de pointage depuis le téléphone, avec contrôle de la zone quand l'établissement en a posé une. */
export function PhonePunch({
  establishmentId,
  next,
  zoneRadius,
}: {
  establishmentId: string;
  next: ClockKind[];
  zoneRadius: number | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [step, setStep] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  // RH-08 (v0.542) : signature au doigt à chaque pointage, comme à la borne.
  const [signature, setSignature] = useState("");
  const punch = (kind: ClockKind) =>
    start(async () => {
      setResult(null);
      let position: Pos | null = null;
      if (zoneRadius !== null) {
        setStep("Vérification de votre position…");
        position = await locate();
      }
      setStep("Enregistrement…");
      const r = await phonePunchAction({ establishmentId, kind, position, signature });
      setStep(null);
      setResult(r);
      if (r.ok) router.refresh();
    });
  return (
    <div className="mt-4 grid gap-3" data-phone-punch>
      {zoneRadius !== null && (
        <p className="flex items-start gap-1.5 text-xs text-muted">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Pointage accepté sur place seulement (zone de {zoneRadius} m). Votre position sert à ce contrôle puis
          n&apos;est pas gardée : seule la distance à l&apos;établissement est notée.
        </p>
      )}
      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          className={`rounded-tile border px-4 py-3 text-sm font-medium ${result.ok ? "border-success/25 bg-success/8 text-success" : "border-danger/25 bg-danger/8 text-danger"}`}
          data-phone-result={result.ok ? "ok" : "error"}
        >
          {result.message}
        </p>
      )}
      {step && (
        <p role="status" className="text-sm text-muted">
          {step}
        </p>
      )}
      {!result?.ok && next.length > 0 && (
        <SignaturePad name="signature" label="Signez pour pointer" onChange={setSignature} />
      )}
      {!result?.ok &&
        next.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => punch(k)}
            disabled={pending || !signature}
            className={`h-14 w-full rounded-2xl text-lg font-semibold text-white ${KIND_CLASS[k]} touch-manipulation disabled:opacity-50`}
          >
            {CLOCK_KIND_LABEL[k]}
          </button>
        ))}
      {!next.length && (
        <p className="text-sm text-muted">Journée terminée : plus de pointage possible aujourd&apos;hui.</p>
      )}
    </div>
  );
}
