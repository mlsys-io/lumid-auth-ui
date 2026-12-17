import { useLayoutEffect, useState, type MutableRefObject, type RefObject } from "react";
import { placeTip } from "@/lib/goal-landscape";

/** `frac` may be a ref a chart sets while it renders, for a chart that must call this above an early return.
 *  The `left` (px, inside `wrapRef`) of a hover card that follows a chart's crosshair at `frac` of the svg's width.
 *  It flips to the crosshair's other side and is clamped inside the wrapper, from the card's measured width. A card
 *  hung past the wrapper's edge made its scroll parent grow a horizontal scrollbar for as long as the pointer was
 *  over the middle of the chart: the bar popped in and out as the pointer crossed (2026-12-17, operator: "How it
 *  evolved, and what it cost … when mouse hover, the panel flicker"). `null` until measured: render it hidden. */
export function useTipLeft(active: boolean, frac: number | MutableRefObject<number>, wrapRef: RefObject<HTMLElement | null>, svgRef: RefObject<SVGSVGElement | null>, tipRef: RefObject<HTMLElement | null>): number | null {
	const [left, setLeft] = useState<number | null>(null);
	useLayoutEffect(() => {
		const wrap = wrapRef.current, svg = svgRef.current, tip = tipRef.current;
		if (!active || !wrap || !svg || !tip) { setLeft((l) => (l == null ? l : null)); return; }
		const at = (typeof frac === "number" ? frac : frac.current) * svg.getBoundingClientRect().width;
		const next = placeTip({ x: at, y: 0 }, { w: wrap.getBoundingClientRect().width, h: 1e9 }, { w: tip.offsetWidth, h: 0 }, 6).left;
		setLeft((l) => (l != null && Math.abs(l - next) < 0.5 ? l : next));
	});
	return left;
}
