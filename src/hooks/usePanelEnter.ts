// usePanelEnter — a map side panel slides in when it OPENS, not every time it
// swaps for another (2026-12-09, operator: "the experiment panel also flickers
// when selecting the node"). Picking another node replaced the panel, and the
// new one replayed the 240 ms fade from opacity 0 over the old one's place.
//
// A panel that renders while another is still mounted is a swap: it appears at
// once. Counted at module level so every map panel (workflow, experiment,
// version) shares it. Returns the class to put on the panel ("" for a swap).
import { useEffect, useState } from "react";

let mounted = 0;

export function usePanelEnter(): string {
	const [cls] = useState(() => (mounted > 0 ? "" : "map-panel-in"));
	useEffect(() => {
		mounted += 1;
		return () => { mounted -= 1; };
	}, []);
	return cls;
}
