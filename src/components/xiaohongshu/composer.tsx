"use client";
import { StagedRows } from "@/components/ui/staged-rows";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Check } from "lucide-react";
import { Alert, Button, Card, CardTitle, Input, Label, Select, buttonClass } from "@/components/ui/primitives";
import { Img } from "@/components/ui/img";
import { showToast } from "@/components/ui/toast";
import { cn } from "@/components/ui/cn";
import { addDaysIso, isHHMM, parisInstant } from "@/lib/social/rules";
import { dishKey, photosDuSujet } from "@/lib/xiaohongshu/dishes";
import {
  AUTO_TIME,
  BODY_MAX,
  EVENTS,
  KINDS,
  PHOTOS_MAX,
  TITLE_MAX,
  checkPost,
  euros,
  firstBlocking,
  frDate,
  fullText,
  isKind,
  len,
  propose,
  type Subject,
  type XhsFacts,
  type XhsKind,
} from "@/lib/xiaohongshu/rules";
import { cleBrouillon, ecrireBrouillon, lireBrouillon, type XhsBrouillon } from "@/lib/xiaohongshu/brouillon";
import { saveXhsPostAction } from "@/app/(app)/xiaohongshu/actions";
import { estCoupureReseau, MESSAGE_COUPURE, selonPanne } from "@/lib/web/coupure-reseau";

type Dish = { id: string; name: string; price: string | null; zh: string | null };
type Menu = { id: string; subject: Extract<Subject, { kind: "menu" }> };
type Photo = { id: string; title: string | null; recipeId: string | null; used: boolean };
export type Initial = {
  id: string;
  vue: string;
  kind: string;
  label: string;
  title: string;
  body: string;
  french: string | null;
  tags: string[];
  media: string[];
  day: string;
  time: string;
};

const chip = (on: boolean) =>
  cn(
    "inline-flex min-h-11 flex-wrap items-center gap-x-2 rounded-lg border px-3.5 py-1.5 text-left text-sm",
    on
      ? "border-accent bg-accent-soft font-semibold text-accent"
      : "border-border bg-surface font-medium text-fg hover:border-border-strong",
  );
const area =
  "w-full rounded-btn border border-border bg-surface px-3 py-2 text-base leading-relaxed text-fg shadow-xs lg:text-sm";

