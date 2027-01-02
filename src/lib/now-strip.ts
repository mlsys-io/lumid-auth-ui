// What is going on in an app right now, for the strip at the top of its page: what waits for the person, what is under
// way, and what is failing. Groups, order and words are Claude Code's own (its list of sessions), so there is one set to
// learn; failing workflows come last. Each item names a place on the graph.
//
// Pure. Work and terminals come in already read and cleaned (lib/terminals).

import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";
import type { FailingWorkflow } from "@/lib/research-dashboard";
import { cloudOn, prEnded, terminalName, type CloudSession, type Terminal, type Work, type WorkMap } from "@/lib/terminals";

export type NowKey = "review" | "input" | "working" | "failing";
/** `select`: its graph id. */
export interface NowItem { select: string; label: string; text: string }
export interface NowGroup { key: NowKey; title: string; items: NowItem[] }

const nums = (prs: Work["prs"]) => `PR ${prs.map((p) => p.number).join(", ")}`;

/** Why a session is in each group, in words; the first group with a reason has it. */
function reasons(terminals: Terminal[], w: Work | undefined, cloud: CloudSession | undefined): Array<[NowKey, string[]]> {
	const prs = (w?.prs ?? []).filter((p) => p.state !== "closed");
	// A trial run ships nothing, so it asks for nothing.
	const at = (s: string) => prs.filter((p) => p.delivery && !p.delivery.trial && p.delivery.state === s);
	const say = (list: Work["prs"], words: string) => (list.length ? [`${nums(list)}: ${words}`] : []);
	const waiting = terminals.find((t) => t.state === "waiting"), busy = terminals.find((t) => t.state === "busy");
	return [
		["review", say(at("waiting"), "waiting for your approval")],
		["input", [
			...(cloud?.state === "waiting" || cloud?.state === "ended" ? [cloud.state === "ended" ? "stopped in the cloud" : "asks you something in the cloud"] : []),
			...(waiting ? [`asks you something in ${terminalName(waiting)}`] : []),
			...say(prs.filter((p) => !prEnded(p) && p.checks === "failing"), "checks failing"),
			...say(at("failed"), "delivery failed"),
		]],
		["working", [
			...say(at("running"), "being delivered"),
			...(cloud?.state === "starting" || cloud?.state === "busy" ? ["works in the cloud"] : []),
			...(busy ? [`works in ${terminalName(busy)}`] : []),
		]],
	];
}

export function nowGroups(input: {
	app: string;
	/** The app's sessions, without the archived ones. */
	sessions: Array<{ id: string; label: string }>;
	terminals: ReadonlyMap<string, Terminal[]>; work: WorkMap; cloud: CloudSession | null;
	failing: FailingWorkflow[];
}, L: AppWords = NORMAL_WORDS): NowGroup[] {
	const by: Record<NowKey, NowItem[]> = { review: [], input: [], working: [], failing: [] };
	for (const s of input.sessions) {
		const hit = reasons(input.terminals.get(s.id) ?? [], input.work.get(s.id), cloudOn(input.cloud, input.app, s.id)).find(([, why]) => why.length);
		if (hit) by[hit[0]].push({ select: `exp:${s.id}`, label: s.label, text: hit[1].join("; ") });
	}
	by.failing = input.failing.map((f) => ({ select: f.select, label: f.label, text: f.cause ?? (f.off ? "isn't running" : `the last ${L.one("run")} failed`) }));
	const title: Record<NowKey, string> = { review: "Ready for review", input: "Needs input", working: "Working", failing: `Failing ${L.many("workflow")}` };
	return (Object.keys(by) as NowKey[]).filter((k) => by[k].length).map((key) => ({ key, title: title[key], items: by[key] }));
}
