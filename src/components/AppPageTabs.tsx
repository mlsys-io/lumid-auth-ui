// AppPageTabs — the app's ONE tab row: Research (the research space, every
// app's first tab) + the app's own pages (`pages` / `ui.nav`, and "Overview"
// for an app that declares a page but no nav). The same row, the same
// style and the same source (the installed app's nav) on the home, on every
// page (?surface=) and above every workflow — so the tabs never change shape
// while you click around (user, 2026-11-26: "some tabs are inconsistent").
// `current`: "research", a surface id ("home" = the app's own home page), or
// null (a workflow — nothing lit, Research leads back).
//
// 2026-12-03 (operator: "the 'Research' navigation links can combine with the
// very top app name, '...' linke"): on the app's own screens the row now lives
// in the top strip, right after the app name and its ⋯ — one line of chrome
// instead of a stranded pill above the page. `inStrip` portals it there (the
// slot is `topstrip-crumb-slot`, painted by TopStatusStrip); with no strip
// (a standalone surface, a phone that folds) it falls back to the inline row,
// which is exactly what it rendered before.

import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { appPages, pageHref, RESEARCH_TAB } from "@/lib/app-pages";
import { guideFallback } from "@/lib/app-docs";
import { usePortalTarget } from "@/hooks/usePortalTarget";
import { cn } from "@/lib/utils";

export default function AppPageTabs({ app, nav, hasSurface = false, current, embedded = true, inStrip = false, className, inlineClassName, stripSpacerClassName }: {
	app: string;
	nav?: Array<{ surface: string; label?: string }>;
	/** The app declares a page of its own (its "Overview" tab even without a nav). */
	hasSurface?: boolean;
	current: string | null;
	embedded?: boolean;
	/** Render in the top strip beside the app name (the workspace's own screens). */
	inStrip?: boolean;
	className?: string;
	/** A wrapper drawn only when the row stays in the page (no strip, or a
	 *  phone) — so a page whose only chrome is this row leaves no empty band
	 *  behind when the row moves up into the strip. */
	inlineClassName?: string;
	/** Drawn in the page while the row is up in the strip — the space the
	 *  inline band used to give the content below it. */
	stripSpacerClassName?: string;
}) {
	const slot = usePortalTarget("topstrip-crumb-slot", inStrip);
	// On a phone the strip has room for the app's name and nothing else — a tab
	// row portaled beside it cut "Run View Scratch" down to "Run…" (measured
	// 2026-12-03 at 390 px). There the row stays in the page, under the name.
	const [wide, setWide] = useState(true);
	useEffect(() => {
		if (!inStrip) return;
		const mq = window.matchMedia("(min-width: 768px)");
		const sync = () => setWide(mq.matches);
		sync();
		mq.addEventListener("change", sync);
		return () => mq.removeEventListener("change", sync);
	}, [inStrip]);
	const tabs = appPages(nav, hasSurface);
	// An app with guides always shows a Guide tab, even when this install's nav predates them (see guideFallback). It
	// opens inside the app like any other tab; AppSurface renders the published copy when the install lacks the page.
	const guide = guideFallback(app, nav);
	if (guide) tabs.push({ surface: guide.surface, label: "Guide", home: false });
	// Research alone is not navigation: it is where you already are, and the app
	// name beside it goes there from anywhere (AppSwitcher). Show the row only
	// when there is somewhere else to go (2026-12-03).
	if (tabs.length < 2) return null;
	const portaled = inStrip && wide && !!slot;
	// `className` lines an INLINE row up with the page (a -ml-2.5 puts the first
	// pill's text on the content edge). In the strip that same margin, under
	// overflow-x-auto, clipped the active pill's left side (2026-12-05).
	const row = (
		<nav aria-label="This app's pages" className={cn("flex flex-wrap items-center gap-0.5", inStrip && "flex-nowrap overflow-x-auto scrollbar-hide", !portaled && className)}>
			{tabs.map((t) => {
				const active = current != null && (t.home ? current === RESEARCH_TAB : t.surface === current);
				return (
					<Link key={t.surface} to={pageHref(app, t, embedded)} aria-current={active ? "page" : undefined}
						className={active
							? "px-2.5 py-1 rounded-lg text-caption bg-ink-800 text-white whitespace-nowrap"
							: "px-2.5 py-1 rounded-lg text-caption text-ink-700 hover:text-ink-900 hover:bg-ink-100 transition-colors whitespace-nowrap"}>
						{t.label}
					</Link>
				);
			})}
		</nav>
	);
	if (portaled) return <>{createPortal(row, slot!)}{stripSpacerClassName ? <div aria-hidden className={stripSpacerClassName} /> : null}</>;
	return inlineClassName ? <div className={inlineClassName}>{row}</div> : row;
}
