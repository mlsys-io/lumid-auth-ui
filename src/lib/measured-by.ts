/**
 * What measured a number: the simulator or a real GPU (2026-12-14, operator on My Serving Lab's goal landscape: which
 * two settings the GPU grid should cover — "based on what two parameters/runs are selected; separate plotting").
 * A simulated TTFT and a TTFT measured on a GPU are not the same number, so the landscape never averages them into one
 * surface.
 *
 * Read per result ROW (a run writes one per step), most reliable first:
 *   1. what the row says about itself — `measured_on` words ("Simulated RTX 5080 …" / "RTX 5080 at office"), a
 *      `gpu_measured` number (MLSys's GPU step: 1 measured, 0 didn't), a `gpu` / `gpu_type` dim;
 *   2. the workflow's spec — the step's service (`mlsys-research.simulate`, a `simulate` alias → simulated; a
 *      sandbox / GPU measurement service → GPU).
 * Neither → null: not said, and never guessed.
 */
import type { MeExperimentRow } from "@/api/me";

export type MeasuredBy = "gpu" | "sim";

const GPU_WORDS = /\b(gpu|rtx|h100|h200|a100|l40s?|l4|a10|v100|t4|mi300|gb10|geforce|nvidia)\b/i;
const SIM_WORDS = /simulat/i;

/** A service ref's kind by its name: "a3f4/mlsys-research.simulate", "simulate" → sim; "…sandbox_measure", "mlsys-research.gpu_run" (the GPU service, MLSys Research 0.11) → gpu. */
export function serviceMeasuredBy(ref: string | undefined | null): MeasuredBy | null {
	const name = (ref ?? "").trim().toLowerCase().replace(/^.*[./]/, "");
	if (!name) return null;
	if (SIM_WORDS.test(name)) return "sim";
	if (/^(sandbox|sandbox_measure|sandbox_measurement|gpu|gpu_run|gpu_measure|gpu_measurement)$/.test(name)) return "gpu";
	return null;
}

/** The steps the spec says what measures: the feedback steps' services, then the chain's service steps, by step id. */
export function stageSources(wf: { feedback?: Array<{ step: string; module?: string }>; stages?: Array<{ use: string; module?: string }> } | null | undefined): Record<string, MeasuredBy> {
	const out: Record<string, MeasuredBy> = {};
	for (const f of wf?.feedback ?? []) { const by = serviceMeasuredBy(f.module); if (by && f.step) out[f.step] = by; }
	for (const st of wf?.stages ?? []) { const by = serviceMeasuredBy(st.module); if (by && st.use && !out[st.use]) out[st.use] = by; }
	return out;
}

/** What measured one result row; null when neither the row nor the spec says. */
export function rowMeasuredBy(row: Pick<MeExperimentRow, "metrics" | "dims">, stages: Record<string, MeasuredBy> = {}): MeasuredBy | null {
	const d = row.dims ?? {};
	const on = String(d.measured_on ?? "");
	if (SIM_WORDS.test(on)) return "sim";
	const spec = d.stage ? stages[d.stage] : undefined;
	if (spec === "sim") return "sim";
	const gm = row.metrics?.gpu_measured;
	if (gm === 1) return "gpu";
	if (gm === 0) return null; // the GPU step ran but measured nothing: its numbers aren't a GPU's
	if (GPU_WORDS.test(on) || d.gpu || d.gpu_type) return "gpu";
	return spec ?? null;
}

/** In words, for a legend or a tooltip. */
export function measuredByWords(by: MeasuredBy | null | undefined): string {
	return by === "gpu" ? "measured on a GPU" : by === "sim" ? "simulated" : "not said how it was measured";
}

/** Short, for an axis title: "GPU", "simulated". */
export function measuredByShort(by: MeasuredBy | null | undefined): string {
	return by === "gpu" ? "GPU" : by === "sim" ? "simulated" : "other";
}

/** The card a result was measured on, short ("NVIDIA GeForce RTX 5080 at office" → "RTX 5080"), only for a row that
 *  was measured on a GPU (`rowMeasuredBy` says so); null for a simulated row or one that names no card. Never guessed
 *  from a step's name. */
export function gpuOfRow(row: Pick<MeExperimentRow, "metrics" | "dims">): string | null {
	if (rowMeasuredBy(row) !== "gpu") return null;
	const d = row.dims ?? {};
	const name = [d.measured_on, d.gpu, d.gpu_type].find((x) => typeof x === "string" && x.trim());
	if (typeof name !== "string") return null;
	const short = name.replace(/\s+at\s+\S+$/i, "").replace(/^NVIDIA\s+/i, "").replace(/^GeForce\s+/i, "").trim();
	return short || null;
}
