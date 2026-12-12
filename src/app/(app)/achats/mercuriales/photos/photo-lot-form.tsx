"use client";
import { useEffect, useMemo, useState } from "react";
import { unzip } from "fflate";
import { FileArchive, ImagePlus } from "lucide-react";
import { Alert, Badge, Card, buttonClass, tableClass } from "@/components/ui/primitives";
import { PHOTO_LOT_BATCH_BYTES, isLotImage, type LotMatch } from "@/lib/services/product-photo-lot-rules";
import { applyPhotoLotAction, planPhotoLotAction } from "./actions";

type Img = { path: string; bytes: Uint8Array; url: string };
const MIME: Record<string, string> = { webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
const mimeOf = (p: string) => MIME[p.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
const shortName = (p: string) => p.split("/").slice(-2).join(" › ");

/** Lit le ZIP dans le navigateur (aucun envoi tant que l'aperçu n'est pas validé) ; des images seules sont aussi acceptées. */
async function readImages(list: FileList): Promise<Img[]> {
  const out: Img[] = [];
  for (const f of Array.from(list)) {
    const buf = new Uint8Array(await f.arrayBuffer());
    if (/\.zip$/i.test(f.name)) {
      const entries = await new Promise<Record<string, Uint8Array>>((ok, ko) => unzip(buf, { filter: (e) => isLotImage(e.name) && e.originalSize <= 5 * 1024 * 1024 }, (err, r) => (err ? ko(err) : ok(r))));
      for (const [path, bytes] of Object.entries(entries)) out.push({ path, bytes, url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeOf(path) })) });
    } else if (isLotImage(f.name)) out.push({ path: f.name, bytes: buf, url: URL.createObjectURL(f) });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path, "fr"));
}

const STATUS: Record<LotMatch["status"], { label: string; tone: "success" | "warning" | "neutral" | "danger" }> = {
  place: { label: "Sera posée", tone: "success" },
  photo_restaurant: { label: "Votre photo est gardée", tone: "neutral" },
  aucun_produit: { label: "Aucun produit à ce nom", tone: "warning" },
  plusieurs: { label: "Plusieurs produits possibles", tone: "warning" },
  doublon: { label: "Image en double", tone: "neutral" },
};

/** Ordre d'affichage de l'aperçu : ce qui sera posé, puis ce qui demande votre choix. */
const ORDER: Record<LotMatch["status"], number> = { place: 0, plusieurs: 1, aucun_produit: 2, photo_restaurant: 3, doublon: 4 };