/** Préparer (v0.791) : sujet → texte chinois, traduction, hashtags, photos, contrôle. Le serveur refait le contrôle. */
export function XhsComposer({
  establishmentId,
  facts,
  dishes,
  menus,
  photos,
  photosTotal,
  nowIso,
  today,
  initial,
}: {
  establishmentId: string;
  facts: XhsFacts;
  dishes: Dish[];
  menus: Menu[];
  photos: Photo[];
  /** Photos en tout, au-delà de celles proposées ici. */
  photosTotal: number;
  nowIso: string;
  today: string;
  initial: Initial | null;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  // Figée à l'ouverture, comme la saisie : la page peut se mettre à jour derrière.
  const [vue, setVue] = useState(initial?.vue);
  const [error, setError] = useState<string | null>(null);
  const tomorrow = addDaysIso(today, 1);
  const nextClosure = facts.closedDays.find((d) => d > today) ?? addDaysIso(today, 7);

  // Sujet
  const [kind, setKind] = useState<XhsKind>(
    initial && isKind(initial.kind) ? initial.kind : dishes.length ? "plat" : "ambiance",
  );
  const [dishId, setDishId] = useState(dishes[0]?.id ?? "");
  const [ownZh, setOwnZh] = useState("");
  const [menuId, setMenuId] = useState(menus[0]?.id ?? "");
  const [event, setEvent] = useState({ code: "jazz", day: addDaysIso(today, 7), time: "20:00" });
  const [closure, setClosure] = useState({ from: nextClosure, to: nextClosure });
  const dish = dishes.find((d) => d.id === dishId);

  const subjectFor = (o: {
    kind: XhsKind;
    dish?: Dish | undefined;
    zh?: string;
    menuId?: string;
    event?: typeof event;
    closure?: typeof closure;
  }): Subject => {
    const m = menus.find((x) => x.id === (o.menuId ?? menuId));
    const ev = o.event ?? event,
      cl = o.closure ?? closure,
      d = o.dish ?? dish;
    if (o.kind === "plat" && d)
      return { kind: "plat", name: d.name, zh: (o.zh ?? ownZh).trim() || d.zh, price: d.price };
    if (o.kind === "menu" && m) return m.subject;
    if (o.kind === "soiree")
      return { kind: "soiree", event: ev.code, day: ev.day || tomorrow, time: ev.time || "20:00" };
    if (o.kind === "fermeture") {
      const from = cl.from || nextClosure;
      return { kind: "fermeture", from, to: cl.to && cl.to >= from ? cl.to : from };
    }
    return { kind: "ambiance" };
  };
  /** Photo du plat : celle de sa fiche technique, sinon une photo qui porte son nom. Jamais une photo au hasard. */
  const dishPhoto = (d: Dish | undefined) =>
    d &&
    (photos.find((p) => p.recipeId === d.id) ?? photos.find((p) => p.title && dishKey(p.title) === dishKey(d.name)));

  const first = propose(subjectFor({ kind }), facts);
  const [proposal, setProposal] = useState(
    initial
      ? {
          ...first,
          title: initial.title,
          body: initial.body,
          fr: initial.french ?? "",
          label: initial.label,
          tags: [
            ...initial.tags.filter((t) => !first.tags.some((x) => x.zh === t)).map((zh) => ({ zh, fr: "" })),
            ...first.tags,
          ],
        }
      : first,
  );
  const [title, setTitle] = useState(proposal.title);
  const [body, setBody] = useState(proposal.body);
  const [tags, setTags] = useState<string[]>(initial?.tags ?? proposal.selected);
  const [media, setMedia] = useState<string[]>(() => {
    if (initial) return initial.media;
    const p = kind === "plat" ? dishPhoto(dish) : undefined;
    return p ? [p.id] : [];
  });
  const [day, setDay] = useState(initial?.day ?? tomorrow);
  const [time, setTime] = useState(initial?.time ?? AUTO_TIME);

  // Publication rouverte : la date de sa soirée n'est pas connue tant qu'un sujet n'a pas été choisi de nouveau.
  const [sujetConnu, setSujetConnu] = useState(!initial);
  const load = (o: Parameters<typeof subjectFor>[0], photo?: Photo) => {
    const p = propose(subjectFor(o), facts);
    setSujetConnu(true);
    setProposal(p);
    setTitle(p.title);
    setBody(p.body);
    setTags(p.selected);
    setMedia((cur) => photosDuSujet(cur, kind === "plat" ? dishPhoto(dish)?.id : undefined, photo?.id));
    setError(null);
  };

  // Publication commencée puis page quittée ou fermée par le téléphone : elle revient à la réouverture.
  const cle = cleBrouillon(establishmentId, initial?.id ?? null);
  const etat = JSON.stringify({
    kind,
    dishId,
    ownZh,
    menuId,
    event,
    closure,
    title,
    body,
    tags,
    media,
    day,
    time,
    vue,
  } satisfies XhsBrouillon);
  const depart = useRef<string | null>(null);
  const reprendre = useRef((b: XhsBrouillon) => {
    const d = dishes.find((x) => x.id === b.dishId);
    if ((b.kind === "plat" && !d) || (b.kind === "menu" && !menus.some((m) => m.id === b.menuId))) return;
    const { kind: k, menuId: m, event: ev, closure: cl } = b;
    if (!initial)
      setProposal(propose(subjectFor({ kind: k, dish: d, zh: b.ownZh, menuId: m, event: ev, closure: cl }), facts));
    setKind(k);
    setDishId(b.dishId);
    setOwnZh(b.ownZh);
    setMenuId(m);
    setEvent(ev);
    setClosure(cl);
    setTitle(b.title);
    setBody(b.body);
    setTags(b.tags);
    setMedia(b.media);
    setDay(b.day);
    setTime(b.time);
    // Le texte retrouvé part de l'ancienne version : le serveur le voit et ne remplace pas celle d'un collègue (tour 54).
    if (b.vue) setVue(b.vue);
    showToast("Votre publication commencée est revenue. Vérifiez-la, puis programmez.");
  });
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const b = lireBrouillon(sessionStorage.getItem(cle), Date.now(), today);
        if (b) reprendre.current(b);
      } catch {
        // stockage refusé par le navigateur
      }
    }, 0);
    return () => clearTimeout(t);
  }, [cle, today]);
  useEffect(() => {
    if (depart.current === null) depart.current = etat;
    if (depart.current === etat) return;
    try {
      sessionStorage.setItem(cle, ecrireBrouillon(JSON.parse(etat) as XhsBrouillon, Date.now()));
    } catch {
      // stockage plein ou refusé : comme avant, la publication commencée est perdue
    }
  }, [cle, etat]);

  const edited = title !== proposal.title || body !== proposal.body;
  const french = edited ? "" : proposal.fr;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) && isHHMM(time) ? parisInstant(day, time) : null;
  const sujet = sujetConnu ? subjectFor({ kind }) : null;
  const eventDay = sujet?.kind === "soiree" ? sujet.day : null;
  const checks = checkPost({
    kind,
    title,
    body,
    tags,
    photos: media.length,
    at,
    now: new Date(nowIso),
    closedDays: facts.closedDays,
    eventDay,
    lastDay: eventDay ?? (sujet?.kind === "fermeture" || sujet?.kind === "menu" ? sujet.to : null),
  });
  const blocked = firstBlocking(checks);
  // Ce qui reste à faire d'abord, le reste ensuite : huit lignes au même poids cachaient la seule à corriger.
  const aReprendre = checks.filter((c) => c.state !== "bon");
  const bons = checks.filter((c) => c.state === "bon");
  const unknownDish = kind === "plat" && !!dish && !dish.zh;
  const known = new Set(photos.map((p) => p.id));
  const shownPhotos = [
    ...media.filter((id) => !known.has(id)).map((id) => ({ id, title: null, recipeId: null, used: true })),
    ...photos,
  ];

  const oublier = () => {
    try {
      sessionStorage.removeItem(cle);
    } catch {
      // stockage refusé par le navigateur
    }
  };
  const save = () =>
    start(async () => {
      const zh = ownZh.trim();
      let r: Awaited<ReturnType<typeof saveXhsPostAction>>;
      try {
        r = await saveXhsPostAction({
          id: initial?.id ?? null,
          vue: vue ?? null,
          establishmentId,
          kind,
          label: edited && !initial ? `${proposal.label} (texte modifié)` : proposal.label,
          title,
          body,
          french,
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
      if (r.status === "error") {
        setError(r.message);
        // Réécrite par un collègue : la page rechargée montre sa version, pas le texte refusé.
        if (r.conflit) oublier();
        return;
      }
      oublier();
      showToast(`Programmée le ${frDate(day)} à ${time.replace(":", " h ")}.`);
      router.push(`/xiaohongshu?e=${establishmentId}`);
      router.refresh();
    });

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]" data-xhs-composer>
      <div className="grid min-w-0 gap-4">
        <Card>
          <CardTitle>De quoi parlez-vous ?</CardTitle>
          <div role="group" aria-label="Sujet" className="flex flex-wrap gap-2">
            {KINDS.filter((k) => (k.code !== "plat" || dishes.length) && (k.code !== "menu" || menus.length)).map(
              (k) => (
                <button
                  key={k.code}
                  type="button"
                  aria-pressed={kind === k.code}
                  className={chip(kind === k.code)}
                  onClick={() => {
                    setKind(k.code);
                    load({ kind: k.code }, k.code === "plat" ? dishPhoto(dish) : undefined);
                  }}
                >
                  {k.label}
                </button>
              ),
            )}
          </div>
          {kind === "plat" && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="xhs-dish">Plat, repris de vos fiches techniques</Label>
                <Select
                  id="xhs-dish"
                  value={dishId}
                  onChange={(e) => {
                    const d = dishes.find((x) => x.id === e.target.value);
                    setDishId(e.target.value);
                    setOwnZh("");
                    load({ kind: "plat", dish: d, zh: "" }, dishPhoto(d));
                  }}
                >
                  {dishes.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                      {d.price ? `, ${euros(d.price, "fr")}` : ""}
                    </option>
                  ))}
                </Select>
              </div>
              {unknownDish && (
                <div>
                  <Label htmlFor="xhs-zh">Nom du plat en chinois</Label>
                  <Input
                    id="xhs-zh"
                    lang="zh"
                    value={ownZh}
                    maxLength={20}
                    aria-describedby="xhs-zh-help"
                    onChange={(e) => {
                      setOwnZh(e.target.value);
                      load({ kind: "plat", zh: e.target.value }, dishPhoto(dish));
                    }}
                  />
                  <p id="xhs-zh-help" className="mt-1 text-xs text-muted">
                    ALTAIR ne connaît pas encore ce nom. Écrivez-le une fois, il sera gardé. Vide : le nom français est
                    utilisé.
                  </p>
                </div>
              )}
            </div>
          )}
          {kind === "menu" && (
            <div className="mt-4 max-w-md">
              <Label htmlFor="xhs-menu">Menu</Label>
              <Select
                id="xhs-menu"
                value={menuId}
                onChange={(e) => {
                  setMenuId(e.target.value);
                  load({ kind: "menu", menuId: e.target.value });
                }}
              >
                {menus.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.subject.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {kind === "soiree" && (
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div>
                <Label htmlFor="xhs-event">Soirée</Label>
                <Select
                  id="xhs-event"
                  value={event.code}
                  onChange={(e) => {
                    const v = { ...event, code: e.target.value };
                    setEvent(v);
                    load({ kind: "soiree", event: v });
                  }}
                >
                  {EVENTS.map((e) => (
                    <option key={e.code} value={e.code}>
                      {e.fr.charAt(0).toUpperCase() + e.fr.slice(1)}
                    </option>
                  ))}
                </Select>
              </div>
              {(["day", "time"] as const).map((k) => (
                <div key={k}>
                  <Label htmlFor={`xhs-event-${k}`}>{k === "day" ? "Jour de la soirée" : "Début"}</Label>
                  <Input
                    id={`xhs-event-${k}`}
                    type={k === "day" ? "date" : "time"}
                    min={k === "day" ? today : undefined}
                    value={event[k]}
                    onChange={(e) => {
                      const v = { ...event, [k]: e.target.value };
                      setEvent(v);
                      load({ kind: "soiree", event: v });
                    }}
                  />
                </div>
              ))}
            </div>
          )}
          {kind === "fermeture" && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {(["from", "to"] as const).map((k) => (
                <div key={k}>
                  <Label htmlFor={`xhs-close-${k}`}>{k === "from" ? "Fermé du" : "au (compris)"}</Label>
                  <Input
                    id={`xhs-close-${k}`}
                    type="date"
                    min={k === "from" ? today : closure.from}
                    value={closure[k]}
                    onChange={(e) => {
                      const v = { ...closure, [k]: e.target.value };
                      if (v.to < v.from) v.to = v.from;
                      setClosure(v);
                      load({ kind: "fermeture", closure: v });
                    }}
                  />
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <CardTitle hint={`${media.length} choisie${media.length > 1 ? "s" : ""}, ${PHOTOS_MAX} au plus`}>
            Photos
          </CardTitle>
          {shownPhotos.length ? (
            <div className="grid max-h-96 grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2 overflow-y-auto p-0.5">
              <StagedRows
                first={40}
                rows={shownPhotos.map((p, i) => {
                  const rank = media.indexOf(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={rank >= 0}
                      aria-label={`${p.title ?? `Photo ${i + 1}`}${p.used ? ", déjà utilisée" : ""}`}
                      title={p.title ?? undefined}
                      disabled={rank < 0 && media.length >= PHOTOS_MAX}
                      onClick={() => setMedia(rank >= 0 ? media.filter((x) => x !== p.id) : [...media, p.id])}
                      className={cn(
                        "relative aspect-3/4 overflow-hidden rounded-lg border-2 bg-surface-3 disabled:opacity-50",
                        rank >= 0 ? "border-accent" : "border-transparent hover:border-border-strong",
                      )}
                    >
                      <Img
                        src={`/media/${p.id}?vignette=1`}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                      {rank >= 0 && (
                        <span className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-white">
                          {rank + 1}
                        </span>
                      )}
                    </button>
                  );
                })}
              />
            </div>
          ) : (
            <p className="text-sm">
              Aucune photo pour l&apos;instant.{" "}
              <Link href={`/instagram/photos?e=${establishmentId}`} className="text-accent underline">
                Ajouter dans Mes photos
              </Link>
            </p>
          )}
          {photosTotal > photos.length && (
            <p className="mt-3 text-sm text-muted">
              {photos.length} photos proposées : les plus récentes et celles de vos plats.
            </p>
          )}
          <p className="mt-3 text-sm text-muted">
            ALTAIR recadre chaque photo en 1080 × 1440, le format conseillé. La photo n° 1 sert de couverture.
          </p>
        </Card>

        <Card>
          <CardTitle
            action={
              edited ? (
                <button
                  type="button"
                  className={buttonClass("secondary", "sm")}
                  onClick={() => {
                    setTitle(proposal.title);
                    setBody(proposal.body);
                  }}
                >
                  Revenir au texte proposé
                </button>
              ) : undefined
            }
          >
            Texte en chinois
          </CardTitle>
          <Label htmlFor="xhs-title">
            Titre ({len(title)} sur {TITLE_MAX})
          </Label>
          <Input id="xhs-title" lang="zh" value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="mt-3 grid gap-3 xl:grid-cols-2">
            <div>
              <Label htmlFor="xhs-body">
                Texte ({len(fullText(body, tags))} sur {BODY_MAX}, hashtags compris)
              </Label>
              <textarea
                id="xhs-body"
                lang="zh"
                rows={9}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className={area}
              />
            </div>
            <div className="rounded-lg bg-surface-2 px-4 py-3 text-sm xl:mt-6" data-xhs-french>
              <p className="font-semibold">{french ? "Ce que dit le texte, en français" : "Texte chinois modifié"}</p>
              <p className="mt-1 whitespace-pre-line leading-relaxed">
                {french ||
                  "La traduction ne suit plus. Faites relire votre version, ou choisissez de nouveau un sujet."}
              </p>
            </div>
          </div>
        </Card>

        <Card>
          <CardTitle hint={`${tags.length} choisi${tags.length > 1 ? "s" : ""}, 3 à 5 conseillés`}>Hashtags</CardTitle>
          <div className="flex flex-wrap gap-2">
            {proposal.tags.map((t) => {
              const on = tags.includes(t.zh);
              return (
                <button
                  key={t.zh}
                  type="button"
                  aria-pressed={on}
                  className={chip(on)}
                  onClick={() => setTags(on ? tags.filter((x) => x !== t.zh) : [...tags, t.zh])}
                >
                  <span lang="zh" className="font-semibold">
                    {t.zh}
                  </span>
                  {t.fr && <span className="text-xs">{t.fr}</span>}
                </button>
              );
            })}
          </div>
        </Card>

        <Card>
          <CardTitle>Quand ?</CardTitle>
          <div className="grid max-w-md grid-cols-2 gap-3">
            <div>
              <Label htmlFor="xhs-day">Jour</Label>
              <Input id="xhs-day" type="date" min={today} value={day} onChange={(e) => setDay(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="xhs-time">Heure de Paris</Label>
              <Input id="xhs-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </div>
          <p className="mt-3 text-sm text-muted">
            À cette heure, votre téléphone sonne avec la publication prête. Xiaohongshu ne laisse pas un logiciel
            publier à votre place.
          </p>
        </Card>
      </div>

      <div className="grid min-w-0 gap-4 lg:sticky lg:top-20">
        <Card aria-label="Aperçu">
          <CardTitle>Aperçu</CardTitle>
          <div className="mx-auto flex aspect-3/4 max-h-96 max-w-full items-center justify-center overflow-hidden rounded-lg bg-surface-3">
            {media[0] ? (
              <Img src={`/media/${media[0]}`} alt="Couverture choisie" className="h-full w-full object-cover" />
            ) : (
              <span className="text-sm text-muted">Pas encore de photo</span>
            )}
          </div>
          <div className="mt-3 space-y-2 text-sm leading-relaxed wrap-anywhere" lang="zh">
            <p className="text-body font-bold">{title}</p>
            <p className="whitespace-pre-line">{body}</p>
            <p className="text-accent">{tags.join(" ")}</p>
          </div>
        </Card>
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
            {error && <Alert tone="danger" title={error} />}
          </div>
        </Card>
      </div>
    </div>
  );
}
