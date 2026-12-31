// ComputePicker — where a workflow's runs go: a site (lib/run-site RUN_SITES)
// and, optionally, how much GPU memory a run needs. Writes the spec's
// `compute: {site, gpu}` shape (lib/app-spec). An empty site means "the app's
// default"; an empty gpu means "no GPU needed".

import { Segmented } from "@/components/ui/segmented";
import { RUN_SITES, isRunSite, runSiteNote } from "@/lib/run-site";

export interface ComputeChoice { site?: string; gpu?: string }

const GPU_SIZES = ["16Gi", "24Gi", "48Gi", "80Gi"];

export function ComputePicker({ value, onChange, inheritedLabel = "App default", auto, onAuto, narrow }: {
	value: ComputeChoice;
	onChange: (next: ComputeChoice) => void;
	/** What "no site chosen" means here, in words. */
	inheritedLabel?: string;
	/** "Auto" GPU, read from the steps (lib/compute-infer): on when set. The caller
	 *  applies the guess; `onAuto(false)` hands the choice back to the person. */
	auto?: { on: boolean; gpu: string; why: string };
	onAuto?: (on: boolean) => void;
	/** In a side panel: drop-downs — a row of 6 segments wrapped every label onto 2-3 lines there. */
	narrow?: boolean;
}) {
	const site = value.site ?? "";
	const gpu = value.gpu ?? "";
	// A site the spec names that this UI doesn't know stays selectable, as written.
	const siteOptions = [
		{ value: "", label: inheritedLabel },
		...RUN_SITES.map((s) => ({ value: s.id as string, label: s.label })),
		...(site && !isRunSite(site) ? [{ value: site, label: site }] : []),
	];
	const gpuOptions = [
		...(auto ? [{ value: "__auto", label: `Auto${auto.on ? (auto.gpu ? ` (${auto.gpu.replace(/Gi$/, " GB")})` : " (no GPU)") : ""}` }] : []),
		{ value: "", label: "No GPU" },
		...GPU_SIZES.map((g) => ({ value: g, label: g.replace(/Gi$/, " GB") })),
		...(gpu && !GPU_SIZES.includes(gpu) ? [{ value: gpu, label: gpu }] : []),
	];
	const set = (patch: ComputeChoice) => {
		const next = { ...value, ...patch };
		onChange(Object.fromEntries(Object.entries(next).filter(([, v]) => v)) as ComputeChoice);
	};
	const onGpu = (v: string) => { if (v === "__auto") { onAuto?.(true); return; } onAuto?.(false); set({ gpu: v || undefined }); };
	const pick = "w-full rounded-lg border border-ink-200 bg-card px-3 py-1.5 text-caption text-ink-900 focus:border-gold-500 focus:outline-none";
	return (
		<div className="space-y-3">
			<div>
				<div className="eyebrow text-ink-600 mb-1.5">Site</div>
				{narrow
					? <select aria-label="Site" value={site} onChange={(e) => set({ site: e.target.value || undefined })} className={pick}>{siteOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
					: <Segmented size="sm" aria-label="Site" options={siteOptions} value={site} onChange={(v) => set({ site: v || undefined })} />}
				<p className="text-caption text-ink-600 mt-1.5">
					{isRunSite(site) ? runSiteNote(site) : site ? "A site this page doesn't know; it is kept as written." : "Runs go wherever the app sends them."}
				</p>
			</div>
			<div>
				<div className="eyebrow text-ink-600 mb-1.5">GPU memory per run</div>
				{narrow
					? <select aria-label="GPU memory" value={auto?.on ? "__auto" : gpu} onChange={(e) => onGpu(e.target.value)} className={pick}>{gpuOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
					: <Segmented size="sm" aria-label="GPU memory" options={gpuOptions} value={auto?.on ? "__auto" : gpu} onChange={onGpu} />}
				<p className="text-caption text-ink-600 mt-1.5">
					{auto?.on
						? (auto.gpu ? `Auto: a GPU with ${auto.gpu.replace(/Gi$/, " GB")} — ${auto.why}. This updates as you add steps.` : "No GPU needed so far. This updates as you add steps.")
						: gpu ? `Each run asks for a GPU with at least ${gpu.replace(/Gi$/, " GB")} of memory.` : "No GPU asked for."}
				</p>
			</div>
		</div>
	);
}

export default ComputePicker;
