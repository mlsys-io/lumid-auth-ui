// ResearchTable — the research space as a table (round 9, 2026-11-27: "besides
// research graph, need list view"). Built from the same tree as the graph
// (buildResearchTree), so it holds exactly what the graph draws: workflows
// (variants under their workflow, grouped in nodes) → experiments → versions,
// then "Ideas to try". Five columns, all in words:
//
//   Name · Status · Last runs (a dot is a run) · Best result · Last run
//
// A row click selects it — the same selection, and the same side panel, as a
// click on the graph. Versions carry a checkbox; two or more give "Compare N".
//
// Phone (below 640 px, 2026-11-28): one column. The name wraps instead of
// being cut to "C…", and the status and best result sit under it.

import { useAppWords } from "@/hooks/useAppWords";
import { useAppWork, useCloudSession, useTerminals } from "@/hooks/useTerminals";
import { cloudLine, cloudOn, terminalLine, terminalsByExperiment, workLine } from "@/lib/terminals";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { savePicks, startPicks } from "@/lib/compare-picks";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Lightbulb, Plus, Search, Scale, X } from "lucide-react";
import type { MeExperiment, MeWorkflowRow } from "@/api/me";
import { readRows } from "@/hooks/useExperimentRows";
import { meetsLimitsWords, exerciseIn } from "@/lib/goal-limits";
import { cellWords, columnChoices, meetsLimits, sortSiblings, versionNumbers, type Nums } from "@/lib/version-columns";
import { humanMetric } from "@/lib/run-answer";
import { experimentLoop } from "@/lib/research-map";
import type { GoalLimit, SpecNode, SpecWorkflow } from "@/lib/app-spec";
import {
	buildResearchTree, DOT_SIZE, experimentStatus, humanId, rowStatus, versionLabel, versionsOf, OTHER_NODE,
	type MapNode, type Proposal, type Tone, experimentLabel, proposalLabel} from "@/lib/research-map";
import { MAX_SIDES } from "@/lib/compare-sides";
import { bestCellWords, experimentMatches, familyMatches, runFacts, versionListStatus, workflowMatches, type ListFilter } from "@/lib/research-list";
import { familyBestWords, familyStatus, withFamilies } from "@/lib/version-families";
import { useRunsFeed } from "@/components/activity/hooks";
import { fmtAgo } from "@/lib/activity";
import { cn } from "@/lib/utils";

type Filter = ListFilter | "meets";
const FILTERS: Array<{ id: Filter; label: string }> = [
	{ id: "all", label: "All" }, { id: "running", label: "Running" }, { id: "failing", label: "Failing" },
	{ id: "winning", label: "Winning" }, { id: "idle", label: "Not run yet" },
];
/** Offered once a goal has limits and the versions' numbers are read (round 15). */
const MEETS: { id: Filter; label: string } = { id: "meets", label: "Meets the limits" };

interface Row {
	node: MapNode;
	depth: number;
	name: string;
	sub?: string;
	/** An experiment: its terminal, pull requests and checks, in a line. */
	work?: string;
	status: { text: string; tone: Tone | "ok" };
	/** Oldest → newest; "o" done, "x" failed, "." running, "_" skipped. */
	spark?: string;
	best?: string;
	when?: string;
	/** Compare key for a version ("<exp>:<version>"). */
	pick?: string;
	match: Filter[];
	kids: string[];
	/** A version: its experiment and id, for its own numbers (extra columns, the limits filter). */
	ver?: { exp: string; id: string };
}

const TONE_TEXT: Record<string, string> = { ok: "text-gold-700", failing: "text-brick-700", running: "text-lagoon-700", attention: "text-ember-700", idle: "text-ink-600" };

