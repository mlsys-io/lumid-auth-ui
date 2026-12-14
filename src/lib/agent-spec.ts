// agent-spec — an app's AGENT (Round 12, 2026-12-14, operator: "a fresh user builds an MBB analyst agent and keeps
// improving it"; contract C1). An agent is a prompt, a few cards and a model, kept in the app's spec:
//
//   agents:
//     analyst:
//       title: My analyst
//       model: claude-sonnet-4-6
//       prompt: agents/analyst/prompt.md
//       cards: [agents/analyst/cards/structure.md, agents/analyst/cards/numbers.md]
//       version: 1                      # Keep bumps it
//
// A step reads it as `{{ agents.analyst }}`. A VERSION of the agent is an experiment version whose
// `inputs.agent` overrides parts of it ({prompt?: <file>, model?, cards?: {<name>: <file> | null}}); Keep (LumidOS)
// promotes a version into the agent and bumps `version`. Everything here is text → text (comments kept), or pure
// words; the caller saves the spec with base_sha and the files in the same batch.

import { isMap, isSeq, type YAMLMap, YAMLSeq } from "yaml";
import { specDocument, agentsOf, cardNameOf, type AgentSpec, type SpecWorkflow, type NewVersion } from "./app-spec";

export type { AgentCard, AgentSpec } from "./app-spec";
export { cardNameOf } from "./app-spec";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (v == null ? "" : String(v)).trim();

export const AGENT_ID_RE = /^[a-z][a-z0-9_]{0,47}$/;

export const agentPromptPath = (id: string) => `agents/${id}/prompt.md`;
export const agentCardPath = (id: string, name: string) => `agents/${id}/cards/${name}.md`;
/** Where a version's own files live (never over the agent's). */
export const versionFilePath = (id: string, version: string, name: string) => `agents/${id}/versions/${version}/${name}.md`;

/** The app's agents, in the order written. Never throws. */
export function readAgents(text: string): AgentSpec[] {
	try { return agentsOf(obj(specDocument(text).toJS()).agents); } catch { return []; }
}

/** Every agent a value reads: `{{ agents.<id> }}` anywhere inside it (strings, lists, maps). */
export function agentRefsIn(value: unknown, out: Set<string> = new Set()): Set<string> {
	if (typeof value === "string") {
		for (const m of value.matchAll(/\{\{\s*agents\.([a-z][a-z0-9_]*)\s*\}\}/g)) out.add(m[1]);
	} else if (Array.isArray(value)) value.forEach((x) => agentRefsIn(x, out));
	else if (value && typeof value === "object") Object.values(value).forEach((x) => agentRefsIn(x, out));
	return out;
}

/** The agents a workflow reads: in its inputs, its steps' inputs and its measurements' inputs. */
export function workflowAgents(wf: Pick<SpecWorkflow, "inputs" | "steps" | "feedback">): string[] {
	const out = new Set<string>();
	agentRefsIn(wf.inputs, out);
	agentRefsIn(wf.steps, out);
	for (const f of wf.feedback) agentRefsIn(f.inputs, out);
	return [...out];
}

/** The agent's number on the map and its panel: "Agent v3". */
export function agentTag(a: Pick<AgentSpec, "version">): string {
	return `Agent v${a.version}`;
}

