import { describe, expect, it } from "vitest";
import {
  fromAbsenceRequests,
  fromDeliveries,
  fromOpenGaps,
  groupAcrossPlaces,
  dayMoment,
  momentText,
  fitInTime,
  laterText,
  sortedByMoment,
  formatMinutes,
  fromHaccpNow,
  fromHygieneTraining,
  foldTasks,
  fromWatchItem,
  parisHourOf,
  parseTimeChoice,
  offersTimeChoice,
  rankTodos,
  totalMinutes,
  type TodoTask,
} from "@/lib/home/todo";
import { buildNowList, controlsIn, type NowTask } from "@/lib/haccp/now";
import { dayTiles } from "@/components/home/service-briefing";
import type { ServiceBriefing } from "@/lib/services/steering/service-briefing";
import { busiest } from "@/lib/home/briefing";
import { homeBrief } from "@/lib/home/figures";

const t = (o: Partial<TodoTask> & { key: string }): TodoTask => ({
  module: "rh",
  level: "temps",
  title: o.key,
  detail: "",
  date: null,
  amount: null,
  minutes: 5,
  href: "/",
  action: "Voir",
  ...o,
});

describe("accueil « À faire » : règle de priorité", () => {
  it("range par niveau, puis date la plus proche, puis plus gros montant", () => {
    const list = rankTodos([
      t({ key: "temps" }),
      t({ key: "ce-soir", level: "jour" }),
      t({ key: "semaine-tard", level: "semaine", date: "2026-12-20" }),
      t({ key: "semaine-petit", level: "semaine", date: "2026-12-15", amount: "10.00" }),
      t({ key: "semaine-gros", level: "semaine", date: "2026-12-15", amount: "1240.50" }),
      t({ key: "semaine-sans-date", level: "semaine" }),
      t({ key: "urgent", level: "urgent" }),
    ]);
    expect(list.map((x) => x.key)).toEqual([
      "urgent",
      "ce-soir",
      "semaine-gros",
      "semaine-petit",
      "semaine-tard",
      "semaine-sans-date",
      "temps",
    ]);
  });

  it("à échéance égale, l'heure limite la plus proche d'abord (C08-264)", () => {
    const at = (key: string, hour?: string) => t({ key, level: "jour", date: "2026-12-30", hour });
    expect(rankTodos([at("sans-heure"), at("15h", "15:00"), at("11h", "11:00")]).map((x) => x.key)).toEqual([
      "11h",
      "15h",
      "sans-heure",
    ]);
  });

  it("« J'ai 15 min » garde les plus importantes qui tiennent, saute celles trop longues", () => {
    const ranked = rankTodos([
      t({ key: "a", level: "urgent", minutes: 5 }),
      t({ key: "b", level: "urgent", minutes: 30 }),
      t({ key: "c", level: "semaine", minutes: 8 }),
      t({ key: "d", level: "temps", minutes: 3 }),
    ]);
    const r = fitInTime(ranked, 15);
    expect(r.shown.map((x) => x.key)).toEqual(["a", "c"]);
    expect(r.hidden).toBe(2);
    expect(totalMinutes(r.shown)).toBe(13);
    expect(fitInTime(ranked, null).shown).toHaveLength(4);
  });

  it("une longue tâche à finir avant ce soir se commence aussi (C08-267)", () => {
    const list = [t({ key: "nettoyages", level: "jour", minutes: 70, parts: 14 }), t({ key: "avis", minutes: 8 })];
    expect(fitInTime(list, 15).shown).toMatchObject([{ key: "nettoyages", minutes: 15, whole: 70 }]);
  });

  it("une tâche urgente écartée par le temps choisi se dit (C08-154)", () => {
    const list = [
      t({ key: "a", level: "urgent", minutes: 5 }),
      t({ key: "b", level: "urgent", minutes: 60 }),
      t({ key: "c", level: "semaine", minutes: 40 }),
    ];
    expect(fitInTime(list, 15)).toMatchObject({ hidden: 2, hiddenUrgent: 1 });
    expect(fitInTime(list, null).hiddenUrgent).toBe(0);
    expect(laterText(13, 3)).toBe("13 autres tâches, dont 3 urgentes, quand vous aurez plus de temps");
    expect(laterText(2, 1)).toBe("2 autres tâches, dont 1 urgente, quand vous aurez plus de temps");
    expect(laterText(2, 2)).toBe("2 autres tâches urgentes quand vous aurez plus de temps");
    expect(laterText(4, 0)).toBe("4 autres tâches quand vous aurez plus de temps");
    expect(laterText(1, 0)).toBe("1 autre tâche quand vous aurez plus de temps");
    expect(laterText(1, 1)).toBe("1 autre tâche urgente quand vous aurez plus de temps");
  });

  it("une tâche urgente faite de plusieurs gestes se commence au lieu de disparaître (C08-239)", () => {
    const tally = { key: "k", n: 21, one: "Contrôle", many: "Contrôles", end: " en retard" };
    const list = [
      t({ key: "a", level: "urgent", minutes: 5 }),
      t({ key: "b", level: "urgent", minutes: 42, tally }),
      t({ key: "c", level: "semaine", minutes: 3 }),
    ];
    const r = fitInTime(list, 15);
    expect(r.shown.map((x) => [x.key, x.minutes, x.whole])).toEqual([
      ["a", 5, undefined],
      ["b", 10, 42],
    ]);
    expect(totalMinutes(r.shown)).toBe(15);
    expect(r).toMatchObject({ hidden: 1, hiddenUrgent: 0 });
    // Assez de temps : la tâche entière. Pas urgente, ou d'un seul geste trop long : sautée comme avant.
    expect(fitInTime(list, 60).shown[1]).toEqual(list[1]);
    expect(fitInTime([list[0]!, { ...list[1]!, level: "semaine" }, list[2]!], 15).shown.map((x) => x.key)).toEqual([
      "a",
      "c",
    ]);
    expect(fitInTime([list[0]!, { ...list[1]!, tally: { ...tally, n: 2 } }], 15).shown).toHaveLength(1);
    // Trois minutes de reste ne valent pas la peine de s'y mettre.
    expect(fitInTime([{ ...list[0]!, minutes: 12 }, list[1]!], 15).shown.map((x) => x.key)).toEqual(["a"]);
    // Réunie sur deux restaurants, elle garde son nombre de gestes.
    const [both] = groupAcrossPlaces(["A", "B"].map((place) => ({ ...list[1]!, key: place, place })));
    expect(both).toMatchObject({ minutes: 84, parts: 42 });
    expect(fitInTime([both!], 15).shown[0]).toMatchObject({ minutes: 15, whole: 84 });
  });

  it("si même la première tâche ne tient pas, elle est montrée seule", () => {
    const r = fitInTime([t({ key: "long", minutes: 30 })], 15);
    expect(r.shown.map((x) => x.key)).toEqual(["long"]);
    expect(r.hidden).toBe(0);
  });

  it("lit le choix de temps et écrit les durées simplement", () => {
    expect(parseTimeChoice("15")).toBe(15);
    expect(parseTimeChoice("60")).toBe(60);
    expect(parseTimeChoice("45")).toBeNull();
    expect(parseTimeChoice(undefined)).toBeNull();
    expect(formatMinutes(5)).toBe("5 min");
    expect(formatMinutes(60)).toBe("1 h");
    expect(formatMinutes(75)).toBe("1 h 15");
    expect(formatMinutes(125)).toBe("2 h 05");
  });
});

