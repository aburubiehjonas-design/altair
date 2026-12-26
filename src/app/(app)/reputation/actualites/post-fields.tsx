"use client";
import { useState } from "react";
import { AlcoholHint } from "@/components/marketing/alcohol-hint";
import { hasPhone } from "@/lib/google-posts/telephone";
import { Input, Label, Select } from "@/components/ui/primitives";

const area = "min-h-40 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm";
const TOPICS = [
  { code: "STANDARD", label: "Nouveauté" },
  { code: "EVENT", label: "Événement" },
  { code: "OFFER", label: "Offre" },
];
const CTAS = [
  { code: "", label: "Aucun bouton" },
  { code: "BOOK", label: "Réserver" },
  { code: "ORDER", label: "Commander" },
  { code: "SHOP", label: "Acheter" },
  { code: "LEARN_MORE", label: "En savoir plus" },
  { code: "SIGN_UP", label: "S'inscrire" },
  { code: "CALL", label: "Appeler (téléphone de la fiche)" },
];
export const SUMMARY_LIMIT = 1500;

export interface PostFieldValues {
  topicType: string;
  summary: string;
  ctaType: string | null;
  ctaUrl: string | null;
  eventTitle: string | null;
  eventStartDate: string | null;
  eventStartTime: string | null;
  eventEndDate: string | null;
  eventEndTime: string | null;
  offerCoupon: string | null;
  offerUrl: string | null;
  offerTerms: string | null;
  scheduledFor: string;
}

/** Champs d'une actualité Google : type, texte avec compteur (1 500 caractères), bouton d'action, événement ou offre, date de publication. */
export function PostFields({
  v,
  minDate,
  otherLinks = [],
}: {
  v: PostFieldValues;
  minDate?: string;
  /** Liens proposés d'office aux établissements : remplacés quand l'établissement change, contrairement à un lien tapé. */
  otherLinks?: string[];
}) {
  const [topic, setTopic] = useState(v.topicType);
  const [text, setText] = useState(v.summary);
  const [cta, setCta] = useState(v.ctaType ?? "");
  const [url, setUrl] = useState(v.ctaUrl ?? "");
  const [shown, setShown] = useState(v.ctaUrl);
  if (shown !== v.ctaUrl) {
    setShown(v.ctaUrl);
    if (!url || otherLinks.includes(url)) {
      setUrl(v.ctaUrl ?? "");
      setCta(v.ctaType ?? "");
    }
  }
  const over = text.length > SUMMARY_LIMIT;
  return (
    <>
      <div className="grid gap-3 lg:grid-cols-2">
        <div>
          <Label htmlFor="topicType" required>
            Type
          </Label>
          <Select id="topicType" name="topicType" value={topic} onChange={(e) => setTopic(e.target.value)}>
            {TOPICS.map((t) => (
              <option key={t.code} value={t.code}>
                {t.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="scheduledFor" required>
            Date et heure de publication (heure de Paris)
          </Label>
          <Input
            id="scheduledFor"
            name="scheduledFor"
            type="datetime-local"
            required
            defaultValue={v.scheduledFor}
            min={minDate}
          />
        </div>
      </div>
      <div>
        <Label htmlFor="summary" required>
          Texte
        </Label>
        <textarea
          id="summary"
          name="summary"
          required
          className={area}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <p className={`mt-1 text-xs ${over ? "text-danger" : "text-muted"}`} data-summary-count>
          {text.length} / {SUMMARY_LIMIT} caractères{over ? " : trop long pour Google" : ""}
        </p>
        <AlcoholHint text={text} onAdd={setText} google />
        {hasPhone(text) && (
          <p className="mt-2 rounded-btn bg-warning/10 px-3 py-2 text-sm" role="status" data-phone-hint>
            Google peut refuser un texte avec un numéro de téléphone.{" "}
            {topic === "OFFER" ? "Retirez-le." : "Retirez-le et choisissez le bouton « Appeler »."}
          </p>
        )}
      </div>
      {topic === "OFFER" ? (
        <p className="text-sm text-muted" data-offer-button>
          Google met lui-même le bouton « Voir l&apos;offre » : donnez son adresse dans « Lien de l&apos;offre ».
        </p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          <div>
            <Label htmlFor="ctaType">Bouton d&apos;action</Label>
            <Select id="ctaType" name="ctaType" value={cta} onChange={(e) => setCta(e.target.value)}>
              {CTAS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>
          {cta && cta !== "CALL" && (
            <div>
              <Label htmlFor="ctaUrl" required>
                Adresse du bouton (https://…)
              </Label>
              <Input
                id="ctaUrl"
                name="ctaUrl"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://"
              />
            </div>
          )}
        </div>
      )}
      {(topic === "EVENT" || topic === "OFFER") && (
        <fieldset
          className="grid gap-3 rounded-xl border border-border bg-surface-2/60 p-4 lg:grid-cols-2"
          data-event-fields
        >
          <legend className="px-1 text-sm font-medium">{topic === "EVENT" ? "Événement" : "Offre"}</legend>
          <div className="lg:col-span-2">
            <Label htmlFor="eventTitle" required>
              Titre (58 caractères au plus)
            </Label>
            <Input id="eventTitle" name="eventTitle" maxLength={58} defaultValue={v.eventTitle ?? ""} />
          </div>
          <div>
            <Label htmlFor="eventStartDate" required>
              Début
            </Label>
            <Input id="eventStartDate" name="eventStartDate" type="date" defaultValue={v.eventStartDate ?? ""} />
          </div>
          <div>
            <Label htmlFor="eventStartTime">Heure de début (sinon, dès minuit)</Label>
            <Input id="eventStartTime" name="eventStartTime" type="time" defaultValue={v.eventStartTime ?? ""} />
          </div>
          <div>
            <Label htmlFor="eventEndDate" required>
              Fin
            </Label>
            <Input id="eventEndDate" name="eventEndDate" type="date" defaultValue={v.eventEndDate ?? ""} />
          </div>
          <div>
            <Label htmlFor="eventEndTime">Heure de fin (sinon, 23 h 59)</Label>
            <Input id="eventEndTime" name="eventEndTime" type="time" defaultValue={v.eventEndTime ?? ""} />
          </div>
          {topic === "OFFER" && (
            <>
              <div>
                <Label htmlFor="offerCoupon">Code promo (facultatif)</Label>
                <Input id="offerCoupon" name="offerCoupon" maxLength={58} defaultValue={v.offerCoupon ?? ""} />
              </div>
              <div>
                <Label htmlFor="offerUrl">Lien de l&apos;offre (facultatif, https://…)</Label>
                <Input id="offerUrl" name="offerUrl" type="url" defaultValue={v.offerUrl ?? ""} />
              </div>
              <div className="lg:col-span-2">
                <Label htmlFor="offerTerms">Conditions (facultatif)</Label>
                <textarea
                  id="offerTerms"
                  name="offerTerms"
                  defaultValue={v.offerTerms ?? ""}
                  className="min-h-20 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm"
                />
              </div>
            </>
          )}
        </fieldset>
      )}
    </>
  );
}
