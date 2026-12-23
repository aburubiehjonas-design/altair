"use client";
import { useEffect, useState } from "react";
import { demanderBorne } from "./envoi";
import type { QrResult } from "./requetes";

/** QR code de pointage : renouvelé toutes les 30 secondes, à scanner avec le téléphone du salarié. */
export function KioskQr({ establishmentId }: { establishmentId: string }) {
  const [qr, setQr] = useState<{ svg: string; url: string } | null | undefined>(undefined);
  useEffect(() => {
    let alive = true,
      timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      let next = 30_000;
      try {
        const { qr: r } = await demanderBorne<{ qr: QrResult }>("qr", { establishmentId }, 10_000);
        if (!alive) return;
        setQr(r ? { svg: r.svg, url: r.url } : null);
        if (r) next = r.refreshInMs + 300;
      } catch {
        if (alive) setQr(null);
        next = 15_000;
      }
      timer = setTimeout(load, next);
    };
    void load();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [establishmentId]);
  if (!qr) return null;
  return (
    <div
      className="mt-6 flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-surface p-4 shadow-xs"
      data-kiosk-qr
      data-qr-url={qr.url}
    >
      <div className="h-40 w-40 shrink-0 rounded-xl bg-white p-2" dangerouslySetInnerHTML={{ __html: qr.svg }} />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">Pointer avec votre téléphone</p>
        <p className="mt-1 text-muted">
          Scannez ce code avec l&apos;appareil photo, connecté à votre espace ALTAIR. Il change toutes les 30 secondes :
          une photo du code ne fonctionne pas plus tard.
        </p>
      </div>
    </div>
  );
}