describe("accueil « À faire » : plusieurs restaurants (C08-245)", () => {
  it("le nom du restaurant passe devant un détail qui peut être coupé", () => {
    const say = (detail: string, place?: string) =>
      groupAcrossPlaces([t({ key: "a", detail, ...(place ? { place } : {}) })])[0]!.detail;
    expect(say("12 salariés sans visite à jour · Café Démo", "Café Démo")).toBe(
      "Café Démo · 12 salariés sans visite à jour",
    );
    expect(say("Café Démo · 3 relevés", "Café Démo")).toBe("Café Démo · 3 relevés");
    expect(say("Café Démo", "Café Démo")).toBe("Café Démo");
    expect(say("sans restaurant")).toBe("sans restaurant");
  });
});

describe("accueil « À faire » : liste longue (C08-134)", () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => i);
  it("cinq tâches puis la suite repliée ; l'urgent toujours entier ; jamais une seule tâche repliée", () => {
    expect(foldTasks("semaine", list(9))).toEqual({ first: list(5), rest: [5, 6, 7, 8] });
    expect(foldTasks("semaine", list(6)).rest).toEqual([]);
    expect(foldTasks("temps", list(7)).rest).toHaveLength(2);
    expect(foldTasks("jour", list(9)).rest).toEqual([]);
    expect(foldTasks("urgent", list(30))).toEqual({ first: list(30), rest: [] });
  });
});

