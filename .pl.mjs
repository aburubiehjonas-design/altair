import { chromium } from "playwright";
const b = await chromium.launch(); const ctx = await b.newContext({ viewport:{width:1440,height:900}, locale:"fr-FR", colorScheme:"light" });
const p = await ctx.newPage(); await p.goto("http://localhost:3000/login"); await p.fill("#email","demo.direction@altair.local"); await p.fill("#password","Demo-Altair-2026!"); await p.click("button[type=submit]"); await p.waitForURL("http://localhost:3000/",{timeout:90000});
await p.goto("http://localhost:3000/planning?semaine=2026-11-23"); await p.waitForLoadState("networkidle");
await p.locator("[data-template-palette]").evaluate((el) => el.scrollIntoView({ block: "start" }));
console.log(await p.evaluate(()=>{const pal=document.querySelector("[data-template-palette]").getBoundingClientRect(); const rows=[...document.querySelectorAll("tr")].filter(r=>r.querySelector("td[data-drop]")).map(r=>Math.round(r.getBoundingClientRect().height)); const t=document.querySelector("td[data-drop]").getBoundingClientRect(); return JSON.stringify({palTop:pal.top,palH:pal.height,firstRowTop:t.top,rows, docH:document.documentElement.scrollHeight})}));
await p.screenshot({path:"/tmp/claude-0/shots/pl.png"});
await b.close();
