// The services an app can use as steps or measurements (its own modules, then
// other apps' public ones) — one read per app while mounted. A failed read is an
// empty list: callers then show steps by their ids, never a guess.
import { useEffect, useState } from "react";
import { me } from "@/api/me";
import { measureServices, type MeasureService } from "@/lib/measure-service";

export function useMeasureServices(app: string, enabled = true): MeasureService[] {
	const [services, setServices] = useState<MeasureService[]>([]);
	useEffect(() => {
		if (!enabled) return;
		let live = true;
		me.moduleInstruments(app, { public: true })
			.then((r) => { if (live) setServices(measureServices(app, r.instruments)); })
			.catch(() => { if (live) setServices([]); });
		return () => { live = false; };
	}, [app, enabled]);
	return services;
}