describe("accueil « À faire » : sources", () => {
  it("une alerte RH garde son lien, prend le niveau de sa couleur et une durée par type", () => {
    const dpae = fromWatchItem({
      key: "dpae-1",
      severity: "rouge",
      title: "DPAE non enregistrée",
      detail: "Lucas",
      href: "/equipe/1?onglet=contrats",
      action: "Contrat",
    });
    expect(dpae).toMatchObject({
      level: "urgent",
      minutes: 5,
      action: "Déclarer",
      href: "/equipe/1?onglet=contrats",
      module: "rh",
    });
    const essai = fromWatchItem({
      key: "essai-2",
      severity: "orange",
      title: "Fin de période d'essai",
      detail: "Sarah",
      date: "2026-12-18",
      href: "/equipe/2",
      action: "Fiche",
    });
    expect(essai).toMatchObject({ level: "semaine", minutes: 10, date: "2026-12-18", action: "Décider" });
    const cp = fromWatchItem({
      key: "cp-n1",
      severity: "orange",
      title: "CP N-1",
      detail: "",
      href: "/rh/conges",
      action: "Congés",
    });
    expect(cp).toMatchObject({ minutes: 10, action: "Planifier" });
    // Une ligne qui réunit plusieurs salariés ou journées compte chacun, et peut se commencer (C08-241).
    const many = (key: string, n: number) =>
      fromWatchItem({ key, severity: "rouge", title: "T", detail: "", href: "/rh", action: "Voir", n });
    expect(many("visites-retard", 1)).toMatchObject({ minutes: 10 });
    expect(many("visites-retard", 12)).toMatchObject({ minutes: 65, parts: 12 });
    expect(many("heures-a-confirmer", 30).minutes).toBe(34);
    expect(fitInTime([many("visites-retard", 12)], 15).shown[0]).toMatchObject({ minutes: 15, whole: 65 });
    // Sans mot de paie ni « rien n'est bloqué » dans l'urgent (C08-157).
    const rh = (key: string, title: string, detail = "") =>
      fromWatchItem({ key, severity: "rouge", title, detail, href: "/rh", action: "Page" });
    expect(rh("cp-n1", "CP N-1 à solder avant le 31/05").title).toBe("Congés de l'an dernier à solder avant le 31/05");
    expect(rh("bande", "Bande d'heures ≠ 0 au 31/12").title).toBe("Compteurs d'heures à solder au 31/12");
    expect(
      rh("planning-alertes", "Planning de la semaine", "2 alertes (repos, durées…) : à regarder, rien n'est bloqué"),
    ).toMatchObject({ title: "Alertes sur le planning de la semaine", detail: "2 alertes (repos, durées…)" });
    // Le bouton dit le geste, jamais le nom de la page (C08-135).
    for (const [key, action] of [
      ["planning-alertes", "Regarder"],
      ["heures-a-confirmer", "Confirmer"],
      ["cp-a-confirmer", "Confirmer"],
      ["retour-arret-1", "Informer"],
    ] as const)
      expect(
        fromWatchItem({ key, severity: "orange", title: "", detail: "", href: "/rh", action: "Page" }).action,
        key,
      ).toBe(action);
    const sig = fromWatchItem({
      key: "signatures",
      severity: "bleu",
      title: "Documents non signés",
      detail: "",
      href: "/equipe",
      action: "Voir",
    });
    expect(sig).toMatchObject({ level: "temps", minutes: 2 });
  });

  it("HACCP : en retard = urgent, maintenant = cette semaine, plus tard = rien ; regroupé par type", () => {
    const task = (
      key: string,
      kind: NowTask["kind"],
      state: NowTask["state"],
      dueBy: string | null = null,
    ): NowTask => ({
      key,
      kind,
      state,
      title: key,
      detail: null,
      dueBy,
      href: `/haccp/${key}`,
      why: {} as NowTask["why"],
    });
    const out = fromHaccpNow(
      [
        task("Chambre froide 1", "releve", "en_retard", "11:00"),
        task("Chambre froide 2", "releve", "en_retard", "11:00"),
        task("Plonge", "nettoyage", "maintenant", "15:00"),
        task("Soir", "releve", "plus_tard", "19:00"),
      ],
      "2026-12-14",
      { homeHref: "/haccp" },
    );
    // Tour 29 : avant 4 h, l'heure limite dépassée est celle d'hier, sauf une heure d'après minuit.
    const night = (due: string) =>
      fromHaccpNow([task("Hotte", "nettoyage", "en_retard", due)], "2027-01-01", { homeHref: "/haccp", eve: true })[0]!
        .detail;
    expect(night("15:00")).toContain("prévu hier à 15:00");
    expect(night("00:15")).toContain("prévu à 00:15");
    // UX-A3 (audit v0.610) : le relevé du soir apparaît aussi, en ambre (« cette semaine »), jamais en rouge avant l'heure.
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({
      level: "urgent",
      title: "2 relevés de température en retard",
      minutes: 4,
      href: "/haccp",
      action: "Relever",
    });
    expect(out[0]!.detail).toContain("prévu à 11:00");
    expect(out[1]).toMatchObject({ level: "jour", title: "Nettoyage", href: "/haccp/Plonge", minutes: 5 });
    expect(out[2]).toMatchObject({ level: "jour", title: "Relevé de température", href: "/haccp/Soir" });
    expect(out[2]!.detail).toContain("avant 19:00");
  });

  it("UX-A3 : 16 nettoyages dus avant 15 h, il est 9 h → l'accueil les montre (pas « Rien à faire »), en ambre", async () => {
    const { fromHaccpNow } = await import("@/lib/home/todo");
    const list = Array.from({ length: 16 }, (_, i) => ({
      key: `n${i}`,
      kind: "nettoyage" as const,
      state: "plus_tard" as const,
      title: `Poste ${i}`,
      detail: null,
      dueBy: "15:00",
      href: "/haccp/nettoyage",
      why: {} as NowTask["why"],
    }));
    const out = fromHaccpNow(list, "2026-12-19", { homeHref: "/haccp" });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ level: "jour", title: "16 nettoyages", minutes: 80 });
    // L'heure d'abord : la liste des noms peut être coupée au téléphone (tour 42).
    expect(out[0]!.detail).toBe("avant 15:00 · Poste 0, Poste 1, Poste 2…");
    expect(out.some((t) => t.level === "urgent")).toBe(false);
  });
});

