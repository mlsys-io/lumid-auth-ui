// sbx-usage -- "Who has what" and the old SSH boxes, counted the way the sandbox-server grid counts (operator 2026-12-22:
// "the ui need to align in usage"). Before, Who has what listed sandbox-control boxes while the grid counted sbx
// sandboxes, so a page could show many CPU boxes beside "none running".
//
// One rule everywhere: sbx usage = the roster's live sandboxes (lib/sbx-roster-view sbxRunning) + the whole GB10 / AMD 395
// boxes sbx rents through an old site (sandbox-control rows named "sbx-" + 16 base36, the legacy-site adapter's names).
// Every other sandbox-control box is an OLD SSH box: listed apart, counted apart, never as sbx usage.
// Pure and tested (sbx-usage.test.ts); gpus-tab.tsx and the Sandboxes page only place it.
import type { SbxNode } from "../api/sbxRoster";
import type { RentalRow } from "./gpu-rental";
import { countOf } from "./fleet-view";
import { isSbxBox } from "./legacy-gpu";
import { cardModel, runningWords, sliceCounts, stateWord, type SbxRunning } from "./sbx-roster-view";

/** The names lumid-broker's legacy-site adapter gives the boxes it makes (one rule: legacy-gpu isSbxBox). */
export const isSbxBoxName = (name: string | null | undefined): boolean => isSbxBox(name ?? "");

/** Phases that hold no machine: a box on its way out, or one still waiting in the site's line, is not "running". */
const GONE = new Set(["Terminating", "Succeeded", "Failed", "Queued"]);
export const holdsSomething = (phase: string | null | undefined): boolean => !GONE.has(phase ?? "");

/** sandbox-control's rows, split: sbx's GB10 / AMD 395 boxes vs the old SSH boxes. */
export function splitRentals(rows: RentalRow[]): { sbx: RentalRow[]; old: RentalRow[] } {
	const sbx: RentalRow[] = [], old: RentalRow[] = [];
	for (const r of rows) (isSbxBoxName(r.sandbox) ? sbx : old).push(r);
	return { sbx, old };
}

/** sbx's boxes at old sites that hold a machine now, per site: the `legacy` half of sbxRunning. */
export function legacyBySite(sbxRows: RentalRow[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const r of sbxRows) if (holdsSomething(r.phase)) out[r.site] = (out[r.site] ?? 0) + 1;
	return out;
}

/** What an old site's whole machine is called (the sbx product a renter picked). */
export function wholeMachineWord(site: string): string {
	return site === "amd" ? "Whole AMD 395" : "Whole GB10";
}

export interface UsageRow {
	key: string;
	site: string;
	/** The server (roster host) or machine (old site). */
	machine: string | null;
	/** Who holds it; null = the roster names no one (it carries counts, never owners). */
	who: string | null;
	email: string | null;
	/** The sandbox name, or "3 sandboxes" for a roster server. */
	sandbox: string;
	kind: "CPU" | "GPU" | "Whole GB10" | "Whole AMD 395";
	what: string;
	state: string;
	/** GPU use over the last hour in words (an old-site box), else "—". */
	use: string;
	useWarn: boolean;
	/** Epoch ms; null when nobody said. */
	due: number | null;
	/** How many sbx sandboxes this row stands for (the header adds these up). */
	count: number;
	source: "roster" | "legacy";
}

/** "Who has what": one row per roster server with sandboxes on it (the same live count its grid tile shows), then one row
 *  per GB10 / AMD 395 box sbx rents through an old site (owner known: the site records who it runs it for). */
export function whoHasWhatRows(nodes: SbxNode[] | null, sbxRows: RentalRow[], models?: Map<string, string>): UsageRow[] {
	const out: UsageRow[] = [];
	for (const n of nodes ?? []) {
		if (n.liveSandboxes <= 0) continue;
		const host = n.host || n.hostname;
		const gb = (mib: number) => Math.round(mib / 1024);
		let what = `${n.vcpuUsed} vCPU · ${gb(n.memMibUsed)} GB in use`;
		if (n.gpu) {
			const { total, free } = sliceCounts(n);
			what = `${cardModel(n, models?.get(host.toLowerCase()) ?? "")} · ${Math.max(total - free, 0)} of ${countOf(total, "slice")} in use · ${what}`;
		}
		out.push({
			key: `roster/${n.supplier || n.site}/${host}`, site: n.site, machine: host, who: null, email: null,
			sandbox: countOf(n.liveSandboxes, "sandbox", "sandboxes"), kind: n.gpu ? "GPU" : "CPU", what,
			state: n.state === "active" ? "Running" : `Running · server ${stateWord(n.state).word}`, use: "—", useWarn: false, due: null, count: n.liveSandboxes, source: "roster",
		});
	}
	for (const r of sbxRows) {
		out.push({
			key: `legacy/${r.key}`, site: r.site, machine: r.machine, who: r.user, email: r.email, sandbox: r.sandbox,
			kind: r.site === "amd" ? "Whole AMD 395" : "Whole GB10", what: r.what, state: r.phase, use: r.use, useWarn: r.useWarn, due: r.due,
			count: holdsSomething(r.phase) ? 1 : 0, source: "legacy",
		});
	}
	return out;
}

/** The header beside "Who has what": the SAME total as the grid's summary line and the site legend. */
export function whoHasWhatTitle(running: SbxRunning | null): string {
	if (!running) return "sbx roster unavailable: running sbx sandboxes are counted for admins";
	const parts = [running.cpu ? `${running.cpu} CPU` : "", running.gpu ? `${running.gpu} GPU` : "",
		running.legacy ? `${running.legacy} whole GB10 / AMD 395` : ""].filter(Boolean);
	return `${runningWords(running.total)}${parts.length > 1 ? ` (${parts.join(" · ")})` : ""}`;
}

/** The breakdown under a running total: "3 CPU · 1 GPU · 2 whole GB10 / AMD 395" (whole machines only when any). */
export function runningParts(r: SbxRunning): string {
	return [`${r.cpu} CPU`, `${r.gpu} GPU`, r.legacy ? `${r.legacy} whole GB10 / AMD 395` : ""].filter(Boolean).join(" · ");
}

/** The heading of the apart list. */
export function oldBoxesTitle(n: number): string {
	return `Old SSH boxes (being retired) — ${n}`;
}

/** The line under it: what the list is and is not. `admin` = the list carries CPU boxes too. */
export function oldBoxesNote(admin: boolean): string {
	return "sandbox-control boxes at home, office and NUS. Not counted as sbx usage; no new ones are made, and each ends at its expiry." +
		(admin ? "" : " GPU boxes only: CPU boxes are listed to admins.");
}
