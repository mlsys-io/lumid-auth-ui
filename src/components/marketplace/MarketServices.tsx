// What a Marketplace app offers and uses, and the install dialog's setup of
// the services it uses (Phase 3 of services, 2026-12-10). Read once, lazily,
// when the app's page opens — never per card (a long list would fire one
// request a card). Words: lib/marketplace-services.ts.

import { useEffect, useState } from "react";
import { me } from "@/api/me";
import { Field, fieldCls } from "@/components/ui/form-dialog";
import type { SetupField } from "@/lib/app-services";
import {
	installFields, installHint, offersLine, usesLine, useQuotaWords, useTitle,
	type MarketServices, type MarketUse,
} from "@/lib/marketplace-services";
import type { ServiceSummary } from "@/lib/service-line";

/** The app's offers and uses, plus the catalog rows (for your quota). null while
 *  loading or when identity can't say; a failed read draws nothing. */
export function useMarketServices(slug: string | null, withCatalog: boolean): { data: MarketServices | null; catalog: ServiceSummary[] | null } {
	const [data, setData] = useState<MarketServices | null>(null);
	const [catalog, setCatalog] = useState<ServiceSummary[] | null>(null);
	useEffect(() => {
		setData(null);
		if (!slug) return;
		let live = true;
		me.marketplaceServices(slug)
			.then((d) => { if (live) setData({ offers: d?.offers ?? [], uses: d?.uses ?? [] }); })
			.catch(() => { if (live) setData(null); });
		return () => { live = false; };
	}, [slug]);
	const wantCatalog = withCatalog && !!data?.uses.some((u) => u.service_id);
	useEffect(() => {
		if (!wantCatalog) return;
		let live = true;
		me.services().then((r) => { if (live) setCatalog(r.apps ?? []); }).catch(() => { if (live) setCatalog(null); });
		return () => { live = false; };
	}, [wantCatalog]);
	return { data, catalog };
}

/** "Offers: …" and "Uses: …", one line each; nothing when both are empty. */
export function MarketServicesLines({ data }: { data: MarketServices | null }) {
	const offers = offersLine(data?.offers);
	const uses = usesLine(data?.uses);
	if (!offers && !uses) return null;
	return (
		<div className="space-y-0.5 text-caption text-ink-700" data-market-services>
			{offers && <p data-offers>{offers}</p>}
			{uses && <p data-uses>{uses}</p>}
		</div>
	);
}

/** The setups of the services the app uses, as fields: what the app sets
 *  filled in, the service's defaults as hints (blank = the default applies),
 *  and your quota on each. */
export function InstallServiceSetups({ uses, catalog, fields, onChange }: {
	uses: MarketUse[];
	catalog: ServiceSummary[] | null;
	fields: Record<string, SetupField[]>;
	onChange: (alias: string, name: string, text: string) => void;
}) {
	if (!uses.length) return null;
	return (
		<div className="rounded-lg border border-ink-200 p-3.5 space-y-3" data-install-services>
			<div className="text-caption font-medium text-ink-700">Services it uses</div>
			{uses.map((u) => {
				const fs = fields[u.alias] ?? [];
				const quota = useQuotaWords(u, catalog);
				return (
					<div key={u.alias} className="space-y-2" data-install-service={u.alias}>
						<div>
							<div className="text-meta font-medium text-ink-900">{useTitle(u)}</div>
							{quota && <div className="text-micro text-ink-600" data-quota>{quota}</div>}
						</div>
						{fs.length === 0 ? (
							<p className="text-micro text-ink-600">Nothing to set up.</p>
						) : fs.map((f) => {
							const id = `svc-${u.alias}-${f.name}`;
							const def = u.default_setup?.[f.name];
							const placeholder = def === undefined ? undefined : typeof def === "string" ? def : JSON.stringify(def);
							return (
								<Field key={f.name} label={f.label} htmlFor={id} hint={installHint(u, f.name)}>
									{f.json ? (
										<textarea id={id} rows={3} value={f.text} placeholder={placeholder}
											onChange={(e) => onChange(u.alias, f.name, e.target.value)} className={`${fieldCls} font-mono text-caption`} />
									) : (
										<input id={id} type="text" value={f.text} placeholder={placeholder}
											onChange={(e) => onChange(u.alias, f.name, e.target.value)} className={fieldCls} />
									)}
								</Field>
							);
						})}
					</div>
				);
			})}
			<p className="text-micro text-ink-600">Blank keeps what the app sets, else the service&apos;s default. Only what you change is sent with the install.</p>
		</div>
	);
}