describe("Accueil : « J'ai 15 min » (tour 42)", () => {
  it("proposé seulement si tout ne tient pas dans le plus petit choix, ou si un choix est déjà fait", () => {
    const two = [t({ key: "a" }), t({ key: "b" })];
    expect(offersTimeChoice(two, null)).toBe(false);
    expect(offersTimeChoice(two, 15)).toBe(true);
    expect(offersTimeChoice([...two, t({ key: "c", minutes: 30 })], null)).toBe(true);
    expect(offersTimeChoice([t({ key: "c", minutes: 30 })], null)).toBe(false);
  });
});

describe("Accueil : une tâche regroupée pour tous les restaurants (UX-28, lot 4)", () => {
  it("même module, niveau et titre : une ligne, établissements comptés, durées additionnées, échéance la plus proche", async () => {
    const { groupAcrossPlaces } = await import("@/lib/home/todo");
    const t = (key: string, place: string | undefined, date: string | null, title = "CP N-1 à solder") => ({
      key,
      module: "rh" as const,
      level: "semaine" as const,
      title,
      detail: "x",
      date,
      amount: null,
      minutes: 10,
      href: `/rh?k=${key}`,
      action: "Voir",
      place,
    });
    const out = groupAcrossPlaces([
      t("a", "Brasserie", "2027-05-31"),
      t("b", "Café", "2027-05-20"),
      t("c", "Brasserie", null),
      t("d", undefined, null),
      t("e", "Café", null, "Autre"),
    ]);
    expect(out.map((x) => x.key)).toEqual(["a-groupe", "d", "e"]);
    expect(out[0]).toMatchObject({ detail: "Brasserie (2), Café", minutes: 30, date: "2027-05-20", href: "/rh?k=a" });
  });
});

describe("Accueil : nombres justes quand des tâches se regroupent (audit 360°, tour 9)", () => {
  const releve = (n: number, count: number): NowTask[] =>
    Array.from({ length: n }, (_, i) => ({
      key: `r${i}`,
      kind: "releve" as const,
      state: "en_retard" as const,
      title: `Tournée ${i}`,
      detail: null,
      dueBy: "11:00",
      href: "/haccp/releves",
      count,
      why: {} as NowTask["why"],
    }));
  const of = (place: string, n: number, count = 1) =>
    fromHaccpNow(releve(n, count), "2026-12-23", { establishment: place, homeHref: "/haccp" }).map((t) => ({
      ...t,
      place,
    }));

  it("deux restaurants, 5 et 3 relevés en retard : « 8 relevés », pas « 5 » ni deux lignes", () => {
    const out = groupAcrossPlaces([...of("Brasserie", 5), ...of("Café", 3)]);
    expect(out.map((t) => [t.title, t.detail])).toEqual([["8 relevés de température en retard", "Brasserie, Café"]]);
    expect(groupAcrossPlaces([...of("Brasserie", 1), ...of("Café", 1)])[0]!.title).toBe(
      "2 relevés de température en retard",
    );
  });

  it("une tournée de 12 appareils ne s'annonce pas en 2 minutes", () => {
    expect(of("Brasserie", 1, 12)[0]!.minutes).toBe(12);
    expect(of("Brasserie", 1, 1)[0]!.minutes).toBe(2);
  });

  it("livraisons : plus de trois du même genre tiennent sur une ligne ; date passée, une commande se reçoit", () => {
    const row = (id: string, state: "en_retard" | "aujourdhui" | "a_venir", toTransmit = false) => ({
      id,
      supplierName: `Fournisseur ${id}`,
      establishmentName: "Café",
      state,
      toTransmit,
      expectedDate: "2026-12-20",
      totalHt: "10",
    });
    const late = ["1", "2", "3", "4"].map((i) => row(i, "en_retard", true));
    expect(fromDeliveries([...late, row("5", "a_venir"), row("6", "a_venir", true)], () => null)).toMatchObject([
      { title: "Transmettre la commande à Fournisseur 6", level: "urgent", href: "/achats/commandes/6" },
      { title: "4 livraisons en retard", minutes: 20, href: "/achats/receptions" },
    ]);
    // C08-264 : ce qui arrive aujourd'hui n'est pas « Cette semaine ».
    expect(fromDeliveries([row("7", "aujourdhui"), row("8", "en_retard")], () => null)).toMatchObject([
      { title: "Recevoir Fournisseur 8", level: "semaine" },
      { title: "Recevoir Fournisseur 7", level: "jour" },
    ]);
    const tile = dayTiles({ deliveries: { today: ["Primeur A"], late: 2, unsent: 1 } }, undefined, null)[0]!;
    expect(tile).toMatchObject({ value: "Primeur A", detail: "1 commande à transmettre · 2 en retard", warn: true });
  });
});