export default function ResearchTable({ app, initialPicked, exps: awake, archived, archivedOnly = false, pending, workflows, groups, rows, wfLabel, selected, onSelect, compareHref, appGoalLimits }: {
	app: string;
	/** Versions ticked when it opens ("<exp>:<version>"; Compare's back link). */
	initialPicked?: string[];
	/** The app goal's limits, for an experiment whose workflow states none. */
	appGoalLimits?: GoalLimit[];
	exps: MeExperiment[];
	/** Put to sleep: found by the search, and listed alone with `archivedOnly`. */
	archived: MeExperiment[]; archivedOnly?: boolean;
	pending: Proposal[];
	workflows: SpecWorkflow[];
	groups: SpecNode[];
	rows: Map<string, MeWorkflowRow>;
	wfLabel: (w: SpecWorkflow) => string;
	selected: string | null;
	onSelect: (id: string) => void;
	/** Where "Compare N" goes for these versions ("<exp>:<version>"). */
	compareHref: (versions: string[]) => string;
}) {
	const L = useAppWords(app);
	const exps = useMemo(() => (archived.length ? [...awake, ...archived] : awake), [awake, archived]);
	const asleep = useMemo(() => new Set(archived.map((e) => e.id)), [archived]);
	// What Claude Code is doing on each experiment, in the words the map's node says it.
	const ccWork = useAppWork(app), ccList = useTerminals(), ccCloud = useCloudSession();
	const ccWords = useMemo(() => {
		const on = terminalsByExperiment(ccList, app);
		return (id: string) => [cloudLine(cloudOn(ccCloud, app, id))?.text, terminalLine(on.get(id))?.text, workLine(ccWork.get(id))?.text].filter(Boolean).join(" · ") || undefined;
	}, [ccList, ccWork, ccCloud, app]);
	const [q, setQ] = useState("");
	const [filter, setFilter] = useState<Filter>("all");
	const [closed, setClosed] = useState<Set<string>>(() => new Set());
	// A family starts folded (one row for its versions); the rest start open.
	const [openFams, setOpenFams] = useState<Set<string>>(() => new Set());
	// Ticks outlive the List (it unmounts when a node opens): kept per tab, the address's winning on arrival.
	const [picked, setPicked] = useState<string[]>(() => startPicks(app, "list", initialPicked, (id) => exps.some((e) => id.startsWith(`${e.id}:`)), MAX_SIDES));
	useEffect(() => { savePicks(app, "list", picked); }, [app, picked]);
	const [capNote, setCapNote] = useState(false);
	// Extra columns, sort and "Meets the limits" (round 15): the versions' numbers are read, once, only when asked for.
	const [cols, setCols] = useState<string[]>([]);
	const [sort, setSort] = useState<{ metric: string; dir: "asc" | "desc" } | null>(null);
	const [wantNums, setWantNums] = useState(false);
	const [nums, setNums] = useState<Map<string, Map<string, Nums>>>(() => new Map());
	const readNums = wantNums || cols.length > 0 || sort != null;
	const expKey = exps.map((e) => e.id).join(",");
	useEffect(() => {
		if (!readNums) return;
		let live = true;
		Promise.allSettled(exps.map((e) => readRows(app, e.id).then((rows) => [e.id, versionNumbers(rows)] as const)))
			.then((rs) => { if (live) setNums(new Map(rs.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])))); });
		return () => { live = false; };
	// eslint-disable-next-line react-hooks/exhaustive-deps -- exps by id
	}, [app, expKey, readNums]);
	const limitsOfExp = useMemo(() => {
		const m = new Map<string, GoalLimit[]>();
		for (const e of exps) {
			const wf = workflows.find((w) => w.id === experimentLoop(e));
			const l = wf?.goal?.limits?.length ? wf.goal.limits : appGoalLimits ?? [];
			if (l.length) m.set(e.id, l);
		}
		return m;
	}, [exps, workflows, appGoalLimits]);
	// The service's own yes/no says whose limits when every version listed names its exercise (round 15).
	const exerciseWords = useMemo(() => meetsLimitsWords(exps.flatMap((e) => (e.arms ?? []).map((a) => exerciseIn(a)))), [exps]);
	const columnLabel = (m: string) => (/^meets_constraints$/i.test(m) && exerciseWords ? exerciseWords.label : humanMetric(m).label);
	const choices = useMemo(() => columnChoices([...nums.values()].flatMap((m) => [...m.values()]), [...limitsOfExp.values()].flat()), [nums, limitsOfExp]);
	const numOf = (r: Row, metric: string): number | undefined => (r.ver ? nums.get(r.ver.exp)?.get(r.ver.id)?.[metric] : undefined);
	const meetsOf = (r: Row): boolean | null => (r.ver ? meetsLimits(nums.get(r.ver.exp)?.get(r.ver.id), limitsOfExp.get(r.ver.exp) ?? []) : null);
	const canMeet = limitsOfExp.size > 0;
	// A workflow's last runs (oldest → newest) from the 7-day feed, for rows
	// whose summary carries no run_spark. One read, shared with the tiles.
	const { runs } = useRunsFeed(7);
	// What is running now and what last failed, per workflow and version (bugs 8, 13).
	const facts = useMemo(() => runFacts(runs, app), [runs, app]);
	const sparkOf = useMemo(() => {
		const m = new Map<string, string>();
		for (const r of [...(runs || [])].sort((a, b) => a.started_at - b.started_at)) {
			if (!(r.app === app || r.workflow_slug.startsWith(`${app}:`))) continue;
			const id = r.workflow_slug.includes(":") ? r.workflow_slug.slice(r.workflow_slug.indexOf(":") + 1) : r.workflow_slug;
			const c = r.state === "succeeded" ? "o" : r.state === "failed" ? "x" : r.state === "running" || r.state === "queued" ? "." : "_";
			m.set(id, ((m.get(id) ?? "") + c).slice(-14));
		}
		return m;
	}, [runs, app]);

	const table = useMemo(() => {
		// Versions that differ in one setting are one row; its expander shows them.
		const tree = withFamilies(buildResearchTree(app, exps, pending, workflows, groups, { versions: true }), exps, { members: true });
		const expById = new Map(exps.map((e) => [e.id, e]));
		const wfById = new Map(workflows.map((w) => [w.id, w]));
		const groupById = new Map(groups.map((g) => [g.id, g]));
		const kids = new Map<string, string[]>();
		for (const n of tree.nodes) if (n.parent) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n.id]);
		const byId = new Map(tree.nodes.map((n) => [n.id, n]));
		const out: Row[] = [];
		const ideas: Row[] = [];
		const visit = (id: string, depth: number) => {
			const n = byId.get(id);
			if (!n) return;
			const children = kids.get(id) ?? [];
			let row: Row | null = null;
			if (n.kind === "workflow") {
				const w = wfById.get(n.ref);
				const r = rows.get(n.ref);
				const st = rowStatus(r, L);
				const match: Filter[] = workflowMatches(st.tone, !!r?.running || facts.loops.has(n.ref), !!r?.last_run_ts);
				row = { node: n, depth, name: w ? wfLabel(w) : humanId(n.ref), sub: w?.parent ? `made from ${wfById.get(w.parent) ? wfLabel(wfById.get(w.parent)!) : humanId(w.parent)}` : undefined, status: st, spark: r?.run_spark || sparkOf.get(n.ref), when: r?.last_run_ts ? fmtAgo(r.last_run_ts) : undefined, match, kids: children };
			} else if (n.kind === "node") {
				const g = groupById.get(n.ref);
				// "Other workflows" holds the housekeeping ones, which the tree doesn't draw.
				const held = n.ref === OTHER_NODE ? workflows.filter((w) => w.helper && !(w.parent && wfById.has(w.parent))).length : children.length;
				row = { node: n, depth, name: n.ref === OTHER_NODE ? `Other ${L.many("workflow")}` : g?.title || humanId(n.ref), sub: n.ref === OTHER_NODE ? "housekeeping" : "node", status: { text: n.ref === OTHER_NODE ? `${held} helper ${L.of(held, "workflow")}` : L.n(held, "workflow"), tone: "idle" }, match: [], kids: children };
			} else if (n.kind === "experiment") {
				const e = expById.get(n.ref);
				const st = e ? experimentStatus(e, L) : { text: "", tone: "idle" as Tone };
				const match: Filter[] = e ? experimentMatches(e, st.tone, versionsOf(e).map((x) => x.id), facts) : ["all"];
				row = { node: n, depth, name: e ? experimentLabel(e) : n.ref, sub: L.one("experiment"), work: ccWords(n.ref), status: st, best: e ? bestCellWords(e) : undefined, when: e?.updated_at ? fmtAgo(Date.parse(e.updated_at) / 1000) : undefined, match, kids: children };
			} else if (n.kind === "version") {
				const [, expId, vid] = n.id.split(":");
				const e = expById.get(expId);
				const v = e ? versionsOf(e).find((x) => x.id === vid) : undefined;
				const vs = versionListStatus(v?.tag ?? "", v?.tone ?? "idle", e ? e.dispatch?.loop || e.loops?.[0] || "" : "", vid ?? "", facts, vid ? e?.ranked?.overWhy?.[vid] : undefined);
				const match: Filter[] = vs.match;
				row = { node: n, depth, name: e && vid ? versionLabel(e, vid) : humanId(vid ?? n.ref), status: { text: vs.text, tone: vs.tone }, best: v && v.n ? v.line : undefined, pick: `${expId}:${vid}`, ver: { exp: expId, id: vid }, match, kids: children };
			} else if (n.kind === "family") {
				const f = tree.families.get(n.id);
				const st = f ? familyStatus(f, L) : { text: "", tone: "idle" as Tone };
				const fe = f ? expById.get(f.experiment) : undefined;
				const fl = fe ? fe.dispatch?.loop || fe.loops?.[0] || "" : "";
				const match: Filter[] = f ? familyMatches(f.tag, f.members, fl, facts) : ["all"];
				row = { node: n, depth, name: f?.name ?? n.ref, sub: f?.sub, status: st, best: f ? familyBestWords(f) || undefined : undefined, match, kids: children };
			} else if (n.kind === "suggested") {
				const p = pending.find((x) => x.id === n.ref);
				ideas.push({ node: n, depth: 1, name: p ? proposalLabel(p) : humanId(n.ref), status: { text: "Waiting for you", tone: "attention" }, best: p?.est_runs ? ((p.arms?.length ?? 0) > 0 ? `about ${p.est_runs} ${L.many("run")}` : `no ${L.many("version")} yet`) : undefined, match: ["all"], kids: [] });
				return;
			}
			if (row) out.push(row);
			for (const c of children) visit(c, row ? depth + 1 : depth);
		};
		for (const c of kids.get(`app:${app}`) ?? []) visit(c, 0);
		return { rows: out, ideas };
	}, [app, exps, pending, workflows, groups, rows, wfLabel, sparkOf, facts, L, ccWords]);

	// A row shows when it (or something under it) matches the search and the
	// filter, and no ancestor is folded.
	const visible = useMemo(() => {
		const needle = q.trim().toLowerCase();
		const sleeps = (r: Row) => asleep.has(r.node.kind === "experiment" ? r.node.ref : r.ver?.exp ?? "");
		const hit = (r: Row) => (archivedOnly ? sleeps(r) : !!needle || !sleeps(r)) && (!needle || r.name.toLowerCase().includes(needle)) && (filter === "all" || (filter === "meets" ? meetsOf(r) === true : r.match.includes(filter)));
		const keep = new Set<string>();
		const byId = new Map(table.rows.map((r) => [r.node.id, r]));
		for (const r of table.rows) {
			if (!hit(r)) continue;
			let cur: Row | undefined = r;
			while (cur) { keep.add(cur.node.id); cur = cur.node.parent ? byId.get(cur.node.parent) : undefined; }
		}
		const hiddenBy = (r: Row): boolean => { let p = r.node.parent ? byId.get(r.node.parent) : undefined; while (p) { if (isClosed(p.node)) return true; p = p.node.parent ? byId.get(p.node.parent) : undefined; } return false; };
		const shown = table.rows.filter((r) => keep.has(r.node.id) && (needle || filter !== "all" || archivedOnly || !hiddenBy(r)));
		return sort ? sortSiblings(shown, (r) => r.node.parent, (r) => r.node.kind === "version", (r) => numOf(r, sort.metric), sort.dir) : shown;
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [table, q, filter, closed, openFams, sort, nums, limitsOfExp, asleep, archivedOnly]);

	function isClosed(n: MapNode): boolean { return n.kind === "family" ? !openFams.has(n.id) : closed.has(n.id); }
	const flip = (s: Set<string>, id: string) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; };
	const toggle = (n: MapNode) => (n.kind === "family" ? setOpenFams((s) => flip(s, n.id)) : setClosed((s) => flip(s, n.id)));
	const pick = (k: string) => {
		if (!picked.includes(k) && picked.length >= MAX_SIDES) { setCapNote(true); return; }
		setCapNote(false);
		setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
	};

	const cell = "px-2 py-1.5 align-middle";
	// "Last runs" takes room only when some row has runs to show.
	// Beside an open panel the list can be ~340 px: then Name and Status only (the panel shows the numbers).
	const boxRef = useRef<HTMLDivElement | null>(null);
	const [tight, setTight] = useState(false);
	useEffect(() => {
		const el = boxRef.current;
		if (!el || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(() => setTight(el.clientWidth < 480));
		ro.observe(el);
		return () => ro.disconnect();
	}, []);
	const hasSpark = !tight && visible.some((r) => !!r.spark);
	const shownCols = tight ? [] : cols;
	const span = (tight ? 2 : 4) + (hasSpark ? 1 : 0) + shownCols.length;
	return (
		<div ref={boxRef} className="flex h-full min-h-0 flex-col" data-research-table>
			<div className="flex flex-wrap items-center gap-2 pb-2">
				<label className="relative flex min-w-[10rem] flex-1 items-center">
					<Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-ink-500" aria-hidden />
					<input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find ${L.a("workflow")}, ${L.one("experiment")} or ${L.one("version")}`}
						className="h-8 w-full rounded-lg border border-ink-200 bg-card pl-7 pr-2 text-caption text-ink-900 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-ring/40" />
				</label>
				<div role="group" aria-label="Show" className="flex flex-wrap gap-1">
					{[...FILTERS, ...(canMeet ? [MEETS] : [])].map((f) => (
						<button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => { setFilter(f.id); if (f.id === "meets") setWantNums(true); }}
							className={cn("rounded-lg px-2 py-1 text-micro", filter === f.id ? "bg-ink-800 text-white" : "text-ink-700 hover:bg-ink-100 hover:text-ink-900")}>{f.label}</button>
					))}
				</div>
				<label className="inline-flex items-center gap-1 text-micro text-ink-700" data-add-column>
					<Plus className="h-3 w-3" aria-hidden />
					<select aria-label="Add a column" value="" onFocus={() => setWantNums(true)} onChange={(e) => { if (e.target.value) setCols((c) => (c.includes(e.target.value) ? c : [...c, e.target.value])); }}
						className="h-7 rounded-lg border border-ink-200 bg-card px-1.5 text-micro text-ink-800 focus:outline-none focus:ring-2 focus:ring-ring/40">
						<option value="">{readNums && choices.length === 0 ? "Add a column (reading…)" : "Add a column"}</option>
						{choices.filter((c) => !cols.includes(c.name)).map((c) => <option key={c.name} value={c.name}>{c.label}</option>)}
					</select>
				</label>
			</div>
			<div className="scrollbar-hide min-h-0 flex-1 overflow-auto rounded-xl border border-ink-200 bg-card">
				{/* Added columns widen the table (it scrolls sideways) in place of squeezing the names. */}
				<table className="w-full table-fixed text-caption lg:min-w-[var(--table-min)]" style={{ "--table-min": shownCols.length ? `${40 + shownCols.length * 8}rem` : "0" } as CSSProperties}>
					<thead className="sticky top-0 z-[1] bg-card">
						<tr className="border-b border-ink-100 text-left text-micro text-ink-600">
							<th className={cn(cell, "font-medium")}>Name</th>
							<th className={cn(cell, "hidden font-medium sm:table-cell", tight ? "w-[42%]" : "w-[24%]")}>Status</th>
							{hasSpark && <th className={cn(cell, "hidden w-[13%] font-medium md:table-cell")}>Last {L.many("run")}</th>}
							{!tight && <th className={cn(cell, "hidden w-[24%] font-medium sm:table-cell")}>Best result</th>}
							{!tight && <th className={cn(cell, "hidden w-[5rem] whitespace-nowrap font-medium lg:table-cell")}>Last {L.one("run")}</th>}
							{shownCols.map((m) => (
								<th key={m} className={cn(cell, "hidden w-[8rem] font-medium lg:table-cell")} aria-sort={sort?.metric === m ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
									<span className="inline-flex items-center gap-0.5">
										<button type="button" className="inline-flex items-center gap-0.5 hover:text-ink-900" onClick={() => setSort((s) => (s?.metric === m ? (s.dir === "asc" ? { metric: m, dir: "desc" } : null) : { metric: m, dir: "asc" }))}
											title={`Sort the ${L.many("version")} of each ${L.one("experiment")} by this number`}>
											{columnLabel(m)}
											{sort?.metric === m && (sort.dir === "asc" ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />)}
										</button>
										<button type="button" aria-label="Remove this column" className="text-ink-500 hover:text-ink-900" onClick={() => { setCols((c) => c.filter((x) => x !== m)); setSort((s) => (s?.metric === m ? null : s)); }}><X className="h-3 w-3" /></button>
									</span>
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{visible.map((r) => <TableRow key={r.node.id} r={r} selected={selected === r.node.id} open={!isClosed(r.node)} onToggle={() => toggle(r.node)}
							onSelect={() => onSelect(r.node.id)} tight={tight} hasSpark={hasSpark} picked={!!r.pick && picked.includes(r.pick)} onPick={r.pick ? () => pick(r.pick!) : undefined} cell={cell}
							extra={shownCols.map((m) => (r.ver ? { metric: m, text: cellWords(m, numOf(r, m)) } : { metric: m, text: "" }))} />)}
						{visible.length === 0 && <tr><td colSpan={span} className="px-3 py-6 text-center text-caption text-ink-600">Nothing matches{q ? ` "${q}"` : ""}.</td></tr>}
						{table.ideas.length > 0 && filter === "all" && !q && !archivedOnly && (
							<>
								<tr><td colSpan={span} className="border-t border-ink-100 px-2 pb-1 pt-3"><span className="eyebrow inline-flex items-center gap-1"><Lightbulb className="h-3 w-3 text-ember-600" aria-hidden />{L.has("suggested") ? L.Many("suggested") : "Ideas to try"}</span></td></tr>
								{table.ideas.map((r) => <TableRow key={r.node.id} r={r} selected={selected === r.node.id} open onToggle={() => {}} onSelect={() => onSelect(r.node.id)} tight={tight} hasSpark={hasSpark} picked={false} cell={cell} />)}
							</>
						)}
					</tbody>
				</table>
			</div>
			{picked.length > 0 && (
				<div className="mt-2 flex items-center gap-2 rounded-xl border border-plum-200 bg-plum-50 px-3 py-1.5 text-caption text-plum-900">
					<Scale className="h-3.5 w-3.5" aria-hidden />
					<span>{capNote ? `Compare takes up to ${MAX_SIDES} ${L.many("version")} at a time — untick one first` : picked.length === 1 ? `Pick one more ${L.one("version")} to compare` : `${L.n(picked.length, "version")} picked`}</span>
					<button type="button" onClick={() => setPicked([])} className="text-micro text-plum-800 underline">clear</button>
					{picked.length >= 2 && (
						<Link to={compareHref(picked)} className="ml-auto rounded-lg bg-plum-700 px-2.5 py-1 text-caption font-medium text-white hover:bg-plum-800">Compare {picked.length}</Link>
					)}
				</div>
			)}
		</div>
	);
}

function TableRow({ tight, hasSpark, r, selected, open, onToggle, onSelect, picked, onPick, cell, extra = [] }: {
	tight: boolean; hasSpark: boolean;
	extra?: Array<{ metric: string; text: string }>;
	r: Row; selected: boolean; open: boolean; onToggle: () => void; onSelect: () => void; picked: boolean; onPick?: () => void; cell: string;
}) {
	const size = r.node.kind === "workflow" ? (r.sub?.startsWith("made from ") ? DOT_SIZE.variant : DOT_SIZE.workflow)
		: r.node.kind === "node" ? DOT_SIZE.node : r.node.kind === "experiment" ? DOT_SIZE.experiment : r.node.kind === "version" ? DOT_SIZE.version
			: r.node.kind === "family" ? DOT_SIZE.family : DOT_SIZE.suggested;
	const dot = r.node.kind === "node" ? "border-2 border-dashed border-plum-500 bg-card" : r.node.kind === "suggested" ? "border border-dashed border-gold-600 bg-card"
		: r.status.tone === "failing" ? "bg-brick-500" : r.node.kind === "workflow" ? "bg-plum-600" : r.node.kind === "experiment" ? "bg-plum-500"
			: r.node.kind === "family" ? "bg-plum-400 outline outline-1 outline-offset-2 outline-plum-300" : "bg-plum-400";
	const spark = (r.spark || "").slice(-14).split("");
	return (
		<tr aria-selected={selected} onClick={onSelect}
			className={cn("cursor-pointer border-b border-ink-100 last:border-0 hover:bg-ink-50", selected && "bg-plum-50 hover:bg-plum-50")}>
			<td className={cn(cell, "overflow-hidden")}>
				<div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: r.depth * 16 }}>
					{r.kids.length > 0 ? (
						<button type="button" aria-label={open ? "Fold" : "Unfold"} aria-expanded={open} onClick={(e) => { e.stopPropagation(); onToggle(); }}
							className="-ml-1 inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-ink-600 hover:bg-ink-100">
							{open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
						</button>
					) : onPick ? (
						<input type="checkbox" checked={picked} onClick={(e) => e.stopPropagation()} onChange={onPick} aria-label={`Compare ${r.name}`}
							className="h-3.5 w-3.5 flex-shrink-0 accent-plum-700" />
					) : <span className="w-4 flex-shrink-0" />}
					<span className={cn("flex-shrink-0 rounded-full", dot)} style={{ width: size, height: size }} aria-hidden />
					{/* The name wraps to two lines and "made from X" sits under it: side by side, both were cut. */}
					<span className="min-w-0">
						<span className={cn("break-words sm:line-clamp-2", r.node.kind === "version" ? "text-ink-800" : "font-medium text-ink-900")} title={r.name}>{r.name}</span>
						{r.sub && r.node.kind !== "experiment" && <span className="block break-words text-micro text-ink-600 sm:line-clamp-1" title={r.sub}>{r.sub}</span>}
						{r.work && <span className="block break-words text-micro text-ink-600 sm:line-clamp-1" title={r.work} data-row-work>{r.work}</span>}
					</span>
				</div>
				{/* Phones: one stacked row — the status and best result under the name,
				    so the name gets the width (it was cut to "Bac…" at 390 px). */}
				{(r.status.text || r.best) && (
					<div className="mt-0.5 space-y-0.5 sm:hidden" style={{ paddingLeft: r.depth * 16 + 30 }}>
						{r.status.text && <div className={cn("text-micro leading-snug", TONE_TEXT[r.status.tone] ?? "text-ink-700")}>{r.status.text}</div>}
						{r.best && <div className="break-words font-mono text-micro tabular-nums text-ink-700">{r.best}</div>}
					</div>
				)}
			</td>
			<td className={cn(cell, "hidden sm:table-cell", TONE_TEXT[r.status.tone] ?? "text-ink-700")} title={r.status.text}><span className="line-clamp-2 break-words">{r.status.text}</span></td>
			{hasSpark && <td className={cn(cell, "hidden md:table-cell")}>
				{spark.length > 0 && (
					<span className="flex items-center gap-[3px]" aria-label={`Last ${spark.length} runs`}>
						{spark.map((c, i) => (
							<span key={i} className={cn("h-2 w-2 flex-shrink-0 rounded-sm", c === "o" ? "bg-gold-500" : c === "x" ? "bg-brick-500" : c === "." ? "bg-lagoon-500 animate-lumen-breathe" : "border border-ink-300")} />
						))}
					</span>
				)}
			</td>}
			{!tight && <>
			<td className={cn(cell, "hidden font-mono tabular-nums text-ink-800 sm:table-cell")} title={r.best}><span className="line-clamp-2 break-words">{r.best}</span></td>
			<td className={cn(cell, "hidden whitespace-nowrap text-ink-600 lg:table-cell")}>{r.when}</td>
			</>}
			{extra.map((x) => <td key={x.metric} className={cn(cell, "hidden truncate font-mono tabular-nums text-ink-800 lg:table-cell")} title={x.text}>{x.text}</td>)}
		</tr>
	);
}

