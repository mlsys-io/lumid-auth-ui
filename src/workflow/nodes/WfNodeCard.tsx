// WfNodeCard — the node visual language, one component for every dialect.
//
// THREE CHANNELS, NEVER OVERLOADED:
//   type     -> the 3px left accent rail + the tinted icon square
//   status   -> a RING and a dot, never a border or background repaint
//   relation -> nothing here; that is the edge's job
//
// The old canvases each spent the BORDER on a different channel — one on type,
// one on status — so the same card meant different things depending on which
// screen you were looking at. The border is now permanently neutral and the
// two channels are independent, which is what makes a mixed graph readable.
//
// Deliberately NOT React Flow's default look: the stock grey node with a grey
// circle handle is the single most recognisable "someone wired up the demo"
// tell. Everything here is a plain div, because React Flow renders nodes as
// DOM — which is also why framer-motion can animate them at all.

import { memo } from "react";
import { cn } from "@/lib/utils";
import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import { motion } from "framer-motion";
import { Globe } from "lucide-react";
import { iconFor, BADGE_ICON } from "../icons";
import type { WfNode, WfStatus } from "../model";
import { guideStageOf } from "@/lib/guide";
import { ACCENT, STATUS_COLOR, accentOf, withAlpha } from "../theme";

export interface WfCardData extends Record<string, unknown> {
	node: WfNode;
	density: "comfortable" | "compact";
	/**
	 * Which way the graph flows. Handle orientation MUST follow this rather than
	 * the node's family: keying it off the family gave an xpio trigger (family
	 * "io") left/right handles inside a top-to-bottom pipeline, so its edge left
	 * the card sideways and looped back around to the node directly beneath it.
	 */
	direction: "LR" | "TB";
	/** Dim everything that is not the hovered/selected neighbourhood. */
	dimmed?: boolean;
	interactive?: boolean;
	/** A run is on the canvas and this step hasn't been reached: shown dimmed. */
	notReached?: boolean;
	/** The last step (nothing reads its output): offer "+" to add the next one. */
	onAppend?: (nodeId: string) => void;
	/** Card width when the layout used another than the density's (a tight Studio DAG). */
	width?: number;
	/** Title and line wrap to two lines instead of truncating. */
	wrap?: boolean;
	/** An optional part of a Studio workflow (Data, Inputs, the measurement): a slim pill, not a step card. */
	pill?: boolean;
}

export const CARD_SIZE = {
	comfortable: { w: 224, minH: 64 },
	compact: { w: 168, minH: 44 },
};

// Direction B "Instrumented" (2026-11-30, operator picked it from n8n / Dify /
// Rivet / ComfyUI research): a type TILE (no rail — one type cue, not two),
// the step's key setting, a footer that says how it ran ("✓ Done · 1.2s") and
// what it gave ("→ …"); a lagoon ring circles a running step; steps a run
// hasn't reached are dimmed; "+" after the last step adds the next.
const STATUS_WORDS: Partial<Record<WfStatus, { icon: string; word: string; cls: string }>> = {
	running: { icon: "◌", word: "Running", cls: "text-lagoon-700" },
	succeeded: { icon: "✓", word: "Done", cls: "text-gold-700" },
	failed: { icon: "✕", word: "Failed", cls: "text-brick-700" },
	skipped: { icon: "–", word: "Skipped", cls: "text-ink-600" },
};

/** A subtitle that is an identifier reads better in mono; prose does not. */
function isIdentifier(s: string): boolean {
	if (!s) return false;
	if (/\s/.test(s.trim())) return false;
	return /[/_.:-]/.test(s) || /^[A-Za-z0-9._/-]+$/.test(s);
}

function statusRingStyle(status: WfStatus | undefined, selected: boolean): React.CSSProperties {
	// Rings are composed as box-shadows so status and selection can coexist
	// without one clobbering the other's Tailwind ring utility.
	const rings: string[] = [];
	switch (status) {
		case "running":
			rings.push(`0 0 0 2px ${STATUS_COLOR.running}`, `0 0 0 6px ${withAlpha(STATUS_COLOR.running, 0.13)}`);
			break;
		case "succeeded":
			rings.push(`0 0 0 1px ${STATUS_COLOR.succeeded}`);
			break;
		case "failed":
			rings.push(`0 0 0 2px ${STATUS_COLOR.failed}`);
			break;
		default:
			break;
	}
	// Selection is gold and OFFSET, so it never reads as a status ring.
	if (selected) rings.push("0 0 0 2px white", `0 0 0 4px ${STATUS_COLOR.succeeded}`);
	rings.push("0 1px 2px rgba(15, 23, 42, 0.04)");
	return { boxShadow: rings.join(", ") };
}

