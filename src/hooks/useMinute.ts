// useMinute — the time, renewed once a minute while something on the page says how long ago it was.

import { useEffect, useState } from "react";

export function useMinute(on: boolean): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!on) return;
		setNow(Date.now());
		const t = window.setInterval(() => setNow(Date.now()), 60_000);
		return () => window.clearInterval(t);
	}, [on]);
	return now;
}
