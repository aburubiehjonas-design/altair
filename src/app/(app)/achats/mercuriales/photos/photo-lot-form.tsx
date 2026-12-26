"use client";
import { queNom } from "@/lib/format/lieu";
import { PhoneTable } from "@/components/ui/phone-table";
import { Img } from "@/components/ui/img";
import { useEffect, useMemo, useState } from "react";
import { unzip, unzipSync } from "fflate";
import { FileArchive, ImagePlus } from "lucide-react";
import { Alert, Badge, Card, buttonClass, tableClass } from "@/components/ui/primitives";
import {
  PHOTO_LOT_BATCH_BYTES,
  sortLotFiles,
  type LotMatch,
  type SetAside,
} from "@/lib/services/purchasing/product-photo-lot-rules";
import { nomDansZip } from "@/lib/files/nom-zip";
import { applyPhotoLotAction, planPhotoLotAction } from "./actions";

type Img = { path: string; bytes: Uint8Array; url: string; sha: string };
const MIME: Record<string, string> = { webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
const mimeOf = (p: string) => MIME[p.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
const shortName = (p: string) => p.split("/").slice(-2).join(" › ");

/** Lit le ZIP dans le navigateur (aucun envoi tant que l'aperçu n'est pas validé) ; des images seules sont aussi acceptées. */
/** Empreinte SHA-256 : repère une même image en double, ou déjà sur le produit (v0.358). */
async function sha256(bytes: Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function readImages(list: FileList): Promise<{ images: Img[]; aside: SetAside[] }> {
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

const STATUS: Record<LotMatch["status"], { label: string; tone: "success" | "warning" | "neutral" | "danger" }> = {
  place: { label: "Sera posée", tone: "success" },
  photo_restaurant: { label: "Votre photo est gardée", tone: "neutral" },
  aucun_produit: { label: "Aucun produit à ce nom", tone: "warning" },
  plusieurs: { label: "Plusieurs produits possibles", tone: "warning" },
  doublon: { label: "En double : pas posée", tone: "neutral" },
  deja_en_place: { label: "Déjà en place : pas reposée", tone: "neutral" },
};

/** Ordre d'affichage de l'aperçu : ce qui sera posé, puis ce qui demande votre choix. */
const ORDER: Record<LotMatch["status"], number> = {
  place: 0,
  plusieurs: 1,
  aucun_produit: 2,
  photo_restaurant: 3,
  deja_en_place: 4,
  doublon: 5,
};

type Product = { id: string; name: string; photo: "aucune" | "lot" | "restaurant" };
const SKIP = "skip";
const link = "text-xs font-semibold text-accent underline underline-offset-2 hover:no-underline disabled:opacity-50";

export function PhotoLotForm({ products }: { products: Product[] }) {
  const [imgs, setImgs] = useState<Img[]>([]);
  const [plan, setPlan] = useState<LotMatch[] | null>(null);
  const [replaceOwn, setReplaceOwn] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Images du fichier déposé qui ne peuvent pas être posées, chacune avec sa raison. */
  const [aside, setAside] = useState<SetAside[]>([]);
  /** Choix faits dans l'aperçu (v0.358) : fichier → produit choisi (« Changer », « Déposer quand même ») ou « ne pas poser ». */
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const productByName = useMemo(() => new Map(products.map((p) => [p.name.toLowerCase(), p])), [products]);
  const [taken, setTaken] = useState<string | null>(null);
  /** Produit déjà visé par une autre image de l'aperçu (jamais deux images pour un produit). */
  const targetedBy = (itemId: string, except: string) =>
    plan?.find(
      (m) =>
        m.file !== except &&
        overrides[m.file] !== SKIP &&
        (overrides[m.file] ? overrides[m.file] === itemId : m.status === "place" && m.itemId === itemId),
    )?.file ?? null;
  const setChoice = (file: string, value: string | null) =>
    setOverrides((o) => {
      const n = { ...o };
      if (value === null) delete n[file];
      else n[file] = value;
      return n;
    });
  const [done, setDone] = useState<{
    placed: number;
    skipped: number;
    failed: { file: string; reason: string }[];
  } | null>(null);
  useEffect(() => () => imgs.forEach((i) => URL.revokeObjectURL(i.url)), [imgs]);
  const byPath = useMemo(() => new Map(imgs.map((i) => [i.path, i])), [imgs]);

  const preview = async (list: Img[], own: boolean) => {
    setBusy("Rapprochement avec vos produits…");
    const r = await planPhotoLotAction(
      list.map((i) => i.path),
      own,
      Object.fromEntries(list.map((i) => [i.path, i.sha])),
    ).catch(() => ({ ok: false as const, message: "Serveur injoignable : réessayez." }));
    setBusy(null);
    if (r.ok) setPlan(r.matches);
    else setError(r.message);
  };
  const choose = async (list: FileList | null) => {
    if (!list?.length) return;
    setError(null);
    setDone(null);
    setPlan(null);
    setAside([]);
    setOverrides({});
    setEditing(null);
    setBusy("Lecture du ZIP…");
    let read: Img[] = [];
    try {
      const r = await readImages(list);
      read = r.images;
      setAside(r.aside);
      if (!read.length && r.aside.length) {
        setBusy(null);
        setImgs([]);
        return;
      }
    } catch {
      setBusy(null);
      setError("Ce fichier ne s'ouvre pas : déposez un ZIP d'images WebP, JPEG ou PNG.");
      return;
    }
    setImgs(read);
    if (!read.length) {
      setBusy(null);
      setError("Aucune image WebP, JPEG ou PNG dans ce fichier.");
      return;
    }
    await preview(read, replaceOwn);
  };
  const chosenOf = (m: LotMatch) => {
    const o = overrides[m.file];
    return o && o !== SKIP ? (productById.get(o) ?? null) : null;
  };
  const willPlace = (m: LotMatch) => (overrides[m.file] === SKIP ? false : chosenOf(m) ? true : m.status === "place");
  const toPlace = plan?.filter(willPlace) ?? [];
  const apply = async () => {
    setError(null);
    const all = imgs.map((i) => i.path);
    const batches: Img[][] = [[]];
    let size = 0;
    for (const m of toPlace) {
      const img = byPath.get(m.file);
      if (!img) continue;
      if (size + img.bytes.length > PHOTO_LOT_BATCH_BYTES && batches.at(-1)!.length) {
        batches.push([]);
        size = 0;
      }
      batches.at(-1)!.push(img);
      size += img.bytes.length;
    }
    let placed = 0,
      skipped = 0;
    const failed: { file: string; reason: string }[] = [];
    for (const [n, batch] of batches.entries()) {
      setBusy(
        `Pose des photos… ${placed} / ${toPlace.length}${batches.length > 1 ? ` (envoi ${n + 1} sur ${batches.length})` : ""}`,
      );
      const fd = new FormData();
      fd.set("all", JSON.stringify(all));
      fd.set("replaceOwn", replaceOwn ? "1" : "");
      fd.set("overrides", JSON.stringify(overrides));
      fd.set("hashes", JSON.stringify(Object.fromEntries(imgs.map((i) => [i.path, i.sha]))));
      for (const i of batch)
        fd.append(`img:${i.path}`, new File([i.bytes as BlobPart], i.path.split("/").pop()!, { type: mimeOf(i.path) }));
      const r = await applyPhotoLotAction(fd).catch(() => ({
        ok: false as const,
        message: "Serveur injoignable pendant l'envoi : relancez, les photos déjà posées sont gardées.",
      }));
      if (!r.ok) {
        setError(r.message);
        break;
      }
      placed += r.placed;
      skipped += r.skipped;
      failed.push(...r.failed);
    }
    setBusy(null);
    setDone({ placed, skipped, failed });
    setPlan(null);
    setOverrides({});
    setEditing(null);
  };

  const counts = plan
    ? (Object.fromEntries(
        (Object.keys(STATUS) as LotMatch["status"][]).map((k) => [k, plan.filter((m) => m.status === k).length]),
      ) as Record<LotMatch["status"], number>)
    : null;
  return (
    <div className="space-y-4" data-photo-lot>
      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-3">
          <label className={buttonClass("primary", "sm") + " h-10 cursor-pointer"}>
            <FileArchive className="h-4 w-4" aria-hidden /> Choisir le ZIP des photos
            <input
              type="file"
              accept=".zip,application/zip,image/webp,image/jpeg,image/png"
              multiple
              className="sr-only"
              disabled={!!busy}
              onChange={(e) => {
                void choose(e.target.files);
                e.target.value = "";
              }}
              data-photo-lot-input
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={replaceOwn}
              disabled={!!busy}
              onChange={(e) => {
                setReplaceOwn(e.target.checked);
                if (imgs.length && plan) void preview(imgs, e.target.checked);
              }}
            />
            Remplacer aussi les photos que j&apos;ai mises moi-même
          </label>
        </div>
        <p className="mt-3 text-xs text-muted">
          Une image par produit, nommée comme le produit (ex. « carotte-jaune.webp »), rangée ou non dans des dossiers
          par catégorie. Accents, majuscules et pluriels sont ignorés. Rien n&apos;est posé avant que vous validiez
          l&apos;aperçu.
        </p>
      </Card>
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
      {plan && counts && (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              <strong>{toPlace.length}</strong> sur {plan.length} image{plan.length > 1 ? "s" : ""} seront posées.
              {counts.aucun_produit ? ` ${counts.aucun_produit} sans produit à ce nom.` : ""}
              {counts.plusieurs ? ` ${counts.plusieurs} avec plusieurs produits possibles.` : ""}
              {counts.photo_restaurant ? ` ${counts.photo_restaurant} gardent votre photo.` : ""}
            </p>
            <button
              type="button"
              className={buttonClass("primary", "sm") + " h-10"}
              disabled={!!busy || !toPlace.length}
              onClick={() => void apply()}
              data-photo-lot-apply
            >
              <ImagePlus className="h-4 w-4" aria-hidden /> Poser {toPlace.length} photo{toPlace.length > 1 ? "s" : ""}
            </button>
          </div>
          <PhoneTable className={tableClass + " mt-4"}>
            <thead>
              <tr>
                <th>Image</th>
                <th>Fichier</th>
                <th>Produit</th>
                <th>Résultat</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {[...plan]
                .sort((a, b) => ORDER[a.status] - ORDER[b.status])
                .map((m) => (
                  <tr key={m.file} data-photo-lot-row={m.status}>
                    <td>
                      <Img
                        src={byPath.get(m.file)?.url}
                        alt=""
                        className="h-12 w-12 rounded-lg border border-border object-cover"
                      />
                    </td>
                    <td className="text-xs">{shortName(m.file)}</td>
                    <td>
                      {editing === m.file ? (
                        <input
                          autoFocus
                          list="photo-lot-produits"
                          aria-label={`Produit pour ${shortName(m.file)}`}
                          placeholder="Tapez le nom du produit…"
                          className="h-10 w-full min-w-48 rounded-btn border border-border bg-surface px-2 text-sm"
                          onChange={(e) => {
                            const p = productByName.get(e.target.value.trim().toLowerCase());
                            if (!p) return;
                            const other = targetedBy(p.id, m.file);
                            if (other) {
                              setTaken(
                                `« ${p.name} » reçoit déjà ${shortName(other)} : choisissez « Ne pas poser » sur cette image d'abord.`,
                              );
                              return;
                            }
                            setTaken(null);
                            setChoice(m.file, p.id);
                            setEditing(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setEditing(null);
                              setTaken(null);
                            }
                          }}
                          data-photo-lot-choose
                        />
                      ) : null}
                      {editing === m.file && taken ? (
                        <p className="mt-1 text-xs font-semibold text-danger" role="alert" data-photo-lot-taken>
                          {taken}
                        </p>
                      ) : null}
                      {editing === m.file ? null : chosenOf(m) ? (
                        <strong>{chosenOf(m)!.name}</strong>
                      ) : "itemName" in m && m.status !== "doublon" ? (
                        m.itemName
                      ) : m.status === "plusieurs" ? (
                        <span className="text-xs text-muted">{m.candidates.join(" · ")}</span>
                      ) : m.status === "doublon" ? (
                        <span className="text-xs text-muted">
                          même nom ou même image {queNom(shortName(m.itemName))}
                        </span>
                      ) : (
                        <span className="text-xs text-muted">
                          Donnée manquante : choisissez le produit avec « Changer »
                        </span>
                      )}
                    </td>
                    <td>
                      {overrides[m.file] === SKIP ? (
                        <Badge tone="neutral">Ne sera pas posée</Badge>
                      ) : chosenOf(m) ? (
                        <Badge tone="success">
                          {chosenOf(m)!.photo === "restaurant" ? "Remplacera votre photo" : "Sera posée (choisi)"}
                        </Badge>
                      ) : (
                        <Badge tone={STATUS[m.status].tone}>
                          {m.status === "place" && m.replaces !== "aucune"
                            ? m.replaces === "lot"
                              ? "Remplace la photo du lot précédent"
                              : "Remplace votre photo"
                            : STATUS[m.status].label}
                        </Badge>
                      )}
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        {m.status === "photo_restaurant" && !overrides[m.file] && (
                          <button
                            type="button"
                            className={link}
                            disabled={!!busy}
                            onClick={() => setChoice(m.file, m.itemId)}
                            data-photo-lot-force
                          >
                            Déposer quand même
                          </button>
                        )}
                        {m.status !== "doublon" && m.status !== "deja_en_place" && (
                          <button
                            type="button"
                            className={link}
                            disabled={!!busy}
                            onClick={() => setEditing(editing === m.file ? null : m.file)}
                            data-photo-lot-change
                          >
                            {editing === m.file ? "Fermer" : "Changer"}
                          </button>
                        )}
                        {willPlace(m) && (
                          <button
                            type="button"
                            className={link}
                            disabled={!!busy}
                            onClick={() => setChoice(m.file, SKIP)}
                          >
                            Ne pas poser
                          </button>
                        )}
                        {overrides[m.file] && (
                          <button
                            type="button"
                            className={link}
                            disabled={!!busy}
                            onClick={() => setChoice(m.file, null)}
                          >
                            Annuler
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </PhoneTable>
          <datalist id="photo-lot-produits">
            {products.map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
        </Card>
      )}
    </div>
  );
}
