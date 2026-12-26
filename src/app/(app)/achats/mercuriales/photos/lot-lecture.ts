"use client";
/** Photos par lot : lecture du ZIP ou des images dans le navigateur, avant tout envoi. */
import { unzip, unzipSync } from "fflate";
import { sortLotFiles, type SetAside } from "@/lib/services/purchasing/product-photo-lot-rules";
import { nomDansZip } from "@/lib/files/nom-zip";

export type Img = { path: string; bytes: Uint8Array; url: string; sha: string };
export const MIME: Record<string, string> = {
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};
export const mimeOf = (p: string) => MIME[p.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
export const shortName = (p: string) => p.split("/").slice(-2).join(" › ");

/** Empreinte SHA-256 : repère une même image en double, ou déjà sur le produit (v0.358). */
async function sha256(bytes: Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Lit le ZIP dans le navigateur (aucun envoi tant que l'aperçu n'est pas validé) ; des images seules sont aussi acceptées. */
export async function readImages(list: FileList): Promise<{ images: Img[]; aside: SetAside[] }> {
  const out: Img[] = [],
    aside: SetAside[] = [];
  for (const f of Array.from(list)) {
    if (/\.zip$/i.test(f.name)) {
      const buf = new Uint8Array(await f.arrayBuffer());
      // Table du ZIP d'abord (rien n'est décompressé), pour nommer chaque image écartée.
      const all: { path: string; size: number }[] = [];
      unzipSync(buf, {
        filter: (e) => {
          all.push({ path: nomDansZip(e.name), size: e.originalSize });
          return false;
        },
      });
      const sorted = sortLotFiles(all);
      aside.push(...sorted.aside);
      const keep = new Set(sorted.keep);
      const entries = await new Promise<Record<string, Uint8Array>>((ok, ko) =>
        unzip(buf, { filter: (e) => keep.has(nomDansZip(e.name)) }, (err, r) => (err ? ko(err) : ok(r))),
      );
      for (const [brut, bytes] of Object.entries(entries)) {
        const path = nomDansZip(brut);
        out.push({
          path,
          bytes,
          sha: await sha256(bytes),
          url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeOf(path) })),
        });
      }
    } else {
      const sorted = sortLotFiles([{ path: f.name, size: f.size }]);
      aside.push(...sorted.aside);
      if (!sorted.keep.length) continue;
      const buf = new Uint8Array(await f.arrayBuffer());
      out.push({ path: f.name, bytes: buf, sha: await sha256(buf), url: URL.createObjectURL(f) });
    }
  }
  return { images: out.sort((a, b) => a.path.localeCompare(b.path, "fr")), aside };
}