/** A model id in words: "claude-sonnet-4-6" → "Claude Sonnet 4.6" (an unknown id is shown as it is). */
export function modelWords(model: string): string {
	const m = model.trim().match(/^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?/i);
	if (!m) return model.trim();
	return `Claude ${m[1].charAt(0).toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
}

/** Its line under the name: "v3 · Claude Sonnet 4.6 · 3 cards". */
export function agentLine(a: Pick<AgentSpec, "version" | "model" | "cards">): string {
	return [`v${a.version}`, a.model ? modelWords(a.model) : "", `${a.cards.length} card${a.cards.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
}

/** A card's name from what someone typed: "Profit equation" → "profit_equation", unique among `taken`. */
export function cardIdFrom(title: string, taken: Iterable<string>): string {
	const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "card";
	const used = new Set(taken);
	let id = /^[a-z]/.test(base) ? base : `card_${base}`, i = 2;
	const root = id;
	while (used.has(id)) id = `${root}_${i++}`;
	return id;
}

/** What the editor holds: the agent's words as they will be. `from` = the card's name before (absent = new). */
export interface AgentDraft {
	title: string;
	model: string;
	prompt: string;
	cards: Array<{ name: string; text: string; from?: string }>;
}
/** What the agent says now (its files read): the draft's starting point. */
export function draftOf(a: AgentSpec, texts: { prompt: string; cards: Record<string, string> }): AgentDraft {
	return { title: a.title, model: a.model, prompt: texts.prompt, cards: a.cards.map((c) => ({ name: c.name, text: texts.cards[c.name] ?? "", from: c.name })) };
}

/** What changed, in words ("the prompt", "card numbers", "a new card profit_equation", "the model → Claude Haiku 4.5"). */
export function agentChanges(base: AgentDraft, draft: AgentDraft): string[] {
	const out: string[] = [];
	if (draft.title.trim() !== base.title.trim()) out.push("its name");
	if (draft.model !== base.model) out.push(`the model → ${modelWords(draft.model)}`);
	if (draft.prompt !== base.prompt) out.push("the prompt");
	const was = new Map(base.cards.map((c) => [c.name, c.text]));
	for (const c of draft.cards) {
		if (!c.from || !was.has(c.from)) out.push(`a new card ${c.name}`);
		else if (c.from !== c.name) out.push(`card ${c.from} → ${c.name}`);
		else if (was.get(c.from) !== c.text) out.push(`card ${c.name}`);
	}
	const kept = new Set(draft.cards.map((c) => c.from).filter(Boolean));
	for (const c of base.cards) if (!kept.has(c.name)) out.push(`card ${c.name} removed`);
	return out;
}

/** Why Save / Try as a version is off, in words (empty = it can go). */
export function draftProblems(d: AgentDraft): string[] {
	const out: string[] = [];
	if (!d.title.trim()) out.push("Give the agent a name.");
	if (!d.model.trim()) out.push("Pick a model.");
	if (!d.prompt.trim()) out.push("The prompt is empty.");
	const names = d.cards.map((c) => c.name);
	const dup = names.find((n, i) => names.indexOf(n) !== i);
	if (dup) out.push(`Two cards are called ${dup}.`);
	if (names.some((n) => !AGENT_ID_RE.test(n))) out.push("A card's name is lower-case letters, digits and _.");
	if (d.cards.some((c) => !c.text.trim())) out.push("A card is empty — write it, or remove it.");
	return out;
}

/** Save the draft as the agent itself: the spec entry (title, model, cards in order) and the files that changed.
 *  A removed card leaves the list; its file stays in the app (nothing is deleted). */
export function saveAgent(text: string, agentId: string, base: AgentDraft, draft: AgentDraft): { yaml: string; files: Array<{ path: string; content: string }> } {
	const d = specDocument(text);
	const agents = d.get("agents", true);
	const entry = isMap(agents) ? (agents as YAMLMap).get(agentId, true) : null;
	if (!isMap(entry)) throw new Error(`There is no agent "${agentId}" in this app's spec`);
	const e = entry as YAMLMap;
	const files: Array<{ path: string; content: string }> = [];
	if (draft.title.trim() !== base.title.trim()) e.set("title", draft.title.trim());
	if (draft.model !== base.model) e.set("model", draft.model);
	const promptPath = str(e.get("prompt")) || agentPromptPath(agentId);
	if (draft.prompt !== base.prompt) { files.push({ path: promptPath, content: draft.prompt }); if (!str(e.get("prompt"))) e.set("prompt", promptPath); }
	const was = new Map(base.cards.map((c) => [c.name, c.text]));
	const paths = draft.cards.map((c) => {
		const path = agentCardPath(agentId, c.name);
		if (!c.from || c.from !== c.name || was.get(c.from) !== c.text) files.push({ path, content: c.text });
		return path;
	});
	const oldPaths = (() => { const v = e.get("cards", true); return isSeq(v) ? (v as YAMLSeq).items.map((x) => str((x as { value?: unknown })?.value ?? x)) : []; })();
	// Keep a card's written path when its name didn't change (an older app may keep cards elsewhere).
	const byName = new Map(oldPaths.map((p) => [cardNameOf(p), p]));
	const finalPaths = draft.cards.map((c, i) => (c.from === c.name && was.get(c.name) === c.text && byName.get(c.name)) || paths[i]);
	if (JSON.stringify(finalPaths) !== JSON.stringify(oldPaths)) {
		const seq = new YAMLSeq();
		seq.flow = oldPaths.length > 0 && (e.get("cards", true) as YAMLSeq | undefined)?.flow === true;
		for (const p of finalPaths) seq.add(d.createNode(p));
		e.set("cards", seq);
	}
	return { yaml: String(d), files };
}

/** The overrides a VERSION carries (C1 `inputs.agent`) and the files they point at: only what differs from the
 *  agent. A removed card is `null`; a renamed card is the old name removed and the new one added. */
export function versionOverrides(agentId: string, versionId: string, base: AgentDraft, draft: AgentDraft): { agent: Obj; files: Array<{ path: string; content: string }> } {
	const agent: Obj = {};
	const files: Array<{ path: string; content: string }> = [];
	if (draft.model !== base.model) agent.model = draft.model;
	if (draft.prompt !== base.prompt) {
		const path = versionFilePath(agentId, versionId, "prompt");
		agent.prompt = path;
		files.push({ path, content: draft.prompt });
	}
	const was = new Map(base.cards.map((c) => [c.name, c.text]));
	const cards: Record<string, string | null> = {};
	for (const c of draft.cards) {
		if (c.from === c.name && was.get(c.name) === c.text) continue;
		const path = versionFilePath(agentId, versionId, `cards/${c.name}`);
		cards[c.name] = path;
		files.push({ path, content: c.text });
	}
	const kept = new Set(draft.cards.filter((c) => c.from === c.name).map((c) => c.name));
	for (const c of base.cards) if (!kept.has(c.name) && !(c.name in cards)) cards[c.name] = null;
	if (Object.keys(cards).length) agent.cards = cards;
	return { agent, files };
}

/** The experiment that holds the agent's versions: one per agent, made on the first "Try as a version". */
export const agentExperimentId = (agentId: string) => `${agentId}_versions`;
/** The version that is the agent as it is (no overrides): every compare is against it. */
export const AGENT_BASELINE = "agent";

/** The next free version id: v2, v3, … (v1 is the agent as it started). */
/** A version's name in words when nobody gave one: "v3" → "Version 3"; any other id as it is. */
export function versionTitleOf(id: string): string {
	const m = /^v(\d+)$/.exec(id);
	return m ? `Version ${m[1]}` : id;
}

export function nextVersionId(taken: Iterable<string>): string {
	const used = new Set(taken);
	for (let i = 2; i < 1000; i++) if (!used.has(`v${i}`)) return `v${i}`;
	return `v${Date.now()}`;
}

/** Add a version of the agent: makes the agent's experiment on first use (the agent itself as its first version,
 *  scored on the workflow's goal metric) and appends the new version with `inputs.agent`. */
export function addAgentVersion(text: string, o: { agentId: string; agentTitle: string; workflow: string; metric?: { name: string; better: "higher" | "lower" }; version: NewVersion }): string {
	const d = specDocument(text);
	const id = agentExperimentId(o.agentId);
	let seq = d.get("experiments", true);
	if (!isSeq(seq)) { seq = new YAMLSeq(); d.set("experiments", seq); }
	const s = seq as YAMLSeq;
	if (s.flow && s.items.length === 0) s.flow = false;
	let exp = s.items.find((it) => isMap(it) && str((it as YAMLMap).get("id")) === id) as YAMLMap | undefined;
	if (!exp) {
		exp = d.createNode({
			id, workflow: o.workflow, title: `Versions of ${o.agentTitle}`,
			...(o.metric ? { metric: { name: o.metric.name, better: o.metric.better } } : {}),
			versions: [{ id: AGENT_BASELINE, title: o.agentTitle }],
		}) as YAMLMap;
		s.add(exp);
	}
	const cur: unknown = exp.get("versions", true);
	let vs: YAMLSeq;
	if (isSeq(cur)) vs = cur as YAMLSeq;
	else { vs = new YAMLSeq(); exp.set("versions", vs); }
	const taken = vs.items.map((it) => (isMap(it) ? str((it as YAMLMap).get("id")) : ""));
	if (taken.includes(o.version.id)) throw new Error(`There is already a version "${o.version.id}"`);
	const entry: Obj = { id: o.version.id };
	if (o.version.title) entry.title = o.version.title;
	if (o.version.about) entry.about = o.version.about;
	if (Object.keys(o.version.inputs).length) entry.inputs = o.version.inputs;
	vs.add(d.createNode(entry));
	return String(d);
}

/** The measurement that reads the agent (its first feedback step naming it, else the workflow's first). */
export function agentMeasurement<T extends { inputs?: Record<string, unknown> }>(feedback: T[], agentId: string): T | undefined {
	return feedback.find((f) => agentRefsIn(f.inputs).has(agentId)) ?? feedback[0];
}

/** The fixer an app offers beside the measurement that grades the agent: "<owner>/<app>.propose_fix" next to
 *  "<owner>/<app>.evaluate" — only when the services list has it. */
export function fixerFor(measureModule: string | undefined, names: string[]): string | null {
	if (!measureModule) return null;
	const i = measureModule.lastIndexOf(".");
	if (i < 0) return null;
	const want = `${measureModule.slice(0, i)}.propose_fix`;
	return names.find((n) => n === want || n.endsWith(`/${want}`)) ?? null;
}

/** The agent's versions as the spec lists them (its experiment), baseline first. */
export function agentVersions(text: string, agentId: string): Array<{ id: string; title: string; about?: string; changes: string[]; inputs: Obj }> {
	let d: Obj = {};
	try { d = obj(specDocument(text).toJS()); } catch { return []; }
	const exp = (Array.isArray(d.experiments) ? d.experiments : []).map(obj).find((e) => str(e.id) === agentExperimentId(agentId));
	if (!exp) return [];
	return (Array.isArray(exp.versions) ? exp.versions : []).map(obj).filter((v) => str(v.id)).map((v) => {
		const ov = obj(obj(v.inputs).agent);
		const changes: string[] = [];
		if (str(ov.model)) changes.push(`model ${modelWords(str(ov.model))}`);
		if (str(ov.prompt)) changes.push("prompt");
		for (const [name, f] of Object.entries(obj(ov.cards))) changes.push(f == null ? `no ${name}` : `card ${name}`);
		return { id: str(v.id), title: str(v.title) || str(v.id), ...(str(v.about) ? { about: str(v.about) } : {}), changes, inputs: obj(v.inputs) };
	});
}

/** The models the agent may use: the service's own list (its `model` knob) when it declares one, plus the agent's
 *  current model so a saved choice never disappears from the list. */
export function modelChoices(current: string, offered: Array<string | number | boolean> = []): Array<{ value: string; label: string }> {
	const ids = [...offered.map(String), current].map((x) => x.trim()).filter(Boolean);
	return [...new Set(ids)].map((value) => ({ value, label: modelWords(value) }));
}

/** The agent as a step reads it (C1 resolved): what Propose a fix is sent, with the files' words filled in. */
export function resolvedAgent(a: AgentSpec, texts: { prompt: string; cards: Record<string, string> }): { id: string; version: number; model: string; prompt: string; cards: Array<{ name: string; text: string }> } {
	return { id: a.id, version: a.version, model: a.model, prompt: texts.prompt, cards: a.cards.map((c) => ({ name: c.name, text: texts.cards[c.name] ?? "" })) };
}

/** On a workflow's map tag: "Agent v3" for the agent it reads ("My analyst v3 +1" when it reads more). */
export function workflowAgentTag(wf: Pick<SpecWorkflow, "inputs" | "steps" | "feedback">, agents: AgentSpec[]): string | null {
	const ids = workflowAgents(wf);
	const read = ids.map((id) => agents.find((a) => a.id === id)).filter((a): a is AgentSpec => !!a);
	if (!read.length) return null;
	return read.length === 1 ? agentTag(read[0]) : `${read[0].title} v${read[0].version} +${read.length - 1}`;
}

/** The files Save writes for a draft (the same ones `saveAgent` returns), known before the spec is re-read. */
export function agentSaveFiles(a: AgentSpec, base: AgentDraft, draft: AgentDraft): Array<{ path: string; content: string }> {
	const files: Array<{ path: string; content: string }> = [];
	if (draft.prompt !== base.prompt) files.push({ path: a.prompt || agentPromptPath(a.id), content: draft.prompt });
	const was = new Map(base.cards.map((c) => [c.name, c.text]));
	for (const c of draft.cards) if (!c.from || c.from !== c.name || was.get(c.from) !== c.text) files.push({ path: agentCardPath(a.id, c.name), content: c.text });
	return files;
}
