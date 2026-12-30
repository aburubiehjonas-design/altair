"use client";
import { useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { HintedTextarea } from "@/components/marketing/hinted-textarea";
import { nombre } from "@/lib/format/nombre";
import { pluriel } from "@/lib/format/pluriel";
import { MAX_SMS_LENGTH, SEGMENTS, segmentLabel, suiteDe } from "@/lib/marketing/rules";
import { segmentTag } from "@/lib/customers/tags";
import { Input, Label, Select } from "@/components/ui/primitives";

type C = {
  establishmentId: string;
  title: string;
  segment: string;
  subject: string;
  body: string;
  smsText?: string | null;
};
const TAGS_SHOWN = 6;
const area =
  "min-h-56 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm field-sizing-content";
const EXAMPLE =
  "Bonjour {prénom},\n\nNotre nouvelle carte d'hiver arrive ce vendredi : ...\n\nRéservez votre table au 01 23 45 67 89 ou en répondant à cet e-mail.\n\nÀ très vite,\nL'équipe";

/** Champs d'une campagne (création et modification). Les nombres de destinataires sont ceux de l'établissement affiché. */
export function CampaignFields({
  c,
  establishments,
  counts,
  bookingLinks = {},
  ownTexts = false,
}: {
  c?: C;
  establishments: { id: string; name: string }[];
  counts: Record<string, number> | null;
  /** Lien « Réserver » suivi de chaque restaurant qui en a un. */
  bookingLinks?: Record<string, string>;
  /** Le texte proposé cite le téléphone ou les liens du premier restaurant. */
  ownTexts?: boolean;
}) {
  const first = c?.establishmentId ?? establishments[0]?.id ?? "";
  const [est, setEst] = useState(first);
  // Restaurant changé dans l'en-tête : la page n'est pas rechargée, le formulaire suit (audit 360°, C11-087).
  if (useChanged(first)) setEst(first);
  // Autre établissement choisi dans la liste : les nombres affichés étaient encore ceux du premier (C04-107).
  const shown = est === first ? counts : null;
  const link = Object.hasOwn(bookingLinks, est) ? bookingLinks[est]! : null;
  // Message écrit pour un restaurant, puis envoyé pour un autre : ses liens et son numéro ne suivent pas (C04-269).
  const otherTexts =
    est !== first && (ownTexts || (Object.hasOwn(bookingLinks, first) && c?.body.includes(bookingLinks[first]!)));
  const seg = c?.segment ?? "accord";
  // Segments « étiquette » : ceux des clients d'accord de l'établissement, plus celui de la campagne (même s'il n'a plus personne).
  const tagSegs = [
    ...new Set([
      ...Object.keys(counts ?? {}).filter((k) => segmentTag(k) !== null),
      ...(segmentTag(seg) !== null ? [seg] : []),
    ]),
  ];
  const options = [
    // Suite d'une newsletter : la modifier gardait ses destinataires hors de la liste, et enregistrait « tous » (C04-435).
    ...(suiteDe(seg)
      ? [{ code: seg, label: segmentLabel(seg), hint: "Personne ne reçoit deux fois la même newsletter." }]
      : []),
    ...SEGMENTS.map((s) => ({ code: s.code as string, label: s.label as string, hint: s.hint as string })),
    ...tagSegs.map((code) => ({
      code,
      label: `«\u00a0${segmentTag(code)}\u00a0»`,
      hint: "Étiquette posée sur la fiche client.",
    })),
  ];
  // Les étiquettes les plus portées d'abord, les autres repliées ; au-delà de vingt, elles manquaient tout à fait (C04-476).
  const rare = new Set(tagSegs.slice(TAGS_SHOWN).filter((code) => code !== seg));
  const shownFirst = options.filter((o) => !rare.has(o.code)),
    folded = options.filter((o) => rare.has(o.code));
  const option = (s: (typeof options)[number]) => (
    <label
      key={s.code}
      className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-2/60 p-3 hover:border-border-strong has-[:checked]:border-accent has-[:checked]:bg-accent-soft"
    >
      <input
        type="radio"
        name="segment"
        value={s.code}
        defaultChecked={s.code === seg}
        className="mt-1 h-5 w-5"
        required
      />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">
          {s.label}
          {shown ? (
            <span className="num ml-1 text-muted" data-segment-count={s.code}>
              · {nombre(shown[s.code] ?? 0)}
            </span>
          ) : null}
        </span>
        <span className="block text-xs text-muted">{s.hint}</span>
      </span>
    </label>
  );
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className={establishments.length > 1 ? "" : "sm:col-span-2"}>
          <Label htmlFor="m-title" required>
            Nom de la campagne
          </Label>
          <Input
            id="m-title"
            name="title"
            required
            maxLength={120}
            defaultValue={c?.title ?? ""}
            placeholder="Ex. Carte d'hiver, Saint-Valentin"
          />
        </div>
        {establishments.length > 1 ? (
          <div>
            <Label htmlFor="m-est">Établissement</Label>
            <Select id="m-est" name="establishmentId" value={est} onChange={(e) => setEst(e.target.value)}>
              {establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
        ) : (
          <input type="hidden" name="establishmentId" value={first} />
        )}
      </div>
      <fieldset>
        <legend className="mb-2 text-meta font-medium text-fg">
          Destinataires{" "}
          <span className="text-xs font-normal text-muted">
            (uniquement les clients qui ont donné leur accord e-mail)
          </span>
        </legend>
        {counts && !shown && (
          <p className="mb-2 text-xs text-muted" data-counts-later>
            Le nombre de clients de cet établissement s&apos;affiche après l&apos;enregistrement, avant tout envoi.
          </p>
        )}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{shownFirst.map(option)}</div>
        {folded.length > 0 && (
          <details className="mt-2">
            <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-accent">
              {pluriel(folded.length, "autre étiquette")}
            </summary>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{folded.map(option)}</div>
          </details>
        )}
      </fieldset>
      <div>
        <Label htmlFor="m-subject" required>
          Objet de l&apos;e-mail
        </Label>
        <Input
          id="m-subject"
          name="subject"
          required
          maxLength={150}
          defaultValue={c?.subject ?? ""}
          placeholder="Ex. {prénom}, notre carte d'hiver arrive"
        />
      </div>
      <div>
        <Label htmlFor="m-body" required>
          Message
        </Label>
        <HintedTextarea
          noImage
          addLine={
            link ? { label: "Ajouter le lien pour réserver", line: `Réserver en ligne : ${link}`, has: link } : null
          }
          id="m-body"
          name="body"
          required
          minLength={10}
          maxLength={5000}
          defaultValue={c?.body ?? ""}
          placeholder={EXAMPLE}
          className={area}
        />
        {otherTexts && (
          <p className="mt-1 text-sm text-warning" role="status" data-other-texts>
            Le message et la version SMS citent les liens ou le téléphone du premier restaurant : remplacez-les avant
            d&apos;enregistrer.
          </p>
        )}
        <p className="mt-1 text-xs text-muted">
          Écrivez {"{prénom}"} pour le prénom du client, {"{restaurant}"} pour celui du restaurant. Le nom du restaurant
          et un lien de désabonnement sont ajoutés automatiquement en bas.
        </p>
      </div>
      <div>
        <Label htmlFor="m-sms">Version SMS (facultative)</Label>
        <textarea
          id="m-sms"
          name="smsText"
          maxLength={MAX_SMS_LENGTH}
          defaultValue={c?.smsText ?? ""}
          placeholder="Ex. {prénom}, soirée jazz jeudi 20 h : on vous garde une table ? {restaurant}"
          className="min-h-20 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm field-sizing-content"
        />
        <p className="mt-1 text-xs text-muted">
          ALTAIR n&apos;envoie pas de SMS : vous exportez les numéros des clients d&apos;accord SMS avec le message
          personnalisé, pour votre outil d&apos;envoi. 160 caractères = 1 SMS (70 avec un emoji ou un accent comme ê).
          Écrivez {"{restaurant}"} : le client doit savoir qui lui écrit. Ajoutez la mention de désabonnement fournie
          par votre prestataire.
        </p>
      </div>
    </div>
  );
}
