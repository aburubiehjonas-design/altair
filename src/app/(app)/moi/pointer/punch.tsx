"use client";
import { useState, useTransition } from "react";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";
import { SessionPerdue, demanderJson } from "@/lib/web/demande-json";
import { SignaturePad } from "@/components/ui/signature-pad";
import { PUNCH_WAIT_MS, ROUTE_POINTAGE, type EnvoiPointage } from "./types";

const KIND_CLASS: Record<ClockKind, string> = {
  in: "bg-success",
  out: "bg-danger",
  break_start: "bg-warning",
  break_end: "bg-accent",
};

/** Pointage après avoir scanné le QR code de la borne. Le code expire en 2 minutes : rien n'est gardé sans réseau. */
export function QrPunch({
  userId,
  establishmentId,
  token,
  next,
  state,
}: {
  userId: string;
  establishmentId: string;
  token: string;
  next: ClockKind[];
  /** État avant ce pointage : il disparaît une fois le pointage enregistré, « Pas encore arrivé » le contredisait. */
  state: string;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<EnvoiPointage | null>(null);
  // RH-08 (v0.542) : signature au doigt à chaque pointage, comme à la borne.
  const [signature, setSignature] = useState("");
  const punch = (kind: ClockKind) =>
    start(async () => {
      setResult(null);
      try {
        setResult(
          await demanderJson<EnvoiPointage>(
            ROUTE_POINTAGE,
            { demande: "qr", userId, establishmentId, token, kind, signature },
            PUNCH_WAIT_MS,
          ),
        );
      } catch (e) {
        setResult({
          ok: false,
          message:
            e instanceof SessionPerdue
              ? "Vous êtes déconnecté : reconnectez-vous, puis scannez à nouveau le code."
              : "Pas de réseau : ALTAIR n'a pas répondu. Réessayez, ou pointez sur la borne.",
        });
      }
    });
  return (
    <div className="mt-1 grid gap-3">
      {!result?.ok && <p className="text-sm text-muted">{state}</p>}
      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          className={`rounded-tile border px-4 py-3 text-sm font-medium ${result.ok ? "border-success/25 bg-success/8 text-success" : "border-danger/25 bg-danger/8 text-danger"}`}
          {...(result.ok ? { "data-qr-done": true } : {})}
        >
          {result.message}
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
            className={`h-14 w-full touch-manipulation rounded-2xl text-lg font-semibold text-white ${KIND_CLASS[k]} disabled:opacity-50`}
          >
            {CLOCK_KIND_LABEL[k]}
          </button>
        ))}
      {!result?.ok && !next.length && (
        <p className="text-sm text-muted">Journée terminée : plus de pointage possible aujourd&apos;hui.</p>
      )}
    </div>
  );
}