export function PhotoLotForm() {
  const [imgs, setImgs] = useState<Img[]>([]);
  const [plan, setPlan] = useState<LotMatch[] | null>(null);
  const [replaceOwn, setReplaceOwn] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ placed: number; failed: { file: string; reason: string }[] } | null>(null);
  useEffect(() => () => imgs.forEach((i) => URL.revokeObjectURL(i.url)), [imgs]);
  const byPath = useMemo(() => new Map(imgs.map((i) => [i.path, i])), [imgs]);

  const preview = async (list: Img[], own: boolean) => {
    setBusy("Rapprochement avec vos produits…");
    const r = await planPhotoLotAction(list.map((i) => i.path), own).catch(() => ({ ok: false as const, message: "Serveur injoignable : réessayez." }));
    setBusy(null);
    if (r.ok) setPlan(r.matches); else setError(r.message);
  };
  const choose = async (list: FileList | null) => {
    if (!list?.length) return;
    setError(null); setDone(null); setPlan(null);
    setBusy("Lecture du ZIP…");
    let read: Img[] = [];
    try { read = await readImages(list); } catch { setBusy(null); setError("Ce fichier ne s'ouvre pas : déposez un ZIP d'images WebP, JPEG ou PNG."); return; }
    setImgs(read);
    if (!read.length) { setBusy(null); setError("Aucune image WebP, JPEG ou PNG dans ce fichier."); return; }
    await preview(read, replaceOwn);
  };
  const toPlace = plan?.filter((m) => m.status === "place") ?? [];
  const apply = async () => {
    setError(null);
    const all = imgs.map((i) => i.path);
    const batches: Img[][] = [[]];
    let size = 0;
    for (const m of toPlace) {
      const img = byPath.get(m.file);
      if (!img) continue;
      if (size + img.bytes.length > PHOTO_LOT_BATCH_BYTES && batches.at(-1)!.length) { batches.push([]); size = 0; }
      batches.at(-1)!.push(img); size += img.bytes.length;
    }
    let placed = 0;
    const failed: { file: string; reason: string }[] = [];
    for (const [n, batch] of batches.entries()) {
      setBusy(`Pose des photos… ${placed} / ${toPlace.length}${batches.length > 1 ? ` (envoi ${n + 1} sur ${batches.length})` : ""}`);
      const fd = new FormData();
      fd.set("all", JSON.stringify(all));
      fd.set("replaceOwn", replaceOwn ? "1" : "");
      for (const i of batch) fd.append(`img:${i.path}`, new File([i.bytes as BlobPart], i.path.split("/").pop()!, { type: mimeOf(i.path) }));
      const r = await applyPhotoLotAction(fd).catch(() => ({ ok: false as const, message: "Serveur injoignable pendant l'envoi : relancez, les photos déjà posées sont gardées." }));
      if (!r.ok) { setError(r.message); break; }
      placed += r.placed; failed.push(...r.failed);
    }
    setBusy(null);
    setDone({ placed, failed });
    setPlan(null);
  };

  const counts = plan ? Object.fromEntries((Object.keys(STATUS) as LotMatch["status"][]).map((k) => [k, plan.filter((m) => m.status === k).length])) as Record<LotMatch["status"], number> : null;
  return (
    <div className="space-y-4" data-photo-lot>
      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-3">
          <label className={buttonClass("primary", "sm") + " h-10 cursor-pointer"}><FileArchive className="h-4 w-4" aria-hidden /> Choisir le ZIP des photos
            <input type="file" accept=".zip,application/zip,image/webp,image/jpeg,image/png" multiple className="sr-only" disabled={!!busy} onChange={(e) => { void choose(e.target.files); e.target.value = ""; }} data-photo-lot-input /></label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={replaceOwn} disabled={!!busy} onChange={(e) => { setReplaceOwn(e.target.checked); if (imgs.length && plan) void preview(imgs, e.target.checked); }} />
            Remplacer aussi les photos que j&apos;ai mises moi-même
          </label>
        </div>
        <p className="mt-3 text-xs text-muted">Une image par produit, nommée comme le produit (ex. « carotte-jaune.webp »), rangée ou non dans des dossiers par catégorie. Accents, majuscules et pluriels sont ignorés. Rien n&apos;est posé avant que vous validiez l&apos;aperçu.</p>
      </Card>
      <div aria-live="polite" className="space-y-3 empty:hidden">
        {busy && <Alert tone="info" title={busy} />}
        {error && <Alert tone="danger" title={error} />}
        {done && (
          <Alert tone={done.failed.length ? "warning" : "success"} title={`${done.placed} photo${done.placed > 1 ? "s" : ""} posée${done.placed > 1 ? "s" : ""} sur vos produits.`}>
            {done.failed.length ? <ul className="mt-1 list-disc pl-5">{done.failed.map((f) => <li key={f.file}>{shortName(f.file)} : {f.reason}</li>)}</ul> : "Elles s'affichent partout : Commander, panier, mercuriales, stock."}
          </Alert>
        )}
      </div>
      {plan && counts && (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm"><strong>{counts.place}</strong> sur {plan.length} image{plan.length > 1 ? "s" : ""} trouvent leur produit.
              {counts.aucun_produit ? ` ${counts.aucun_produit} sans produit à ce nom.` : ""}{counts.plusieurs ? ` ${counts.plusieurs} avec plusieurs produits possibles.` : ""}{counts.photo_restaurant ? ` ${counts.photo_restaurant} gardent votre photo.` : ""}</p>
            <button type="button" className={buttonClass("primary", "sm") + " h-10"} disabled={!!busy || !toPlace.length} onClick={() => void apply()} data-photo-lot-apply>
              <ImagePlus className="h-4 w-4" aria-hidden /> Poser {toPlace.length} photo{toPlace.length > 1 ? "s" : ""}
            </button>
          </div>
          <table className={tableClass + " mt-4"}>
            <thead><tr><th>Image</th><th>Fichier</th><th>Produit</th><th>Résultat</th></tr></thead>
            <tbody>
              {[...plan].sort((a, b) => ORDER[a.status] - ORDER[b.status]).map((m) => (
                <tr key={m.file} data-photo-lot-row={m.status}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <td><img src={byPath.get(m.file)?.url} alt="" className="h-12 w-12 rounded-lg border border-border object-cover" /></td>
                  <td className="text-xs">{shortName(m.file)}</td>
                  <td>{"itemName" in m && m.status !== "doublon" ? m.itemName : m.status === "plusieurs" ? <span className="text-xs text-muted">{m.candidates.join(" · ")}</span> : m.status === "doublon" ? <span className="text-xs text-muted">même nom que {shortName(m.itemName)}</span> : <span className="text-xs text-muted">Donnée manquante : créez le produit ou renommez l&apos;image</span>}</td>
                  <td><Badge tone={STATUS[m.status].tone}>{m.status === "place" && m.replaces !== "aucune" ? (m.replaces === "lot" ? "Remplace la photo du lot précédent" : "Remplace votre photo") : STATUS[m.status].label}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