function WfNodeCardImpl({ data, selected, isConnectable }: NodeProps<Node<WfCardData>>) {
	const { node, density, dimmed, interactive, direction, notReached, onAppend, wrap } = data;
	// A dashed placeholder ("Add a step", "Measure each run"): where something goes, not a step.
	const placeholder = (node.params as Record<string, unknown>)?.placeholder === true;
	const clamp2: React.CSSProperties = { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" };
	const web = node.kind.family === "io" && typeof (node.params as Record<string, unknown>)?.address === "string";
	const Icon = web ? Globe : iconFor(node.kind);
	const accent = ACCENT[accentOf(node.kind)];
	const size = CARD_SIZE[density];
	const status = node.status;
	const compact = density === "compact";
	const stageId = guideStageOf(node.id);

	if (data.pill) return <WfPill data={data} selected={!!selected} isConnectable={isConnectable} Icon={Icon} accent={accent} />;

	const detail = node.run?.error ? node.run.error.split("\n")[0] : node.run?.summary;
	const worker = node.badges?.find((b) => b.kind === "worker");
	const marks = node.badges?.filter((b) => b.kind !== "worker") ?? [];

	return (
		<motion.div
			// Enter animation only — position is React Flow's job, so there is no
			// `layout` prop here to fight it.
			initial={{ opacity: 0, scale: 0.96 }}
			animate={{ opacity: dimmed ? 0.3 : notReached ? 0.55 : 1, scale: 1 }}
			transition={{ duration: 0.18, ease: "easeOut" }}
			className={[
				"group relative flex flex-col rounded-xl border text-left",
				placeholder ? "border-dashed border-ink-300 bg-ink-50/60" : "bg-card",
				status === "failed" ? "border-brick-300" : placeholder ? "" : "border-ink-200",
				"transition-[transform,box-shadow] duration-[120ms]",
				interactive ? "hover:-translate-y-px hover:shadow-md cursor-pointer" : "",
				status === "skipped" ? "opacity-55 grayscale" : "",
			].join(" ")}
			style={{ width: data.width ?? size.w, minHeight: size.minH, ...statusRingStyle(status, !!selected) }}
			data-pick-kind="workflow-node"
			// A step or chain stage is what a guide step means by "the stage", and `show.stage` names one by its id
			// (onboarding v0.2 anchors; lib/guide guideStageOf). Data, Inputs and placeholders are not stages.
			data-guide={!placeholder && stageId ? "workflow.stage" : undefined}
			data-guide-stage={!placeholder && stageId ? stageId : undefined}
			data-guide-stage-title={!placeholder && stageId ? node.label : undefined}
			data-pick-id={node.label}
			title={node.label}
		>
			{status === "running" && <span aria-hidden className="wf-running-ring" />}

			{/* Handles are invisible until the node is hovered: a canvas peppered
			    with grey dots looks unfinished, and in view mode they do nothing. */}
			{/*
			  isConnectable MUST be forwarded. React Flow hands it to the custom
			  node and expects the node to pass it on; a Handle that does not
			  receive it defaults to connectable, so xpio — whose contract has no
			  drawable edge at all — was offering drag handles it would then
			  refuse. That is the exact "scissors the contract forbids" failure
			  the adapter comment warns about, arriving through the renderer.
			*/}
			{node.inputs.length > 0 && (
				<Handle
					type="target"
					isConnectable={isConnectable}
					position={direction === "TB" ? Position.Top : Position.Left}
					className="!h-2 !w-2 !rounded-[3px] !border-2 !border-ink-300 !bg-card !opacity-0 transition-opacity group-hover:!opacity-100"
				/>
			)}
			{node.outputs.length > 0 && (
				<Handle
					type="source"
					isConnectable={isConnectable}
					position={direction === "TB" ? Position.Bottom : Position.Right}
					className="!h-2 !w-2 !rounded-[3px] !border-2 !border-ink-300 !bg-card !opacity-0 transition-opacity group-hover:!opacity-100"
				/>
			)}

			<div className={compact ? cn("flex gap-2 pl-2.5 pr-2.5", wrap ? "items-start pt-2 pb-1" : "items-center py-1.5") : "flex items-center gap-2.5 px-3 pt-2.5"}>
				<span
					aria-hidden
					data-type-tile
					className={compact ? "flex h-[22px] w-[22px] flex-shrink-0 items-center justify-center rounded-md" : "flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg"}
					style={{ background: withAlpha(accent, 0.12), color: accent }}
				>
					<Icon size={compact ? 14 : 15} strokeWidth={2} />
				</span>
				<span className={cn("min-w-0 flex-1 text-meta font-semibold", placeholder ? "text-ink-700" : "text-ink-900", wrap ? "leading-snug" : "truncate")}
					style={wrap ? clamp2 : undefined} data-node-title>{node.label}</span>
				{marks.map((b) => {
					const BIcon = BADGE_ICON[b.kind];
					// A badge whose label carries a VALUE (a GPU request, a dataset)
					// must show that value. Rendering it as a bare icon threw the
					// information away: the icon's only label was the generic
					// "requested hardware", so `RTX 5080x2` appeared nowhere at all.
					// Badges whose label merely repeats their kind stay icon-only.
					// Coerce: a badge built from spec data can carry a non-string (an
					// array of experiments, a number). One bad label must not take
					// the whole route down with it.
					const label = b.label == null ? "" : String(b.label);
					const carriesValue = label !== "" && label.toLowerCase() !== b.kind;
					if (!BIcon) return null;
					// The measurement badge has its own line under the name (below).
					if (b.kind === "measurement") return null;
					return (
						<span
							key={b.kind}
							title={b.title ? `${b.title}: ${label}` : label}
							className="flex min-w-0 flex-shrink-0 items-center gap-0.5 text-ink-600"
						>
							<BIcon size={12} aria-label={b.title ?? b.kind} />
							{carriesValue && !compact && (
								<span className="max-w-[72px] truncate font-mono text-nano leading-none">{label}</span>
							)}
						</span>
					);
				})}
				{compact && status && status !== "pending" && (
					<span
						title={status}
						className={`h-2 w-2 flex-shrink-0 rounded-full ${status === "running" ? "animate-pulse" : ""}`}
						style={{ background: STATUS_COLOR[status] }}
					/>
				)}
			</div>

			{/* A measurement stage says so in words, at every density: it is what tells a newcomer that a separate
			    grader, not the work itself, produced the score. On its own line, under the name, so the name always
			    shows in full (2026-12-20, newcomer pass: beside it, "Analyze" was cut to "An…"). */}
			{(() => {
				const m = marks.find((b) => b.kind === "measurement");
				const MIcon = m && BADGE_ICON.measurement;
				if (!m || !MIcon) return null;
				return (
					<div className={compact ? (wrap ? "-mt-0.5 pb-1 pl-10 pr-2.5" : "-mt-1 px-2.5 pb-1 pl-[2.6rem]") : "-mt-0.5 px-3 pb-1 pl-[3.25rem]"}>
						<span title={m.title ?? (m.label == null ? "" : String(m.label))} data-badge="measurement"
							className="inline-flex items-center gap-0.5 rounded-full border border-ink-200 bg-ink-50 px-1.5 py-px text-nano leading-none text-ink-700">
							<MIcon size={11} aria-hidden />
							<span>measurement</span>
						</span>
					</div>
				);
			})()}

			{/* A Studio workflow DAG's nodes keep their one line when compact: it is what they are set to. */}
			{(!compact || node.kind.family === "lumid") && node.subtitle && (
				<div className={compact ? (wrap ? "pb-2 pl-10 pr-2.5" : "-mt-1 px-2.5 pb-1.5 pl-[2.6rem]") : "px-3 pb-2 pl-[3.25rem] -mt-0.5"}>
					<span
						className={`block text-micro leading-snug text-ink-600 ${wrap ? "" : "truncate"} ${isIdentifier(node.subtitle) ? "font-mono" : ""}`}
						style={wrap ? clamp2 : undefined}
						title={node.subtitle}
					>
						{node.subtitle}
					</span>
				</div>
			)}

			{/* How it ran, in words — never colour alone. */}
			{!compact && status && STATUS_WORDS[status] && (
				<div className={`flex items-center gap-1.5 border-t border-ink-100 px-3 py-1 text-nano font-medium ${STATUS_WORDS[status]!.cls}`} data-step-status={status}>
					<span aria-hidden>{STATUS_WORDS[status]!.icon}</span>
					<span>{STATUS_WORDS[status]!.word}</span>
					{node.run?.duration_s !== undefined && (
						<span className="font-mono tabular-nums text-ink-600">· {node.run.duration_s.toFixed(1)}s</span>
					)}
				</div>
			)}

			{/* What it gave, AS TEXT on the card, so a finished pipeline reads
			    without clicking each box. Error wins over summary. */}
			{!compact && detail && (
				<div
					className={`border-t border-ink-100 px-3 py-1.5 text-nano leading-snug ${node.run?.error ? "text-brick-700" : "text-ink-800"}`}
					style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
					title={detail}
					data-step-output
				>
					{node.run?.error ? "" : "→ "}{detail}
				</div>
			)}

			{!compact && worker && (
				<div className="flex items-center gap-1 px-3 pb-2 pl-3.5">
					<span className="rounded bg-ink-900 px-1 py-0.5 font-mono text-nano text-white" title={worker.title}>
						{worker.label}
					</span>
				</div>
			)}
			{/* Last in the card, so its text reads after the step's name. */}
			{onAppend && interactive && (!compact || node.kind.family === "lumid") && (
				<button type="button" data-append-step
					onClick={(e) => { e.stopPropagation(); onAppend(node.id); }}
					title={`Add a step after ${node.label}`} aria-label={`Add a step after ${node.label}`}
					className={cn("nodrag absolute z-10 flex h-5 w-5 items-center justify-center rounded-full border border-ink-300 bg-card text-micro leading-none text-ink-600 shadow-e1 transition-colors hover:border-gold-500 hover:text-gold-700",
						// Top-to-bottom: the bottom-right corner, clear of the centred handle a link is dragged from.
						direction === "TB" ? "-bottom-2.5 right-2" : "-right-7 top-1/2 -translate-y-1/2")}>
					+
				</button>
			)}
		</motion.div>
	);
}

/** An optional part of the workflow: a pill tinted by its role — dashed while
 *  it's empty (a placeholder, or "none"), solid once it says something. */
function WfPill({ data, selected, isConnectable, Icon, accent }: {
	data: WfCardData; selected: boolean; isConnectable: boolean; Icon: React.ComponentType<{ size?: number; strokeWidth?: number }>; accent: string;
}) {
	const { node, direction, interactive } = data;
	const empty = (node.params as Record<string, unknown>)?.placeholder === true || (node.params as Record<string, unknown>)?.empty === true;
	const status = node.status;
	const handle = "!h-2 !w-2 !rounded-[3px] !border-2 !border-ink-300 !bg-card !opacity-0";
	return (
		<motion.div
			initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.18, ease: "easeOut" }}
			className={cn("group relative flex items-center gap-2 rounded-full border py-1.5 pl-1.5 pr-3.5 text-left transition-[transform,box-shadow] duration-[120ms]",
				empty ? "border-dashed border-ink-300 bg-card" : "border-transparent",
				interactive ? "cursor-pointer hover:-translate-y-px hover:shadow-md" : "")}
			style={{ width: data.width, minHeight: 44, ...(empty ? {} : { background: withAlpha(accent, 0.09) }), ...statusRingStyle(status, selected) }}
			data-pick-kind="workflow-node" data-pick-id={node.label} data-pill={empty ? "empty" : "set"}
			data-guide={!empty && guideStageOf(node.id) ? "workflow.stage" : undefined}
			data-guide-stage={!empty ? guideStageOf(node.id) ?? undefined : undefined}
			data-guide-stage-title={!empty && guideStageOf(node.id) ? node.label : undefined} title={node.subtitle ? `${node.label} — ${node.subtitle}` : node.label}
		>
			{node.inputs.length > 0 && <Handle type="target" isConnectable={isConnectable} position={direction === "TB" ? Position.Top : Position.Left} className={handle} />}
			{node.outputs.length > 0 && <Handle type="source" isConnectable={isConnectable} position={direction === "TB" ? Position.Bottom : Position.Right} className={handle} />}
			<span aria-hidden className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full"
				style={{ background: empty ? "transparent" : withAlpha(accent, 0.16), color: empty ? undefined : accent }}>
				<span className={empty ? "text-ink-600" : ""}><Icon size={14} strokeWidth={2} /></span>
			</span>
			<span className="min-w-0 flex-1 leading-tight">
				<span className={cn("block truncate text-caption font-semibold", empty ? "text-ink-700" : "text-ink-900")}>{node.label}</span>
				{node.subtitle && <span className="block truncate text-nano text-ink-600">{node.subtitle}</span>}
			</span>
			{status && status !== "pending" && status !== "declared" && (
				<span title={status} className="h-2 w-2 flex-shrink-0 rounded-full" style={{ background: STATUS_COLOR[status] }} />
			)}
		</motion.div>
	);
}

export const WfNodeCard = memo(WfNodeCardImpl);
