// WorkflowDagCanvas — a Studio workflow drawn whole (lib/workflow-dag): Data and
// Inputs → its steps → the measurement. Lazy (xyflow lives in the canvas chunk).
// Click a node to pick it; click the empty canvas to pick nothing (the workflow).
import WorkflowCanvas from "@/workflow/WorkflowCanvas";
import type { WfEdit, WfOverlay, WorkflowGraph } from "@/workflow/model";

// With onEdit it is the editor's canvas (2026-12-09, n8n-style): drag from a step's
// bottom handle to another to link them, select a link or a step and press Delete,
// "+" on a link inserts a step there and "+" on a step adds one after it. The canvas
// only reports; VariantSheet applies each edit to the step graph (lib/step-graph).
export default function WorkflowDagCanvas({ graph, selection, onSelect, height = "100%", className, compact, overlay, focusDim, onEdit, onInsertBetween, onAppend }: {
	graph: WorkflowGraph; selection?: string | null; onSelect?: (id: string | null) => void;
	height?: number | string; className?: string; compact?: boolean; overlay?: WfOverlay; focusDim?: boolean;
	onEdit?: (e: WfEdit) => void; onInsertBetween?: (edgeId: string) => void; onAppend?: (nodeId: string) => void;
}) {
	return (
		<WorkflowCanvas graph={graph} mode={onEdit ? "edit" : onSelect ? "view" : "showcase"} selection={selection ?? null} onSelectionChange={onSelect}
			onEdit={onEdit} canConnect={!!onEdit} onInsertBetween={onInsertBetween} onAppend={onAppend}
			height={height} density={compact ? "compact" : "comfortable"} overlay={overlay} focusDim={focusDim} toggleSelect={focusDim !== false}
			chrome={{ minimap: false, controls: !!onSelect, background: true, diagnostics: false }}
			className={className ?? "h-full bg-card"} />
	);
}
