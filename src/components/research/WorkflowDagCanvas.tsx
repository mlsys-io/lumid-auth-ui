// WorkflowDagCanvas — a Studio workflow drawn whole (lib/workflow-dag): Data and
// Inputs → its steps → the measurement. Lazy (xyflow lives in the canvas chunk).
// Click a node to pick it; click the empty canvas to pick nothing (the workflow).
import WorkflowCanvas from "@/workflow/WorkflowCanvas";
import type { WfOverlay, WorkflowGraph } from "@/workflow/model";

export default function WorkflowDagCanvas({ graph, selection, onSelect, height = "100%", className, compact, overlay, focusDim }: {
	graph: WorkflowGraph; selection?: string | null; onSelect?: (id: string | null) => void;
	height?: number | string; className?: string; compact?: boolean; overlay?: WfOverlay; focusDim?: boolean;
}) {
	return (
		<WorkflowCanvas graph={graph} mode={onSelect ? "view" : "showcase"} selection={selection ?? null} onSelectionChange={onSelect}
			height={height} density={compact ? "compact" : "comfortable"} overlay={overlay} focusDim={focusDim} toggleSelect={focusDim !== false}
			chrome={{ minimap: false, controls: !!onSelect, background: true, diagnostics: false }}
			className={className ?? "h-full bg-card"} />
	);
}
