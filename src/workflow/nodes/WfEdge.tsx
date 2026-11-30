// WfEdge — a soft curve between steps, with "+" at its middle to insert a step
// there (edit mode). Direction B "Instrumented" (2026-11-30): Dify / n8n put the
// add-step affordance where the step goes, not in a toolbar menu.

import { memo } from "react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from "@xyflow/react";

export interface WfEdgeData extends Record<string, unknown> {
	/** Offer "+" to insert a step on this edge. */
	onInsert?: (edgeId: string) => void;
	sourceLabel?: string;
	targetLabel?: string;
}

function WfEdgeImpl({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, style, markerEnd, data, label }: EdgeProps<Edge<WfEdgeData>>) {
	const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: 0.3 });
	const onInsert = data?.onInsert;
	return (
		<>
			<BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />
			{(onInsert || label) && (
				<EdgeLabelRenderer>
					<div className="nodrag nopan pointer-events-auto absolute flex items-center gap-1" style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, zIndex: 1000, pointerEvents: "all" }}>
						{label && <span data-edge-label className="rounded bg-card/90 px-1 text-nano text-ink-600">{label}</span>}
						{onInsert && (
							<button type="button" data-insert-step onClick={(e) => { e.stopPropagation(); onInsert(id); }}
								title={`Insert a step between ${data?.sourceLabel ?? "these"} and ${data?.targetLabel ?? "the next"}`}
								aria-label={`Insert a step between ${data?.sourceLabel ?? "these"} and ${data?.targetLabel ?? "the next"}`}
								className="flex h-4 w-4 items-center justify-center rounded-full border border-ink-300 bg-card text-nano leading-none text-ink-600 opacity-60 shadow-e1 transition hover:scale-110 hover:border-gold-500 hover:text-gold-700 hover:opacity-100">
								+
							</button>
						)}
					</div>
				</EdgeLabelRenderer>
			)}
		</>
	);
}

export const WfEdge = memo(WfEdgeImpl);
