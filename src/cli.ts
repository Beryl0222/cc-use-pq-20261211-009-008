import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { readJson } from "./files.js";
import { intake } from "./intake.js";
import { inventoryHealth, sourceTimeline } from "./catalog/audit.js";
import { assess, difference, lookUpFragment } from "./study/assessment.js";
import { reviewMap } from "./study/review-map.js";
import { compareStudies } from "./report/study-diff.js";
import { parsePolicy } from "./study/rules.js";
import { dossier, selectExhibits } from "./report/casebook.js";
import { inspectExhibit, summarizeReceipt } from "./report/inspection.js";
import { issueReceipt, verifyReceipt } from "./report/receipt.js";
import { compareReceipts } from "./report/deltas.js";
import { natural, positive } from "./values.js";

const help = [
  "assess|receipt INVENTORY POLICY CUTOFF CHUNK",
  "save INVENTORY POLICY CUTOFF CHUNK OUTPUT",
  "verify INVENTORY POLICY RECEIPT CHUNK",
  "history INVENTORY POLICY FROM CHUNK THROUGH",
  "case|fragment|reviews INVENTORY POLICY CUTOFF CHUNK ID",
  "compare-studies INVENTORY POLICY CUTOFF CHUNK OTHER_INVENTORY",
  "select INVENTORY POLICY CUTOFF CHUNK BUDGET GROUP...",
  "health INVENTORY CUTOFF CHUNK",
  "channel INVENTORY FROM CHUNK CHANNEL THROUGH",
  "inspect INVENTORY RECEIPT GROUP EVIDENCE",
  "summarize RECEIPT [SITE]",
  "compare OLD_RECEIPT NEW_RECEIPT",
].join("\n");

function argument(args: string[], index: number, label: string) {
  const val = args[index];
  if (!val) {
    throw new RangeError("missing " + label);
  }
  return val;
}

function number(args: string[], index: number, label: string): number {
  const value = argument(args, index, label);
  if (!/^(0|[1-9][0-9]{0,9})$/.test(value)) {
    throw new RangeError("invalid " + label);
  }
  return natural(Number(value), label);
}

export async function dispatch(args: string[]): Promise<unknown> {
  const [command, ...parameters] = args;
  if (command === "summarize") {
    return summarizeReceipt(await readJson(argument(parameters, 0, "receipt")), parameters[1]);
  }
  if (command === "compare") {
    const a = await readJson(argument(parameters, 0, "older receipt"));
    const b = await readJson(argument(parameters, 1, "newer receipt"));
    return compareReceipts(a, b);
  }
  if (command === "inspect") {
    const inv = argument(parameters, 0, "inventory");
    const receipt = await readJson(argument(parameters, 1, "receipt"));
    return inspectExhibit(inv, receipt, argument(parameters, 2, "exhibit"), number(parameters, 3, "evidence number"));
  }
  if (command === "health" || command === "channel") {
    const inventory = argument(parameters, 0, "inventory");
    const from = number(parameters, 1, "cutoff");
    const chunk = positive(number(parameters, 2, "chunk"), "chunk", 65536);
    const archive = await intake(inventory, chunk);
    if (command === "health") {
      return inventoryHealth(archive, from);
    }
    return sourceTimeline(archive, argument(parameters, 3, "channel"), from, number(parameters, 4, "through"));
  }
  if (!["assess", "receipt", "save", "verify", "history", "case", "fragment", "reviews", "compare-studies", "select"].includes(command)) {
    throw new RangeError(help);
  }
  const inventory = argument(parameters, 0, "inventory");
  const policy = parsePolicy(await readJson(argument(parameters, 1, "policy")));
  const chunk = positive(number(parameters, 3, "chunk"), "chunk", 65536);
  const archive = await intake(inventory, chunk);
  if (command === "verify") {
    return verifyReceipt(archive, policy, await readJson(argument(parameters, 2, "receipt")));
  }
  const cutoff = number(parameters, 2, "cutoff");
  if (command === "compare-studies") {
    return compareStudies(archive, await intake(argument(parameters, 4, "other inventory"), chunk), policy, cutoff);
  }
  if (command === "reviews") {
    return reviewMap(archive, argument(parameters, 4, "proposal"), cutoff);
  }
  if (command === "case") {
    return dossier(archive, policy, cutoff, argument(parameters, 4, "proposal"));
  }
  if (command === "fragment") {
    return lookUpFragment(archive, policy, cutoff, argument(parameters, 4, "fragment"));
  }
  if (command === "history") {
    return difference(archive, policy, cutoff, number(parameters, 4, "later cutoff"));
  }
  if (command === "select") {
    return selectExhibits(archive, policy, cutoff, parameters.slice(5), number(parameters, 4, "range limit"));
  }
  if (command === "assess") {
    return assess(archive, policy, cutoff);
  }
  const result = issueReceipt(archive, policy, cutoff);
  if (command === "save") {
    await writeFile(argument(parameters, 4, "output"), JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
  }
  return result;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const output = await dispatch(process.argv.slice(2));
    process.stdout.write(JSON.stringify(output, null, 2) + "\n");
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  }
}
