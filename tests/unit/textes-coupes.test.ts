import { readFileSync, globSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AFaire } from "@/app/(app)/packs-a-faire";
import { dayMoment, type TodoTask } from "@/lib/home/todo";

describe("textes coupés à deux ou trois lignes (audit 360°, chantier 08, tour 42)", () => {
  it("jamais `block` avec `line-clamp` : il annule la coupe, une tâche faisait cinq lignes au téléphone", () => {
    const bad = globSync("src/**/*.tsx").flatMap((f) =>
      (readFileSync(f, "utf8").match(/["`][^"`\n]*["`]/g) ?? [])
        .filter((c) => /(?:^|["`\s])line-clamp-\d/.test(c) && /["`\s]block(?=["`\s])/.test(c))
        .map((c) => `${f} : ${c}`),
    );
    expect(bad).toEqual([]);
  });

  it("le titre d'une tâche urgente se lit en entier (C08-242)", () => {
    const title = "Suspicion d'intoxication : ne rien jeter";
    const task = (level: TodoTask["level"]): TodoTask => ({
      key: level,
      module: "haccp",
      level,
      title,
      detail: "",
      date: null,
      amount: null,
      minutes: 5,
      href: "/haccp",
      action: "Voir",
    });
    const titleClass = (level: TodoTask["level"]) => {
      const html = renderToStaticMarkup(
        createElement(AFaire, {
          todo: { tasks: [task(level)], failed: [], moment: dayMoment(9), sites: { read: 1, total: 1 } },
          time: null,
          home: "/",
          lieu: null,
          empty: { ok: true, title: "", text: "" },
          urgent: true,
        } as unknown as Parameters<typeof AFaire>[0]),
      );
      return html.match(/<span class="([^"]*font-semibold leading-snug text-fg[^"]*)">Suspicion/)![1]!;
    };
    expect(titleClass("urgent")).not.toContain("line-clamp");
    expect(titleClass("semaine")).toContain("line-clamp-3");
  });
});