describe("ordre selon le moment de la journée (UX-35)", () => {
  const t = (key: string, module: TodoTask["module"], level: TodoTask["level"] = "semaine"): TodoTask => ({
    key,
    module,
    level,
    title: key,
    detail: "",
    date: "2026-12-16",
    amount: null,
    minutes: 5,
    href: "/",
    action: "Voir",
  });
  const tasks = [
    t("rh", "rh"),
    t("finance", "finance"),
    t("haccp", "haccp"),
    t("achats", "achats"),
    t("dpae", "rh", "urgent"),
  ];

  it("donne un moment pour chaque heure, avec une règle lisible", () => {
    expect([4, 5, 10, 11, 14, 15, 17, 18, 22, 23].map((h) => dayMoment(h).code)).toEqual([
      "bureau",
      "matin",
      "matin",
      "midi",
      "midi",
      "apres-midi",
      "apres-midi",
      "soir",
      "soir",
      "bureau",
    ]);
    expect(dayMoment(12).label).toBe("Trié pour le service du midi : HACCP et équipe d'abord");
    // Une urgence passe avant l'ordre du moment : la phrase ne dit plus « équipe et finance d'abord » (C08-201).
    const liste = (...modules: TodoTask["module"][]) =>
      modules.map((module) => ({ module, level: "semaine" as const }));
    const tous = liste("achats", "haccp", "rh", "finance", "administratif", "marketing");
    expect(momentText(dayMoment(12), false, tous)).toBe(dayMoment(12).label);
    expect([8, 12, 16, 20, 23].map((h) => momentText(dayMoment(h), true, tous))).toEqual([
      "Urgences, puis réceptions et relevés",
      "Urgences, puis HACCP et équipe",
      "Urgences, puis équipe et finance",
      "Urgences, puis HACCP et équipe",
      "Urgences, puis équipe et finance",
    ]);
    // Seuls les modules de la liste sont nommés (C08-229).
    expect(momentText(dayMoment(16), false, liste("achats", "administratif"))).toBe(
      "Trié pour l'après-midi : administratif d'abord",
    );
    expect(momentText(dayMoment(16), true, liste("finance", "administratif"))).toBe("Urgences, puis finance");
    expect(momentText(dayMoment(8), false, liste("haccp", "administratif"))).toBe(
      "Trié pour le matin : relevés d'abord",
    );
    expect(momentText(dayMoment(12), true, [{ module: "rh", level: "urgent" }, ...liste("marketing", "achats")])).toBe(
      "Urgences, puis achats",
    );
  });

  it("le matin : réceptions et relevés d'abord ; pendant le service : HACCP et équipe ; l'après-midi : équipe et finance", () => {
    expect(rankTodos(tasks, dayMoment(8)).map((x) => x.key)).toEqual(["dpae", "achats", "haccp", "rh", "finance"]);
    expect(rankTodos(tasks, dayMoment(12)).map((x) => x.key)).toEqual(["dpae", "haccp", "rh", "achats", "finance"]);
    expect(rankTodos(tasks, dayMoment(16)).map((x) => x.key)).toEqual(["dpae", "rh", "finance", "achats", "haccp"]);
  });

  it("« Urgent » reste en tête et aucune tâche n'est masquée", () => {
    for (const h of [0, 8, 12, 16, 20]) {
      const r = rankTodos(tasks, dayMoment(h));
      expect(r[0]!.key).toBe("dpae");
      expect(r).toHaveLength(tasks.length);
    }
  });

  it("le tri du moment n'est annoncé que s'il départage deux modules du même niveau (C08-160)", () => {
    expect(sortedByMoment([t("a", "rh"), t("b", "finance")])).toBe(true);
    expect(sortedByMoment([t("a", "rh"), t("b", "rh")])).toBe(false);
    expect(sortedByMoment([t("a", "rh", "urgent"), t("b", "haccp", "urgent"), t("c", "rh")])).toBe(false);
  });

  it("dans « Urgent », l'hygiène passe avant le reste à toute heure (C08-153)", () => {
    const list = [t("planning", "rh", "urgent"), t("impayé", "finance", "urgent"), t("température", "haccp", "urgent")];
    for (const h of [2, 8, 12, 16, 20])
      expect(rankTodos(list, dayMoment(h)).map((x) => x.key)).toEqual(["température", "planning", "impayé"]);
  });

  it("lit l'heure de Paris (hiver UTC+1, été UTC+2)", () => {
    expect(parisHourOf(new Date("2026-12-16T10:30:00Z"))).toBe(11);
    expect(parisHourOf(new Date("2026-07-01T10:30:00Z"))).toBe(12);
  });
});

