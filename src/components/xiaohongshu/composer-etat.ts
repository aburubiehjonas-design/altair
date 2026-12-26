"use client";
import { useEffect, useRef, useState } from "react";
import { showToast } from "@/components/ui/toast";
import { addDaysIso, isHHMM, parisInstant } from "@/lib/social/rules";
import { cleBrouillon, ecrireBrouillon, lireBrouillon, type XhsBrouillon } from "@/lib/xiaohongshu/brouillon";
import { dishKey, photosDuSujet } from "@/lib/xiaohongshu/dishes";
import { AUTO_TIME, checkPost, isKind, propose, type Subject, type XhsKind } from "@/lib/xiaohongshu/rules";
import type { ComposerProps, Dish, Photo } from "./composer-commun";

/** Garde la publication commencée dans l'onglet, et la rend une fois à l'ouverture. */
function useBrouillonGarde(cle: string, today: string, etat: string, rendre: (b: XhsBrouillon) => void) {
  const depart = useRef<string | null>(null);
  const reprendre = useRef(rendre);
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

  return () => {
    try {
      sessionStorage.removeItem(cle);
    } catch {
      // stockage refusé par le navigateur
    }
  };
}

/** Tout ce que la personne a choisi et écrit : sujet, texte, hashtags, photos, moment. */
export function useRedaction({ establishmentId, facts, dishes, menus, photos, today, initial }: ComposerProps) {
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
  const oublier = useBrouillonGarde(cle, today, etat, (b: XhsBrouillon) => {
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

  return {
    vue,
    error,
    setError,
    kind,
    setKind,
    dish,
    dishId,
    setDishId,
    ownZh,
    setOwnZh,
    menuId,
    setMenuId,
    event,
    setEvent,
    closure,
    setClosure,
    subjectFor,
    dishPhoto,
    load,
    sujetConnu,
    proposal,
    title,
    setTitle,
    body,
    setBody,
    tags,
    setTags,
    media,
    setMedia,
    day,
    setDay,
    time,
    setTime,
    edited: title !== proposal.title || body !== proposal.body,
    oublier,
  };
}
export type Redaction = ReturnType<typeof useRedaction>;

/** Le contrôle affiché à côté de l'aperçu : les mêmes règles que le serveur. */
export function controler(r: Redaction, { facts, nowIso }: ComposerProps) {
  const { kind, title, body, tags, media, day, time, sujetConnu, subjectFor } = r;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) && isHHMM(time) ? parisInstant(day, time) : null;
  const sujet = sujetConnu ? subjectFor({ kind }) : null;
  const eventDay = sujet?.kind === "soiree" ? sujet.day : null;
  return checkPost({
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
}
