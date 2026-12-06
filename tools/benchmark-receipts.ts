// Synthetic only. Run from the repository root with:
// pnpm exec tsx tools/benchmark-receipts.ts [iterations] [lines] [en|km] [output.pdf]
import { performance } from "node:perf_hooks";
import { writeFile } from "node:fs/promises";
import { receiptOrder } from "../tests/app/receipt-fixture";
import { receiptPdf } from "../src/server/receipt-pdf";

const iterations = Number(process.argv[2] || 10),
  lines = Number(process.argv[3] || 10);
const locale = process.argv[4] === "km" ? "km" : "en";
if (
  !Number.isInteger(iterations) ||
  iterations < 1 ||
  iterations > 100 ||
  !Number.isInteger(lines) ||
  lines < 1 ||
  lines > 100
)
  throw Error("Use 1-100 iterations and lines");
const order = receiptOrder(lines, locale);
const durations: number[] = [];
const cpu = process.cpuUsage(),
  startRss = process.memoryUsage().rss;
let bytes = 0;
for (let i = 0; i < iterations; i++) {
  const start = performance.now();
  const pdf = await receiptPdf(
    order,
    "http://localhost:3210/en/orders/sample#synthetic-token",
  );
  durations.push(performance.now() - start);
  bytes = pdf.length;
  if (i === 0 && process.argv[5]) await writeFile(process.argv[5], pdf);
}
const used = process.cpuUsage(cpu);
const warm = durations.slice(1).sort((a, b) => a - b);
console.log(
  JSON.stringify(
    {
      node: process.version,
      iterations,
      lines,
      locale,
      bytes,
      coldMs: durations[0],
      warmMeanMs:
        durations.slice(1).reduce((a, b) => a + b, 0) /
        Math.max(1, iterations - 1),
      warmMedianMs: warm.length
        ? (warm[Math.floor((warm.length - 1) / 2)] +
            warm[Math.floor(warm.length / 2)]) /
          2
        : null,
      warmP95Ms: warm[Math.ceil(warm.length * 0.95) - 1] ?? null,
      cpuMsPerPdf: (used.user + used.system) / 1000 / iterations,
      startRssMiB: startRss / 1048576,
      peakRssMiB: process.resourceUsage().maxRSS / 1024,
      finalRssMiB: process.memoryUsage().rss / 1048576,
    },
    null,
    2,
  ),
);
