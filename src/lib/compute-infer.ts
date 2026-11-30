// compute-infer — "Auto" GPU for a workflow, read from its steps (2026-11-30,
// operator: "compute tab — give an 'auto' option to infer gpu resources").
//
//  - Model steps (LLMChatOp, LLMVisionOp, EmbeddingOp, ImageGenerationOp) are
//    served by Lumid's model service: they need no GPU of the workflow's own.
//  - Python (a LambdaOp's code, or a Python workflow) that imports a GPU stack
//    (torch, cuda, vllm, transformers, …) gets a GPU: 24 GB, 48 GB for vLLM or
//    when the code names a 13B+ model.
//  - A FlowMesh task that asks for a GPU keeps what it asks for.
// The answer is said in words, so "Auto" is never a black box.

import { parse as parseYaml } from "yaml";

export interface ComputeGuess { gpu: string; why: string }

const MODEL_OPS = new Set(["LLMChatOp", "LLMVisionOp", "EmbeddingOp", "ImageGenerationOp"]);
const GPU_LIBS = /\b(import\s+torch|from\s+torch|torch\.cuda|cupy|import\s+vllm|from\s+vllm|from\s+transformers|import\s+transformers|jax\.devices|tensorflow|\.cuda\(\)|device\s*=\s*["']cuda)/;
const BIG = /\b(1[3-9]|[2-9]\d|\d{3})\s?[bB]\b|vllm/;

function codeNeeds(code: string): ComputeGuess | null {
	if (!GPU_LIBS.test(code)) return null;
	return BIG.test(code)
		? { gpu: "48Gi", why: "its Python loads a large model on a GPU (vLLM or 13B+)" }
		: { gpu: "24Gi", why: "its Python uses a GPU library (torch / CUDA / transformers)" };
}

/** What a workflow's runs need, from its steps file (graph) or its Python code. */
export function inferCompute(stepsText: string, kind: "steps" | "code" | string): ComputeGuess {
	if (kind === "code") return codeNeeds(stepsText) ?? { gpu: "", why: "its Python uses no GPU library" };
	let doc: Record<string, unknown> | null = null;
	try { doc = parseYaml(stepsText || "") as Record<string, unknown> | null; } catch { /* unreadable: say so below */ }
	if (!doc || typeof doc !== "object") return { gpu: "", why: "no steps yet" };
	// FlowMesh: what its tasks ask for
	const tasks = Array.isArray((doc as { tasks?: unknown[] }).tasks) ? (doc as { tasks: Array<Record<string, unknown>> }).tasks : [];
	for (const t of tasks) {
		const hw = ((t.resources as Record<string, unknown> | undefined)?.hardware ?? {}) as Record<string, unknown>;
		const g = hw.gpu as Record<string, unknown> | number | string | undefined;
		const mem = typeof g === "object" && g ? String(g.memory ?? "") : "";
		if (g) return { gpu: mem || "24Gi", why: `its FlowMesh step ${String(t.id ?? t.name ?? "")} asks for a GPU`.trim() };
	}
	const ops = Array.isArray((doc as { ops?: unknown[] }).ops) ? (doc as { ops: Array<Record<string, unknown>> }).ops : [];
	if (!ops.length && !tasks.length) return { gpu: "", why: "no steps yet" };
	let best: ComputeGuess | null = null;
	let models = 0, python = 0;
	for (const o of ops) {
		const op = String(o.op ?? "");
		if (MODEL_OPS.has(op)) models++;
		if (op === "LambdaOp") {
			python++;
			const need = codeNeeds(String(o.code ?? ""));
			if (need && (!best || parseInt(need.gpu) > parseInt(best.gpu))) best = need;
		}
	}
	if (best) return best;
	const parts = [
		models && `${models} model step${models === 1 ? "" : "s"} served by Lumid's model service`,
		python && `${python} Python step${python === 1 ? "" : "s"} on CPU`,
	].filter(Boolean);
	return { gpu: "", why: parts.length ? `no GPU of its own: ${parts.join(", ")}` : "no step needs a GPU" };
}
