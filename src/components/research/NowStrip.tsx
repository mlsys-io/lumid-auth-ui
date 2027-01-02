// NowStrip — the top of an app that tracks work: what needs the person, what is under way, what fails (lib/now-strip).
// An item opens its place on the graph. With nothing to say it is one calm line.

import { useState } from "react";
import { AlertTriangle, CheckCircle2, CircleDot, Eye, MessageCircleQuestion } from "lucide-react";
import type { AppWords } from "@/lib/app-labels";
import type { NowGroup, NowKey } from "@/lib/now-strip";
import { cn } from "@/lib/utils";

const LOOK: Record<NowKey, { Icon: typeof Eye; tone: string }> = {
	review: { Icon: Eye, tone: "text-ember-700" }, input: { Icon: MessageCircleQuestion, tone: "text-ember-700" },
	working: { Icon: CircleDot, tone: "text-lagoon-700" }, failing: { Icon: AlertTriangle, tone: "text-brick-700" },
};
/** Items shown per group before "more": the graph below needs the room. */
const FIRST = 2;

export default function NowStrip({ L, groups, cost, onSelect }: { L: AppWords; groups: NowGroup[]; cost: { text: string; over: boolean } | null; onSelect: (id: string) => void }) {
	const [all, setAll] = useState(false);
	const more = groups.reduce((n, g) => n + Math.max(0, g.items.length - FIRST), 0);
	const spent = cost && <span className={cn("tabular-nums", cost.over ? "font-medium text-brick-700" : "text-ink-600")} data-now-cost>{cost.text}</span>;
	if (!groups.length) {
		return (
			<section aria-label="Now" data-now="calm" className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-0.5 text-caption text-ink-700">
				<span className="inline-flex items-center gap-1.5"><CheckCircle2 aria-hidden className="h-3.5 w-3.5 text-gold-600" />No {L.one("experiment")} needs you, and no {L.one("workflow")} fails.</span>{spent}
			</section>
		);
	}
	return (
		<section aria-label="Now" data-now="busy" className="rounded-xl border border-ink-200 bg-card px-3 py-2 shadow-e1">
			<div className="flex flex-wrap gap-x-5 gap-y-2">
				{groups.map(({ key, title, items }) => {
					const { Icon, tone } = LOOK[key];
					return (
						<div key={key} className="min-w-0 flex-[1_1_20rem]" data-now-group={key}>
							<h3 className={cn("flex items-center gap-1.5 text-micro font-semibold", tone)}><Icon aria-hidden className="h-3.5 w-3.5 flex-shrink-0" />{title}<span className="font-normal tabular-nums">{items.length}</span></h3>
							<ul className={cn("-mx-1.5 mt-0.5", all && "max-h-40 overflow-y-auto")}>
								{(all ? items : items.slice(0, FIRST)).map((i) => (
									<li key={i.select}>
										<button type="button" onClick={() => onSelect(i.select)} title={`${i.label}: ${i.text}`} data-now-item={i.select}
											className="flex w-full items-baseline gap-1.5 rounded-md px-1.5 py-0.5 text-left text-caption hover:bg-ink-50">
											<span className="min-w-0 truncate font-medium text-ink-900">{i.label}</span>
											<span className="max-w-[65%] flex-shrink-0 truncate text-micro text-ink-600">{i.text}</span>
										</button>
									</li>
								))}
							</ul>
						</div>
					);
				})}
			</div>
			{(more > 0 || spent) && (
				<div className="mt-1 flex flex-wrap items-center gap-x-3 text-micro">
					{more > 0 && <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className="font-medium text-ink-700 underline-offset-2 hover:text-ink-900 hover:underline" data-now-more>{all ? "Show fewer" : `Show ${more} more`}</button>}
					{spent}
				</div>
			)}
		</section>
	);
}
