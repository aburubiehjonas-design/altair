import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { pathHidden, viewFor, PACK_CODES, packOf } from "@/lib/modules/packs";
const root = "src/app";
const pages: string[] = [];
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f === "page.tsx") pages.push(p); } };
walk(root);
const view = viewFor([...PACK_CODES]);
const rows = pages.map((p) => {
  const rel = p.slice(root.length + 1, -"/page.tsx".length) || "";
  const route = "/" + rel.split("/").filter((s) => !s.startsWith("(")).join("/");
  const group = rel.startsWith("(app)") ? "app" : rel.startsWith("(site)") ? "site" : rel.split("/")[0]?.startsWith("(") ? rel.split("/")[0] : "standalone";
  const src = readFileSync(p, "utf8");
  // include sibling components in same dir (non-page tsx)
  let all = src; for (const f of readdirSync(dirname(p))) if (f.endsWith(".tsx") && f !== "page.tsx" && !statSync(join(dirname(p), f)).isDirectory()) all += readFileSync(join(dirname(p), f), "utf8");
  const c = (re: RegExp) => (all.match(re) || []).length;
  return {
    route, group, hidden: group === "app" ? pathHidden(route.replace(/\[[^\]]+\]/g, "x"), view) : false,
    lines: all.split("\n").length,
    tiny: c(/text-\[(9|10|11)px\]/g), xs: c(/\btext-xs\b/g),
    hex: c(/#[0-9a-fA-F]{6}\b/g), emoji: c(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu),
    confirm: c(/confirm\(/g), forms: c(/<form\b/g), inputs: c(/<(Input|input|Select|select|textarea)\b/g),
    tables: c(/<table\b/g), h8: c(/\bh-(6|7|8)\b/g), details: c(/<details\b/g),
  };
});
rows.sort((a, b) => a.route.localeCompare(b.route));
console.log(JSON.stringify(rows));
