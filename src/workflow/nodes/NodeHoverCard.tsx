// NodeHoverCard — what a workflow node is, while the mouse is over it (2026-12-13, operator: "the workflow dag need
// to show something when mouse hover over nodes"). Words come from lib/workflow-dag `nodeHover`: the panel's builder
// writes them per node (a step's reads, settings and parents; inputs with values; what a measurement reports), any
// other node shows its label, kind and whole subtitle. Portaled to the page, so a clipped canvas box (the workflow
// panel's) can't cut it; placed beside the node where there is room, else under it.
import { createPortal } from "react-dom";
import type { WfNode } from "@/workflow/model";
import { nodeHover } from "@/lib/workflow-dag";

export interface HoverAt { node: WfNode; rect: DOMRect }

const CARD_W = 256;
const MAX_LINES = 8;

export function NodeHoverCard({ at }: { at: HoverAt }) {
	const h = nodeHover(at.node);
	if (!h || typeof document === "undefined") return null;
	const { rect } = at, vw = window.innerWidth, vh = window.innerHeight, gap = 8;
	const side = vw - rect.right >= CARD_W + gap + 8 ? "right" : rect.left >= CARD_W + gap + 8 ? "left" : "below";
	const left = side === "right" ? rect.right + gap : side === "left" ? rect.left - gap - CARD_W : Math.max(8, Math.min(vw - CARD_W - 8, rect.left));
	// A node in the lower half grows its card upward (its bottom at the node's), so a tall card stays on screen.
	const low = rect.top + rect.height / 2 > vh / 2;
	const vert = side === "below"
		? (low ? { bottom: Math.max(8, vh - rect.top + gap) } : { top: Math.min(vh - 8, rect.bottom + gap) })
		: (low ? { bottom: Math.max(8, vh - rect.bottom) } : { top: Math.max(8, rect.top) });
	const lines = h.lines.length > MAX_LINES ? [...h.lines.slice(0, MAX_LINES - 1), ["", `+${h.lines.length - MAX_LINES + 1} more`] as [string, string]] : h.lines;
	return createPortal(
		<div role="tooltip" className="pointer-events-none fixed z-[95] rounded-md border border-ink-200 bg-card px-2.5 py-2 text-micro text-ink-800 shadow-e2"
			style={{ left, ...vert, width: CARD_W, maxHeight: "70vh", overflow: "hidden" }} data-node-hover={at.node.id}>
			<p className="text-caption font-medium text-ink-900">{h.title}</p>
			<p className="eyebrow mt-0.5 text-ink-600">{h.kind}</p>
			{lines.length > 0 && (
				<dl className="mt-1.5 space-y-1">
					{lines.map(([k, v], i) => k
						? <div key={i} className="flex gap-1.5"><dt className="flex-shrink-0 text-ink-600">{k}</dt><dd className="min-w-0 break-words text-ink-900">{v}</dd></div>
						: <div key={i} className="break-words text-ink-800">{v}</div>)}
				</dl>
			)}
		</div>,
		document.body,
	);
}
