// How a workflow canvas frames its graph (WorkflowCanvas frameGraph). Pure, so it is tested (canvas-frame.test.ts).

/** Below this a step's words can't be read: a wider graph holds this zoom and pans. */
export const READABLE_ZOOM = 0.75;
/** Height of the zoom pill (CanvasControls, bottom-left) plus its margin, kept clear under a top-down graph. */
export const CONTROLS_ROOM = 56;
/** Where a top-down graph's top sits. */
export const TOP_PIN = 44;

/**
 * The zoom for a top-down graph of `b` in a `W`×`H` pane: the zoom that fits its width (1 at most, never under 0.6),
 * and smaller still when that lets the whole graph end above `bottom` (the zoom pill) while staying readable; past
 * that the graph pans. 2026-12-20: the pill covered the onboarding chains' last stage (Analyze) at 1500 and 390 px.
 */
export function verticalZoom(W: number, H: number, b: { width: number; height: number }, bottom: number): number {
	const z = Math.max(0.6, Math.min(1, (W - 32) / Math.max(1, b.width)));
	const zH = (H - TOP_PIN - bottom) / Math.max(1, b.height);
	return zH < z && zH >= READABLE_ZOOM ? zH : z;
}

/** The pane height a top-down graph of `contentH` (at zoom 1) needs to show whole, clear of the zoom pill. */
export function verticalPaneHeight(contentH: number, bottom: number): number {
	return Math.ceil(TOP_PIN + contentH + bottom);
}