describe("tuile HACCP de l'accueil (audit 360°, chantier 08, tour 3)", () => {
  const frigo = (id: string, todayCount: number) => ({ id, name: id, kind: "refrigerateur", perDay: 2, todayCount });
  const left = (n: number) =>
    controlsIn(
      buildNowList({
        nowHHMM: "10:00",
        query: "",
        readingTimes: [],
        equipment: ["A", "B", "C"].map((id) => frigo(id, n)),
        cleaning: [],
        checklists: [],
        deliveries: { expected: 2, controlled: 0 },
      }),
    );
  it("compte chaque relevé et chaque livraison : le total ne change pas quand on avance", () => {
    expect(left(0)).toBe(8);
    // Une tournée faite : 3 relevés de plus, 3 contrôles de moins.
    expect(3 + left(1)).toBe(8);
  });
  it("avant 4 h, la tuile dit qu'il s'agit du service d'hier", () => {
    const label = (eve: boolean) => dayTiles({}, { done: 3, left: 5, late: 0, eve }, null)[0]!;
    expect(label(true)).toMatchObject({ label: "HACCP, service d'hier", value: "3/8 faits" });
    expect(label(false).label).toBe("HACCP");
  });
});

describe("accueil « À faire » : rappels, écarts et demandes (tour 11)", () => {
  const o = { establishmentId: "e1", place: null, manage: true };
  const g = (source: string, title: string, proposed = false) => ({ source, title, proposed });

  it("sépare le produit rappelé à coup sûr de celui à vérifier", () => {
    const r = fromOpenGaps(
      [
        g("rappel_produit", "Rappel produit (concerné) : Comté"),
        g("rappel_produit", "Rappel produit (probablement concerné) : Brie"),
        g("rappel_produit", "Rappel produit (à vérifier) : Beurre"),
      ],
      o,
    );
    expect(r.map((x) => [x.title, x.level, x.detail])).toEqual([
      ["2 produits rappelés : ne pas servir", "urgent", "Comté, Brie"],
      ["Rappel de produit à vérifier", "urgent", "Beurre"],
    ]);
  });

  it("un rappel étendu à un autre lot n'est compté qu'une fois, avec le rapprochement le plus sûr (C01-292)", () => {
    const r = fromOpenGaps(
      [
        g("rappel_produit", "Rappel produit (à vérifier) : Comté · Dupont"),
        g("rappel_produit", "Rappel produit (concerné) : Comté · Dupont"),
      ],
      o,
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ level: "urgent", detail: "Comté · Dupont" });
    expect(r[0]!.title).toMatch(/ne pas servir/);
  });

  it("un lot rappelé par le fournisseur et une suspicion d'intoxication ont leur ligne, avec la consigne (C08-171)", () => {
    const meal = "Suspicion d'intoxication (TIAC) : repas du 24/12/2026";
    const r = fromOpenGaps(
      [
        g("releves_manquants", "Relevés manquants"),
        g("rappel_fournisseur", "Rappel fournisseur : Crème (lot L-42)"),
        g("tiac", meal),
        g("tiac", meal),
      ],
      o,
    );
    expect(r.map((x) => [x.title, x.level, !!x.first, x.detail])).toEqual([
      ["Suspicion d'intoxication : ne rien jeter", "urgent", true, "repas du 24/12/2026"],
      ["Lot rappelé : ne pas servir", "urgent", true, "Crème (lot L-42)"],
      ["Écart d'hygiène à traiter", "semaine", false, "Relevés manquants"],
    ]);
    expect(new Set(r.map((x) => x.key)).size).toBe(3);
  });

  it("le rappel passe devant une autre urgence, même plus ancienne et d'un module du moment", () => {
    const [recall] = fromOpenGaps([g("rappel_produit", "Rappel produit (concerné) : Comté")], o);
    const late = t({ key: "dpae", level: "urgent", date: "2026-01-01" });
    expect(rankTodos([late, recall!], dayMoment(16)).map((x) => x.module)).toEqual(["haccp", "rh"]);
  });

  it("un froid hors plage est urgent, un relevé oublié non ; l'équipe ne revoit pas ce qui attend une validation", () => {
    expect(fromOpenGaps([g("releves_manquants", "Relevés manquants")], o)[0]!.level).toBe("semaine");
    const rows = [g("releve_hors_plage", "Frigo 1 à 9 °C", true), g("releves_manquants", "Relevés manquants")];
    expect(fromOpenGaps(rows, o)[0]).toMatchObject({
      title: "2 écarts d'hygiène à traiter",
      level: "urgent",
      detail: "Frigo 1 à 9 °C, Relevés manquants · dont 1 à valider",
    });
    expect(fromOpenGaps(rows, { ...o, manage: false })[0]).toMatchObject({
      title: "Écart d'hygiène à traiter",
      level: "semaine",
    });
    expect(fromOpenGaps([], o)).toEqual([]);
  });

  it("plusieurs demandes d'absence tiennent sur une ligne, à la date la plus proche", () => {
    const d = (firstName: string, startDate: string) => ({
      firstName,
      lastName: "Test",
      startDate,
      endDate: startDate,
    });
    expect(fromAbsenceRequests([])).toEqual([]);
    expect(fromAbsenceRequests([d("Ana", "2027-02-01")])[0]).toMatchObject({ detail: "le 01/02/2027" });
    expect(fromAbsenceRequests([d("Ana", "2027-02-01"), d("Bob", "2027-01-10")])[0]).toMatchObject({
      title: "2 demandes d'absence à décider",
      detail: "Ana Test, Bob Test",
      date: "2027-01-10",
    });
  });
});

