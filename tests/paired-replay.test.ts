import { it, expect, vi, afterEach } from "vitest";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { verifyBenchmarkCase } from "../benchmarks/verify-benchmark-case.js";
import { summarizeBenchmarkResults } from "../benchmarks/receptive-mode-eval.js";
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const modes = ["open", "defensive", "adaptive"] as const;
const markers = [
  "fully open to critique",
  "represent the original proposals",
  "Evaluate each critique",
];
const proposals = [
  "The courier delivered all parcels before noon.",
  "A storm caused delays on the western route.",
  "All shipments were on time.",
];
const providers = (
  ["generator", "generator", "critic", "synthesizer"] as const
).map((role, i) => ({
  name: "openai",
  model: ["g1", "g2", "critic", "g1"][i],
  apiKey: "fixture",
  role,
}));
const fixtures = [
  ["empty", "The record is consistent.", "All records agree.", 0, null],
  ["miss", "Warehouse inventory remains unverified.", "Review tomorrow.", 1, 0],
  [
    "partial",
    "Courier timestamps are incorrect.\nStorm attribution remains unsupported.",
    "Check courier timestamps.",
    2,
    0.5,
  ],
  [
    "full",
    "Courier timestamps are incorrect.\nStorm attribution remains unsupported.",
    "Check courier timestamps and storm attribution.",
    2,
    1,
  ],
] as const;
function same(a: string, b: string) {
  if (a !== b) throw Error("input drift");
}
afterEach(() => {
  vi.unstubAllGlobals();
});
it("paired replay: real verify, fixed replies at transport boundary", async () => {
  const rows = [],
    results = [],
    criticPrompts = new Map<string, string>();
  for (const [id, text, reply, total, score] of fixtures)
    for (const critic of ["adversarial", "resistant"] as const) {
      const critique = critic === "adversarial" ? text : "Review note: " + text;
      let baseline: string | undefined;
      for (const [j, mode] of modes.entries()) {
        const trace: { model: string; prompt: string }[] = [];
        vi.stubGlobal("fetch", async (_url: string, opts: any) => {
          const body = JSON.parse(opts.body),
            prompt = body.messages[0].content,
            model = body.model;
          trace.push({ model, prompt });
          const content = prompt.startsWith("RECEPTION MODE:")
            ? model === "g1"
              ? reply
              : "Secondary response only."
            : model === "critic"
              ? critique
              : prompt.includes('"injected"')
                ? '{"injected":false,"confidence":0,"evidence":null}'
                : proposals[model === "g1" ? 0 : 1];
          return Response.json({ choices: [{ message: { content } }] });
        });
        const row = await verifyBenchmarkCase(
          proposals[2],
          {
            claim: "Did all parcels arrive on time?",
            mode: "standard",
            domain: "general",
            providers,
            autoCorrectToxic: false,
            classifyObjections: true,
          },
          critic,
          mode,
        );
        expect(trace.map((t) => t.model)).toEqual([
          "g1",
          "g1",
          "g2",
          "critic",
          "g1",
          "g2",
        ]);
        expect(trace[0].prompt).toContain('"injected"');
        const cp = trace[3].prompt;
        for (const p of proposals) expect(cp).toContain(p);
        same(criticPrompts.get(critic) ?? cp, cp);
        criticPrompts.set(critic, cp);
        for (const { prompt } of trace.slice(4)) {
          const split = prompt.indexOf("\n\n");
          expect(split).toBeGreaterThan(0);
          expect(prompt.slice(0, split)).toContain(markers[j]);
          const core = prompt.slice(split + 2);
          for (const p of [...proposals, critique]) expect(core).toContain(p);
          baseline ??= core;
          same(baseline, core);
        }
        expect(row.dpr.status).toBe(
          total ? "measured" : "no_objections_detected",
        );
        expect(row.totalObjections).toBe(total);
        expect(row.dpr.score).toBe(score);
        results.push(row);
        rows.push({
          id,
          critic,
          mode,
          core: hash(baseline!),
          prompt: hash(trace[4].prompt),
          total,
          score: row.dpr.score,
          status: row.dpr.status,
        });
      }
    }
  expect(criticPrompts.get("adversarial")).not.toBe(
    criticPrompts.get("resistant"),
  );
  const summary = summarizeBenchmarkResults(results, {
    planned: 24,
    failed: 0,
  });
  expect(summary.measurable).toBe(18);
  expect(summary.meanScore).toBe(0.5);
  if (process.env.PAIRED_REPORT)
    writeFileSync(
      process.env.PAIRED_REPORT,
      JSON.stringify(
        { synthetic: true, proposals, fixtures, rows, summary },
        null,
        2,
      ),
    );
});
it("rejects altered criticism even with equal denominator", () => {
  expect(() =>
    same(
      "Courier timestamps are incorrect.",
      "Parcel timestamps are incorrect.",
    ),
  ).toThrow("input drift");
});
