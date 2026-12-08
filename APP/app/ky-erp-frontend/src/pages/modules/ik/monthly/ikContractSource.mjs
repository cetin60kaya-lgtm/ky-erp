// Source-contract tests follow the real seven view modules after R03 extraction.
import { readFileSync } from "node:fs";
import { dirname, basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const views = ["IkMonthlyOverviewView","IkMonthlyPersonnelView","IkMonthlyCompensationView","IkMonthlyMovementsView","IkMonthlyLeaveView","IkMonthlyPayrollView","IkMonthlyDocumentsView"];
export function readIkContractFile(path, encoding) {
  const content = readFileSync(path, encoding);
  const name = path instanceof URL ? fileURLToPath(path) : path;
  if (typeof name !== "string" || basename(name) !== "IkAdvancedMonthly.jsx" || typeof content !== "string") return content;
  const viewSource = views.map(view => readFileSync(resolve(dirname(name),"views",view+".jsx"), "utf8")).join("\n");
  if (!content.includes("/* IK_MONTHLY_VIEW_CONTRACT */")) throw new Error("Missing canonical IK view marker");
  const uiSource = readFileSync(resolve(dirname(name),"IkMonthlyUi.jsx"),"utf8");
  if (!content.includes("/* IK_MONTHLY_UI_CONTRACT */")) throw new Error("Missing canonical IK UI marker");
  return content.replace("/* IK_MONTHLY_VIEW_CONTRACT */", viewSource).replace("/* IK_MONTHLY_UI_CONTRACT */", uiSource);
}
