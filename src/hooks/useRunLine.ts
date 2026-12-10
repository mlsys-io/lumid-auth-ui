import { useEffect, useState } from "react";
import { me } from "@/api/me";
import { itemsOfWorkflow, type MyServiceItem } from "@/lib/service-line";

/** A workflow's measurements waiting or running in a service line, read every
 *  10 s while `active` (a run of it is in flight). [] when there are none, or
 *  when the list can't be read — a missing source is left out, never faked. */
export function useRunLine(app: string, workflow: string, active: boolean): MyServiceItem[] {
	const [items, setItems] = useState<MyServiceItem[]>([]);
	useEffect(() => {
		if (!active) { setItems([]); return; }
		let live = true;
		const read = () => me.servicesMine()
			.then((r) => { if (live) setItems(itemsOfWorkflow(r.items ?? [], app, workflow)); })
			.catch(() => { if (live) setItems([]); });
		void read();
		const t = window.setInterval(read, 10_000);
		return () => { live = false; window.clearInterval(t); };
	}, [app, workflow, active]);
	return items;
}
