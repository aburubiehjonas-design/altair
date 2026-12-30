import {it} from "vitest";import {writeFileSync,readFileSync} from "node:fs";import * as r from "@/lib/help/regle-connue";
it("x",()=>{const f=(r as any).knownRule;const q=(p:string)=>readFileSync(p,"utf8").split("\n").filter(Boolean);
writeFileSync("/tmp/a17/kr.txt",[...q("/tmp/a17/etg.txt").map(x=>["G",x]),...q("/tmp/a17/ets.txt").map(x=>["S",x])].map(([w,x])=>w+" "+x+" => "+JSON.stringify(f(x))).join("\n"))});
