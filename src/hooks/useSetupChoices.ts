import { useEffect, useMemo, useState } from "react";
import { me } from "@/api/me";
import { runnableInputs } from "@/components/research/RunWithInputs";
import { chainStages, type SpecWorkflow } from "@/lib/app-spec";
import type { ComputeCapacity } from "@/lib/compute";
import { withFleetValues } from "@/lib/gpu-check";
import { measureServices, type MeasureService } from "@/lib/measure-service";
import { retryRead } from "@/lib/retry-read";
import { setupChoices, type SetupChoice } from "@/lib/setups";

/** What a workflow's settings are called and which values they offer, as New experiment shows them — for Add versions,
 *  so one setting has one name and one list of values in both forms (round 15). null while reading. */
export function useSetupChoices(app: string, wf: SpecWorkflow | null | undefined): SetupChoice[] | null {
	const [inputs, setInputs] = useState<string[] | null>(null);
	const [services, setServices] = useState<MeasureService[] | null>(null);
	const [cap, setCap] = useState<ComputeCapacity[] | null>(null);
	const measured = !!wf?.feedback.some((f) => !!f.module?.trim());
	useEffect(() => {
		if (!wf) return;
		let live = true;
		setInputs(null);
		runnableInputs(app, wf).then((ins) => { if (live) setInputs(ins.map((i) => i.name)); }).catch(() => { if (live) setInputs(Object.keys(wf.inputs)); });
		return () => { live = false; };
	}, [app, wf]);
	useEffect(() => {
		if (!measured) { setServices([]); return; }
		let live = true;
		retryRead(() => me.moduleInstruments(app, { public: true }), () => live).then((r) => { if (live) setServices(measureServices(app, r.instruments)); }).catch(() => { if (live) setServices([]); });
		return () => { live = false; };
	}, [app, measured]);
	useEffect(() => {
		let live = true;
		retryRead(() => me.computeSummary(), () => live).then((r) => { if (live) setCap(r.capacity ?? null); }).catch(() => {});
		return () => { live = false; };
	}, []);
	return useMemo(() => (wf && inputs && services ? withFleetValues(setupChoices(wf.feedback, services, inputs, chainStages(wf.steps)), cap) : null), [wf, inputs, services, cap]);
}
