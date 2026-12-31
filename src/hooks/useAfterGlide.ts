import { useEffect, useState } from "react";

/** True once `ms` have passed since `key` last changed (mount included). A map panel opens while the camera glides to
 *  the node; mounting its heaviest part (the 3D goal plot, the runs list) in the same frames dropped the glide to a
 *  stutter (2026-12-17, My Serving Lab: one 67-100 ms frame at full speed, 250-300 ms at 4x CPU). Those parts wait
 *  for the glide to end and hold their place meanwhile. Reduced motion: no wait, there is no glide to protect. */
export function useAfterGlide(key: string, ms = 650): boolean {
	const [done, setDone] = useState<string | null>(null);
	useEffect(() => {
		let reduced = false;
		try { reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { /* no matchMedia */ }
		if (reduced || ms <= 0) { setDone(key); return; }
		const t = window.setTimeout(() => setDone(key), ms);
		return () => window.clearTimeout(t);
	}, [key, ms]);
	return done === key;
}
