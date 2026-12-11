import type React from "react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../../hooks/useAuth";

type Tab = {
	to: string;
	label: string;
	end?: boolean;
	/** Optional leading icon. Lucide components take a className, so the tab
	 *  strip sizes it rather than each caller guessing. */
	icon?: React.ComponentType<{ className?: string }>;
	/** Hide this tab unless the caller is a super_admin. Billing +
	 *  accounting tabs use this to stay invisible to regular admins. */
	requireSuperAdmin?: boolean;
	/** Hide this tab unless the caller is admin or super_admin.
	 *
	 *  Needed because /studio/compute deliberately sits OUTSIDE <AdminGuard>: the
	 *  home fleet is readable by any signed-in user, while Submit, SSH, Jobs and
	 *  Vast stay admin+. Before this, "admin section" and "admin-only" were the
	 *  same thing and a section could not be partly public.
	 *
	 *  This is UX, not access control. The real gates are nginx auth_request on
	 *  /fm/api/v1/ plus mesh-federator's per-site identity scoping; hiding a tab
	 *  hides the page, never the endpoint. */
	requireAdmin?: boolean;
};

type Props = {
	/** Title shown at the top of the section. Omit where the top strip already names the page
	 *  (Management, 2026-12-11) — then only the tab strip is drawn. */
	title?: string;
	/** One-line description under the title. Optional. */
	subtitle?: string;
	/** Ordered tab list — first entry usually has `end: true` so the
	 *  index route doesn't stay highlighted when a child is open.
	 *  Omit for a header-only wrapper (title + subtitle, no tab strip). */
	tabs?: Tab[];
};

/**
 * Shared layout for consolidated admin sections (Users / Infrastructure /
 * Runmesh ops / QuantArena). Renders a title + tab bar + the active child
 * via <Outlet />. URLs are unchanged; the layout is a pathless wrapper
 * route, so deep links into individual admin pages still work.
 */
export default function AdminSectionLayout({ title, subtitle, tabs }: Props) {
	const { user } = useAuth();
	const isSuperAdmin = user?.role === "super_admin";
	const isAdmin = isSuperAdmin || user?.role === "admin";
	const visible = tabs?.filter(
		(t) => (!t.requireSuperAdmin || isSuperAdmin) && (!t.requireAdmin || isAdmin),
	);
	return (
		<div>
			{title && (
				<header className="mb-5">
					<h1 className="text-h2 font-semibold text-ink-900">{title}</h1>
					{subtitle && (
						<p className="mt-1 text-sm text-ink-600">{subtitle}</p>
					)}
				</header>
			)}
			{visible && visible.length > 0 && (
			// On a phone the strip WRAPS (and drops the icons) rather than scrolling:
			// a scrolled strip clipped its last tab (Research Fleet → Storage at
			// 390 px) with nothing saying there was more.
			<div className="mb-6 flex flex-wrap gap-x-5 gap-y-1 border-b border-ink-200 sm:flex-nowrap sm:overflow-x-auto">
				{visible.map((t) => (
					<NavLink
						key={t.to}
						to={t.to}
						end={t.end}
						className={({ isActive }) =>
							`pb-2.5 text-sm border-b-2 transition-colors whitespace-nowrap ${
								isActive
									? "text-ink-900 border-plum-500 font-medium"
									: "text-ink-600 border-transparent hover:text-ink-800"
							}`
						}
					>
						<span className="inline-flex items-center gap-1.5">
							{t.icon && <t.icon className="hidden h-3.5 w-3.5 sm:block" />}
							{t.label}
						</span>
					</NavLink>
				))}
			</div>
			)}
			<Outlet />
		</div>
	);
}