describe("accueil « Aujourd'hui » : réservations", () => {
  it("aucune réservation se dit comme les livraisons, pas « 0 couvert » (C08-159)", () => {
    const tile = (bookings: ServiceBriefing["bookings"]) =>
      dayTiles({ bookings } as never, null, "/reservations").find((t) => t.key === "bookings");
    expect(tile({ count: 0, covers: 0 })).toMatchObject({ value: "Aucune ce jour", detail: "rien de réservé" });
    // Un groupe du Club compte dans les couverts, même sans aucune table réservée (C04-319).
    expect(tile({ count: 0, covers: 0, groups: { count: 1, people: 46 } })).toMatchObject({
      value: "46 couverts",
      detail: "1 groupe (46 pers.)",
    });
    expect(tile({ count: 2, covers: 6, groups: { count: 1, people: 46 } })).toMatchObject({
      value: "52 couverts",
      detail: "2 réservations · 1 groupe (46 pers.)",
    });
    expect(tile({ count: 2, covers: 7 })).toMatchObject({ value: "7 couverts", detail: "2 réservations" });
    expect(tile(null)).toMatchObject({ value: "Donnée manquante", detail: null });
  });
});

describe("accueil « À faire » : obligations", () => {
  const o = { establishmentId: "e1", place: null };
  const renewal = (name: string, validUntil: string, state: "rappel_depasse" | "a_renouveler") => ({
    employeeId: name,
    name,
    validUntil,
    state,
  });
  it("personne de formé à l'hygiène : dit dès qu'il y a une équipe, jamais pour un restaurant sans salarié (C08-162)", () => {
    expect(fromHygieneTraining({ staff: 0, trained: 0, renewals: [] }, o)).toEqual([]);
    expect(fromHygieneTraining({ staff: 4, trained: 1, renewals: [] }, o)).toEqual([]);
    expect(fromHygieneTraining({ staff: 4, trained: 0, renewals: [] }, o)[0]).toMatchObject({
      title: "Personne n'est formé à l'hygiène",
      level: "semaine",
      href: "/haccp/personnel?e=e1",
    });
  });
  it("recyclage : à la date choisie, pas avant", () => {
    const s = (renewals: ReturnType<typeof renewal>[]) => ({ staff: 4, trained: 2, renewals });
    expect(fromHygieneTraining(s([renewal("Ana", "2027-02-01", "a_renouveler")]), o)).toEqual([]);
    expect(
      fromHygieneTraining(
        s([renewal("Bob", "2026-12-02", "rappel_depasse"), renewal("Ana", "2026-12-01", "rappel_depasse")]),
        o,
      )[0],
    ).toMatchObject({ title: "Formation à l'hygiène à renouveler", detail: "Bob, Ana", date: "2026-12-01" });
  });
  it("un accident à déclarer sous 48 h passe après un produit rappelé et avant les nettoyages en retard (C08-161)", () => {
    const list = [
      t({ key: "nettoyages", module: "haccp", level: "urgent" }),
      t({ key: "accident", module: "administratif", level: "urgent", first: true }),
      t({ key: "rappel", module: "haccp", level: "urgent", first: true }),
    ];
    for (const h of [8, 12, 16, 2])
      expect(rankTodos(list, dayMoment(h)).map((x) => x.key)).toEqual(["rappel", "accident", "nettoyages"]);
  });
});

