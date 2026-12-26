"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { formulaireRefuse } from "@/lib/web/poids-envoi";
import { useActionState, useEffect, useEffectEvent, useRef, useState, useTransition } from "react";
import { FilePlus2, Upload } from "lucide-react";
import { IDLE, type FormState } from "@/components/ui/action-form";
import { Alert, Input, Label, Select, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { inViewport, showToast } from "@/components/ui/toast";
import { shrinkInputPhoto } from "@/lib/web/shrink-photo";
import { stillValid } from "@/lib/administratif/echeances";
import { MAX_PAGES, reunirPhotos } from "@/lib/web/photos-pdf";
import { depositAction, readDocumentAction } from "./actions";

type Piece = {
  code: string;
  label: string;
  many: boolean;
  /** Pièce à refaire régulièrement : sa date dit si elle est encore bonne. */
  ages?: boolean;
  /** Contrôle noté au registre, rapport pas encore déposé (AAAA-MM-JJ). */
  notedOn?: string;
  /** Document à remplacer, déjà choisi (venu par « Renouveler »). */
  replace?: string;
  /** `until` : échéance d'un fichier encore valable aujourd'hui (AAAA-MM-JJ). */
  docs: { id: string; label: string; until?: string }[];
};
const isPhoto = (f: File) => f.type.startsWith("image/");
const UNREADABLE = {
  abime:
    "Ce fichier semble abîmé : ALTAIR n'arrive pas à l'ouvrir, un contrôleur non plus. Vérifiez-le, ou déposez une autre copie.",
  format: "Ce fichier ne pourra pas être enregistré. Formats acceptés : PDF, JPEG, PNG ou WebP.",
};
const EMPTY = { issuedOn: "", expiresOn: "" };

/** Dépôt : glisser un PDF ou prendre une photo ; ALTAIR propose le nom et les dates, la personne confirme. */
export function DepositForm({
  establishmentId,
  families,
  initial,
}: {
  establishmentId: string;
  families: { label: string; pieces: Piece[] }[];
  initial: string;
}) {
  const pieces = families.flatMap((f) => f.pieces);
  const wanted = pieces.some((p) => p.code === initial) ? initial : "";
  // Venue par « Ajouter » ou « Renouveler » d'une pièce : son choix tient jusqu'au premier dépôt, la lecture ne le change pas.
  const fixed = useRef(!!wanted);
  // La pièce affichée vient de la lecture du fichier : elle ne vaut plus rien pour le fichier suivant.
  const guessed = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<string | null>(null);
  const [piece, setPiece] = useState(wanted);
  // Contrôle déjà noté au registre : sa date est proposée, le papier lu la remplace, la personne la corrige (C06-180).
  const notedOn = (code: string) => pieces.find((p) => p.code === code)?.notedOn ?? "";
  const [dates, setDates] = useState({ ...EMPTY, issuedOn: notedOn(wanted) });
  const [over, setOver] = useState(false);
  const [found, setFound] = useState(false);
  const [warn, setWarn] = useState<string | null>(null);
  // Plusieurs fichiers choisis d'un coup : le premier est dans le champ, les suivants attendent ici.
  const waiting = useRef<File[]>([]);
  const [left, setLeft] = useState(0);
  // Photos des pages du document en cours, d'origine : ajouter une page refait le PDF sans perdre en netteté.
  const [pages, setPages] = useState<File[]>([]);
  // Plusieurs photos d'un coup : les pages d'un même papier, ou des documents différents ? Seule la personne le sait.
  const [several, setSeveral] = useState<File[]>([]);
  const [merging, setMerging] = useState(false);
  const live = useRef<HTMLDivElement>(null);
  const [lit, startReading] = useTransition();
  // Lire un scan prend plusieurs secondes : la personne peut remplir elle-même, la lecture en cours ne touche alors plus à rien.
  const [skipped, setSkipped] = useState(false);
  const turn = useRef(0);
  const reading = lit && !skipped;
  const chosen = pieces.find((p) => p.code === piece);
  const proposed = !!chosen?.notedOn && dates.issuedOn === chosen.notedOn;
  // Renouvelé en avance : remplacer l'attestation en cours laisserait au contrôleur un papier pas encore valable (C05-105).
  const early = stillValid(chosen?.docs ?? [], dates.expiresOn);
  const why = early.length > 0 && (
    <p className="mt-1 text-xs text-muted" data-deposit-early>
      {early.length > 1 ? "Des fichiers actuels sont encore valables" : "Le fichier actuel est encore valable"}. Si le
      nouveau commence plus tard, gardez les deux : un contrôleur aura toujours le bon.
    </p>
  );
  const pick = () => {
    const kept = guessed.current ? "" : piece;
    if (guessed.current) setPiece("");
    guessed.current = false;
    startReading(async () => {
      const el = input.current;
      const mine = ++turn.current;
      setWarn(null);
      if (!el?.files?.[0]) return setFile(null);
      // Assez net pour lire un papier au format A4.
      await shrinkInputPhoto(el, { maxSide: 2200, quality: 0.82 });
      const f = el.files[0];
      setFile(f.name);
      const data = new FormData();
      data.set("file", f);
      // Trop lourd ou vide : pas de lecture, le message vient à l'enregistrement.
      const refused = formulaireRefuse(data);
      const g = refused ? null : await readDocumentAction(data).catch(() => null);
      if (mine !== turn.current) return;
      setWarn(
        refused ??
          (g?.locked
            ? "Ce PDF demande un mot de passe : un contrôleur ne pourra pas l'ouvrir. Déposez plutôt une copie sans mot de passe."
            : g?.unreadable
              ? UNREADABLE[g.unreadable]
              : !g?.duplicate
                ? null
                : "hidden" in g.duplicate
                  ? "Ce fichier est déjà dans ALTAIR, dans un document que votre accès ne montre pas."
                  : `Ce fichier est déjà dans ALTAIR : « ${g.duplicate.title} ». Inutile de le déposer à nouveau.`),
      );
      const known = g?.piece && pieces.some((p) => p.code === g.piece) ? g.piece : null;
      if (known && !fixed.current) {
        setPiece(known);
        guessed.current = true;
      }
      setDates({
        issuedOn: g?.issuedOn ?? notedOn(known && !fixed.current ? known : kept),
        expiresOn: g?.expiresOn ?? "",
      });
      setFound(!!((known && !fixed.current) || g?.issuedOn || g?.expiresOn));
    });
  };
  /** Met un seul fichier dans le champ (l'envoi en porte un à la fois) puis le lit. */
  function put(f: File, from: File[] = isPhoto(f) ? [f] : []) {
    if (!input.current) return;
    const dt = new DataTransfer();
    dt.items.add(f);
    input.current.files = dt.files;
    setPages(from);
    setSkipped(false);
    // Page ajoutée : le document est déjà nommé et daté, une nouvelle lecture ferait attendre et effacerait la saisie.
    if (from.length > 1 && pages.length > 0) {
      setWarn(null);
      setFile(f.name);
    } else pick();
  }
  /** Réunit les photos en un seul document ; en cas d'échec, rien ne change et la raison s'affiche. */
  const join = async (photos: File[]) => {
    setMerging(true);
    const done = await reunirPhotos(photos).catch(() => ({
      probleme: "Les photos n'ont pas pu être réunies : réessayez, ou déposez-les une par une.",
    }));
    setMerging(false);
    if ("probleme" in done) return setWarn(done.probleme);
    setSeveral([]);
    put(done.file, photos);
  };
  const choose = (files: FileList | null) => {
    const list = Array.from(files ?? []);
    setWarn(null);
    if (list.length > 1 && list.every(isPhoto)) {
      if (input.current) input.current.value = "";
      setFile(null);
      setPages([]);
      return setSeveral(list);
    }
    open(list);
  };
  const open = (list: File[]) => {
    const [first, ...rest] = list;
    setSeveral([]);
    waiting.current = rest;
    setLeft(rest.length);
    if (first) put(first);
    else {
      setPages([]);
      pick();
    }
  };
  const loadNext = useEffectEvent(() => {
    const next = waiting.current.shift();
    if (!next) return;
    setLeft(waiting.current.length);
    put(next);
  });
  const [s, action, pending] = useActionState(async (p: FormState, f: FormData) => {
    const r = await sansCoupure(depositAction, { uneFois: true })(p, f);
    if (r.status === "success") {
      if (input.current) input.current.value = "";
      setFile(null);
      setPages([]);
      setPiece("");
      fixed.current = false;
      guessed.current = false;
      setDates(EMPTY);
      setWarn(null);
    }
    return r;
  }, IDLE);
  useEffect(() => {
    if (s.status !== "success") return;
    // Le message du formulaire suffit s'il se voit ; il disparaît quand un autre fichier attend.
    if (s.message && (waiting.current.length || !inViewport(live.current))) showToast(s.message);
    // Fichier suivant : après la remise à zéro du formulaire que React fait à la fin de l'envoi, sinon elle le viderait.
    loadNext();
  }, [s]);

  return (
    <form id="deposer" action={action} className="mb-5 scroll-mt-24" data-deposit>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <label
        className={cn(
          "flex cursor-pointer items-center justify-center gap-4 rounded-[var(--radius-card)] border-2 border-dashed bg-surface px-4 py-5 focus-within:ring-2 focus-within:ring-accent hover:border-accent",
          over ? "border-accent bg-accent-soft" : "border-border-strong",
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer.files.length) choose(e.dataTransfer.files);
        }}
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--mod-administratif-soft)] text-[var(--mod-administratif)]">
          <Upload className="h-5 w-5" aria-hidden />
        </span>
        <span className="min-w-0 max-w-lg text-sm">
          <span className="block break-words font-semibold">
            {file ?? (chosen ? `Déposer : ${chosen.label}` : "Déposez des PDF ou des photos.")}
          </span>
          <span className="block text-muted">
            {file ? "Touchez pour choisir un autre fichier." : "ALTAIR propose le nom et les dates, vous confirmez."}
          </span>
        </span>
        <input
          ref={input}
          type="file"
          name="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          multiple
          onChange={(e) => choose(e.target.files)}
          className="sr-only"
          aria-label="Fichier à déposer"
        />
      </label>
      {several.length > 0 && (
        <div
          className="mt-3 rounded-[var(--radius-card)] border border-border bg-surface p-4"
          role="group"
          aria-label={`${several.length} photos choisies`}
          data-deposit-several
        >
          <p className="mb-3 text-sm">
            <span className="font-semibold">{several.length} photos choisies.</span> Est-ce le même papier ?
          </p>
          {warn && (
            <div className="mb-3" role="status">
              <Alert tone="warning" title={warn} />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={merging}
              onClick={() => void join(several)}
              className={buttonClass() + " h-11"}
            >
              Oui, un document de {several.length} pages
            </button>
            <button
              type="button"
              disabled={merging}
              onClick={() => open(several)}
              className={buttonClass("secondary") + " h-11"}
            >
              Non, {several.length} documents
            </button>
          </div>
        </div>
      )}
      {(reading || merging) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3">
          <p role="status" className="text-sm text-muted">
            {merging ? "Les photos sont réunies en un seul document…" : "Lecture du document…"}
          </p>
          {file && !merging && (
            <button
              type="button"
              className="min-h-11 text-sm font-semibold text-accent hover:underline"
              onClick={() => {
                turn.current++;
                setFound(false);
                setDates(EMPTY);
                setSkipped(true);
              }}
            >
              Remplir sans attendre
            </button>
          )}
        </div>
      )}
      {file && !reading && (
        <div className="mt-3 rounded-[var(--radius-card)] border border-border bg-surface p-4" data-deposit-confirm>
          <p className="mb-3 text-sm text-muted">
            {found
              ? "Proposé d'après le document : vérifiez avant d'enregistrer."
              : piece
                ? "Vérifiez avant d'enregistrer."
                : "Dites quel est ce document."}
            {left > 0 && ` Encore ${left} fichier${left > 1 ? "s" : ""} après celui-ci.`}
          </p>
          {warn && (
            <div className="mb-3" role="status">
              <Alert tone="warning" title={warn} />
            </div>
          )}
          {pages.length > 0 && pages.length < MAX_PAGES && (
            <label className={buttonClass("secondary", "sm") + " mb-3 min-h-11 cursor-pointer focus-within:outline"}>
              <FilePlus2 className="h-4 w-4" aria-hidden />
              Ajouter une page{pages.length > 1 && ` (${pages.length} déjà)`}
              <input
                type="file"
                disabled={merging}
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="sr-only"
                onChange={(e) => {
                  const more = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (more.length) void join([...pages, ...more]);
                }}
              />
            </label>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <Label htmlFor="d-piece" required>
                Document
              </Label>
              <Select
                id="d-piece"
                name="piece"
                required
                value={piece}
                onChange={(e) => {
                  guessed.current = false;
                  setPiece(e.target.value);
                  if (!dates.issuedOn || proposed) setDates({ ...dates, issuedOn: notedOn(e.target.value) });
                }}
              >
                <option value="">Choisir…</option>
                {families.map((f) => (
                  <optgroup key={f.label} label={f.label}>
                    {f.pieces.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
                <option value="autre">Autre document</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="d-issued">Date du document</Label>
              <Input
                id="d-issued"
                type="date"
                name="issuedOn"
                value={dates.issuedOn}
                onChange={(e) => setDates({ ...dates, issuedOn: e.target.value })}
                aria-describedby={
                  proposed ? "d-issued-noted" : chosen?.ages && !dates.issuedOn ? "d-issued-why" : undefined
                }
              />
              {proposed && (
                <p id="d-issued-noted" className="mt-1 text-xs text-muted" data-deposit-noted>
                  Date du contrôle noté au registre. Corrigez-la si le rapport en porte une autre.
                </p>
              )}
              {chosen?.ages && !dates.issuedOn && (
                <p id="d-issued-why" className="mt-1 text-xs text-muted">
                  Écrite sur le papier. Sans elle, il reste « À vérifier ».
                </p>
              )}
            </div>
            <div>
              <Label htmlFor="d-expires">Échéance (s&apos;il y en a une)</Label>
              <Input
                id="d-expires"
                type="date"
                name="expiresOn"
                value={dates.expiresOn}
                onChange={(e) => setDates({ ...dates, expiresOn: e.target.value })}
              />
            </div>
            {piece === "autre" && (
              <div className="sm:col-span-2">
                <Label htmlFor="d-title">Nom du document</Label>
                <Input id="d-title" name="title" maxLength={120} placeholder="Contrat d'entretien, courrier…" />
              </div>
            )}
            {chosen?.code.startsWith("doc:") && chosen.docs.length > 0 && (
              <p className="text-meta text-muted sm:col-span-2">
                Le fichier précédent est gardé dans les anciennes versions.
              </p>
            )}
            {chosen?.docs.length === 1 && !chosen.code.startsWith("doc:") && (
              <fieldset key={chosen.code} className="text-sm sm:col-span-2">
                <legend className="mb-1.5 text-meta font-medium">Un fichier existe déjà</legend>
                <div className="flex flex-wrap gap-4">
                  {[
                    { v: `remplacer:${chosen.docs[0]!.id}`, l: "Le remplacer (l'ancien est gardé)" },
                    ...early.map((d) => ({ v: `suite:${d.id}`, l: "Garder les deux, c'est la suite" })),
                    { v: "ajouter", l: early.length ? "Ajouter un autre document" : "Ajouter à côté" },
                  ].map((o) => (
                    <label key={o.v} className="flex min-h-11 items-center gap-2">
                      <input
                        type="radio"
                        name="mode"
                        required
                        value={o.v}
                        defaultChecked={(chosen.many && !chosen.replace) === (o.v === "ajouter")}
                      />
                      {o.l}
                    </label>
                  ))}
                </div>
                {why}
              </fieldset>
            )}
            {chosen && chosen.docs.length > 1 && (
              // Rien n'est remplacé sans avoir dit lequel : la responsabilité civile prenait la place de la multirisque.
              <div className="sm:col-span-2">
                <Label htmlFor="d-mode">{chosen.docs.length} fichiers existent déjà</Label>
                <Select
                  key={chosen.code}
                  id="d-mode"
                  name="mode"
                  defaultValue={chosen.replace ? `remplacer:${chosen.replace}` : "ajouter"}
                >
                  <option value="ajouter">Ajouter à côté</option>
                  {chosen.docs.map((d) => (
                    <option key={d.id} value={`remplacer:${d.id}`}>
                      Remplacer « {d.label} »
                    </option>
                  ))}
                  {early.map((d) => (
                    <option key={`suite-${d.id}`} value={`suite:${d.id}`}>
                      Garder « {d.label} » et ajouter sa suite
                    </option>
                  ))}
                </Select>
                <p className="mt-1 text-xs text-muted">Un fichier remplacé est gardé dans les anciennes versions.</p>
                {why}
              </div>
            )}
          </div>
          <button type="submit" disabled={pending || merging} className={buttonClass() + " mt-4 h-11"}>
            {pending ? "Enregistrement…" : "Enregistrer le document"}
          </button>
        </div>
      )}
      <div ref={live} aria-live="polite" className="mt-2">
        {s.message && !(file && s.status === "success") && (
          <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />
        )}
      </div>
    </form>
  );
}
