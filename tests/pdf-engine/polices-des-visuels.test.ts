import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { canvasModule } from "@/lib/social/render";

const LIBERATION = "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf";

/**
 * @napi-rs/canvas 1.1 et suivants : sans graisse ni style déclarés, le dernier fichier enregistré sert à toute la famille, et
 * chaque visuel partait en italique (C12-417). Les polices ne sont pas sur tous les postes ; elles sont dans l'image Docker.
 */
it.runIf(existsSync(LIBERATION))("un visuel garde son texte droit, son gras et son italique", async () => {
  const ctx = (await canvasModule())!.createCanvas(10, 10).getContext("2d");
  const width = (font: string) => {
    ctx.font = font;
    return ctx.measureText("Saint-Jacques rôties").width;
  };
  for (const [alias, real] of [
    ["Georgia", "Liberation Serif"],
    ["Didot", "Liberation Serif"],
    ["Helvetica Neue", "Liberation Sans"],
  ])
    for (const style of ["", "bold ", "italic "])
      expect([alias, style, width(`${style}40px "${alias}"`)]).toEqual([alias, style, width(`${style}40px "${real}"`)]);
  expect(width("bold 40px Georgia")).not.toBe(width("40px Georgia"));
  expect(width("italic 40px Georgia")).not.toBe(width("40px Georgia"));
});