describe("accueil « À faire » : un détail ne se répète pas (C08-164, C08-165)", () => {
  const round = (dueBy: string, detail: string) =>
    ({
      key: `releve:${dueBy}`,
      kind: "releve",
      title: `Températures ${dueBy.replace(":", " h ")}`,
      detail,
      dueBy,
      state: "en_retard",
      href: "/haccp/releves",
      count: 2,
    }) as Parameters<typeof fromHaccpNow>[0][number];
  const o = { establishment: "Brasserie Fictive", homeHref: "/haccp" };
  it("une tournée de températures donne l'heure une fois et nomme les appareils", () => {
    expect(fromHaccpNow([round("11:00", "Frigo 1, Congélateur")], "2026-12-25", o)[0]!.detail).toBe(
      "prévu à 11:00 · Brasserie Fictive · Frigo 1, Congélateur",
    );
    // Deux tournées des mêmes appareils : chacun est cité une fois.
    expect(
      fromHaccpNow([round("11:00", "Frigo 1, Congélateur"), round("15:00", "Frigo 1")], "2026-12-25", o)[0]!.detail,
    ).toBe("prévu à 11:00 · Brasserie Fictive · Frigo 1, Congélateur");
  });
  it("le même écart plusieurs jours tient en une phrase", () => {
    const g = (title: string) => ({ source: "nettoyage_manquant", title, proposed: false });
    const detail = (titles: string[]) =>
      fromOpenGaps(titles.map(g), { establishmentId: "e1", place: null, manage: true })[0]!.detail;
    const clean = "Nettoyage non enregistré le ";
    expect(
      detail([clean + "22/12/2026", clean + "23/12/2026", "Relevés de température incomplets le 23/12/2026"]),
    ).toBe("Nettoyage non enregistré (2 jours), Relevés de température incomplets le 23/12/2026");
    expect(detail([clean + "22/12/2026"])).toBe("Nettoyage non enregistré le 22/12/2026");
    // Le même texte deux fois le même jour : rien à compter.
    expect(detail(["Frigo 1 à 9 °C", "Frigo 1 à 9 °C"])).toBe("Frigo 1 à 9 °C");
  });
});

describe("Accueil : la tuile ouvre le restaurant concerné (C11-096)", () => {
  it("le plus chargé, le premier à égalité, rien si tous sont à zéro", () => {
    const rows = [
      { id: "a", n: 0 },
      { id: "b", n: 2 },
      { id: "c", n: 2 },
    ];
    expect(busiest(rows, (x) => x.n)).toBe("b");
    expect(busiest(rows, () => 0)).toBeUndefined();
    expect(busiest([], () => 1)).toBeUndefined();
  });
  it("Équipe, HACCP et « En bref »", () => {
    const team = { midi: 1, soir: 0, open: 3, away: 1 };
    const haccp = { done: 0, left: 4, late: 2, eve: false };
    const href = (b: Parameters<typeof dayTiles>[0], h: Parameters<typeof dayTiles>[1]) =>
      dayTiles(b, h, null).map((t) => t.href);
    expect(href({ team: { ...team, openAt: "r2", awayAt: "r1" } }, { ...haccp, at: { id: "r3", name: null } })).toEqual(
      ["/planning?e=r2", "/haccp?e=r3"],
    );
    expect(href({ team }, haccp)).toEqual(["/planning", "/haccp"]);
    const lines = homeBrief({
      urgent: { count: 0, first: null },
      openShifts: 3,
      away: 1,
      openAt: "r2",
      awayAt: "r1",
      lateDeliveries: 0,
      monthName: "décembre",
      tiles: [],
    });
    expect(lines.map((l) => [l.key, l.href])).toEqual([
      ["absents", "/planning?e=r1"],
      ["equipe", "/planning?e=r2"],
    ]);
  });
});
