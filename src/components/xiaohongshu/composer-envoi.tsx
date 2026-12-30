"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { saveXhsPostAction } from "@/app/(app)/xiaohongshu/actions";
import { cn } from "@/components/ui/cn";
import { Img } from "@/components/ui/img";
import { Alert, Button, Card, CardTitle } from "@/components/ui/primitives";
import { showToast } from "@/components/ui/toast";
import { estCoupureReseau, MESSAGE_COUPURE, selonPanne } from "@/lib/web/coupure-reseau";
import { firstBlocking, frDate } from "@/lib/xiaohongshu/rules";
import type { ComposerProps } from "./composer-commun";
import { controler, type Redaction } from "./composer-etat";

type Props = { r: Redaction; p: ComposerProps };

/** Enregistre la publication, puis revient au calendrier. Un refus laisse la saisie à l'écran. */
function useEnregistrer(r: Redaction, { establishmentId, initial }: ComposerProps) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const { vue, kind, dish, ownZh, proposal, edited, title, body, tags, media, day, time, setError, oublier } = r;
  const save = () =>
    start(async () => {
      const zh = ownZh.trim();
      let res: Awaited<ReturnType<typeof saveXhsPostAction>>;
      try {
        res = await saveXhsPostAction({
          id: initial?.id ?? null,
          vue: vue ?? null,
          establishmentId,
          kind,
          label: edited && !initial ? `${proposal.label} (texte modifié)` : proposal.label,
          title,
          body,
          french: edited ? "" : proposal.fr,
          hashtags: tags,
          mediaIds: media,
          day,
          time,
          dish: kind === "plat" && dish && zh ? { name: dish.name, zh } : null,
        });
      } catch (e) {
        // Coupure de réseau : le texte reste à l'écran (audit Marketing 23/12).
        if (estCoupureReseau(e)) return setError(selonPanne(e, MESSAGE_COUPURE));
        throw e;
      }
      if (res.status === "error") {
        setError(res.message);
        // Réécrite par un collègue : la page rechargée montre sa version, pas le texte refusé.
        if (res.conflit) oublier();
        return;
      }
      oublier();
      showToast(`Programmée le ${frDate(day)} à ${time.replace(":", " h ")}.`);
      router.push(`/xiaohongshu?e=${establishmentId}`);
      router.refresh();
    });
  return { busy, save };
}

/** Ce que verront les lecteurs. */
export function CarteApercu({ r }: Pick<Props, "r">) {
  const { media, title, body, tags } = r;
  return (
    <Card aria-label="Aperçu">
      <CardTitle>Aperçu</CardTitle>
      {media[0] ? (
        <div className="mx-auto flex aspect-3/4 max-h-96 max-w-full items-center justify-center overflow-hidden rounded-lg bg-surface-3">
          <Img src={`/media/${media[0]}`} alt="Couverture choisie" className="h-full w-full object-cover" />
        </div>
      ) : (
        // Un grand cadre gris repoussait le contrôle et son bouton hors de l'écran (C04-455).
        <p className="rounded-lg bg-surface-3 px-3 py-6 text-center text-sm text-muted">Pas encore de photo</p>
      )}
      <div className="mt-3 space-y-2 text-sm leading-relaxed wrap-anywhere" lang="zh">
        <p className="text-body font-bold">{title}</p>
        <p className="whitespace-pre-line">{body}</p>
        <p className="text-accent">{tags.join(" ")}</p>
      </div>
    </Card>
  );
}

/** Ce qui reste à corriger, puis le bouton. Le serveur refait le contrôle. */
export function CarteControle({ r, p }: Props) {
  const { busy, save } = useEnregistrer(r, p);
  const checks = controler(r, p);
  const blocked = firstBlocking(checks);
  // Ce qui reste à faire d'abord, le reste ensuite : huit lignes au même poids cachaient la seule à corriger.
  const aReprendre = checks.filter((c) => c.state !== "bon");
  const bons = checks.filter((c) => c.state === "bon");
  return (
    <Card>
      <CardTitle>Contrôle avant publication</CardTitle>
      <div className="text-sm" data-xhs-checks>
        {aReprendre.length > 0 && (
          <ul className="mb-3 space-y-2">
            {aReprendre.map((c) => (
              <li
                key={c.code}
                className={cn(
                  "rounded-lg border px-3 py-2",
                  c.state === "voir" ? "border-warning/40 bg-warning/5" : "border-danger/40 bg-danger/5",
                )}
              >
                <strong className={c.state === "voir" ? "text-warning" : "text-danger"}>
                  {c.state === "voir" ? "À voir" : "Corriger"}
                </strong>{" "}
                {c.label}
              </li>
            ))}
          </ul>
        )}
        <ul className="space-y-1.5 text-muted">
          {bons.map((c) => (
            <li key={c.code} className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="Bon" />
              <span>{c.label}</span>
            </li>
          ))}
        </ul>
      </div>
      <Button type="button" className="mt-4 w-full" disabled={!!blocked || busy} onClick={save}>
        {busy ? "Enregistrement…" : "Programmer"}
      </Button>
      <div aria-live="polite" className="mt-3">
        {r.error && <Alert tone="danger" title={r.error} />}
      </div>
    </Card>
  );
}
