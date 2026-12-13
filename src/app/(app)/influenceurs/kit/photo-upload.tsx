"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { kitPhotoAction } from "../actions";

/** Ajout de photos au kit : plusieurs d'un coup, envoyées l'une après l'autre. */
export function PhotoUpload({ establishmentId }: { establishmentId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function send(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    const list = Array.from(files);
    for (const [n, file] of list.entries()) {
      setBusy(`${n + 1}/${list.length}`);
      const f = new FormData();
      f.set("establishmentId", establishmentId);
      f.set("photo", file);
      const r = await kitPhotoAction(f);
      if (!r.ok) { setError(r.message ?? "Photo refusée."); break; }
    }
    setBusy(null);
    if (input.current) input.current.value = "";
    router.refresh();
  }
  return (
    <div>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" id="kit-photos" onChange={(e) => void send(e.currentTarget.files)} />
      <label htmlFor="kit-photos" className="inline-flex h-11 cursor-pointer items-center rounded-[10px] border border-border bg-surface px-4 text-sm font-semibold hover:bg-surface-2">
        {busy ? `Envoi ${busy}…` : "Ajouter des photos"}
      </label>
      {error && <p className="mt-2 text-sm text-danger" role="alert">{error}</p>}
    </div>
  );
}
