// app-update — what "Get updates" did, in words (round 10, 2026-11-28).
//
// The update merges the published version into the user's install on the
// scheduler, ~10-60 s after the press. The page used to keep the old graph
// with no word until a manual reload. The caller polls the install's config
// until its sha moves; these say what changed.

/** The `version:` of a spec's YAML text, or "". */
export function specVersion(yaml: string | null | undefined): string {
	const m = /^version:\s*['"]?([^'"\s#]+)/m.exec(yaml || "");
	return m ? m[1] : "";
}

/** The sentence after the poll ends. With the update's own result words (`updateResultWords`), those say what
 *  happened to the person's files; without them, "your edits were kept" (the old claim, true when nothing clashed). */
export function updateWords(before: { sha?: string; yaml?: string } | null, after: { sha?: string; yaml?: string } | null, timedOut: boolean, resultWords?: string | null): { text: string; changed: boolean } {
	const v0 = specVersion(before?.yaml), v1 = specVersion(after?.yaml);
	const changed = !!after?.sha && after.sha !== before?.sha;
	const head = v1 && v1 !== v0 ? `Updated to v${v1}${v0 ? ` (was v${v0})` : ""}` : "Updated";
	if (changed && resultWords) return { text: `${head}. ${resultWords}`, changed };
	if (changed) return { text: `${head} — your edits were kept`, changed };
	if (timedOut) return { text: "Still merging the update — it will appear here when it lands", changed: false };
	return { text: v1 ? `You already have the latest version (v${v1})` : "You already have the latest version", changed: false };
}

// ── what the update did to the person's files (2026-12-21) ──
//
// LumidOS app_update answers with a `plan` of file lists and a `next` sentence. `next` is not shown: it says
// "Resolved 5 conflict(s) … copy your additions back" and names the operator's folder on the host
// (/home/…/.tenants/<sub>/.xp/agents/<app>/.app-update-backup/<ts>). These words come from the plan alone:
//   kept_user_edit    the person's edits, left as they were          → "Your changes, kept: …"
//   removed_upstream  files the published app doesn't have — in practice the person's own (workflows/my_case.yaml)
//                     → "Your own files, kept: …" (never "removed")
//   conflicts         both sides changed: the new version written, the person's copy set aside
//   carried_user_spec the person's own workflows/experiments the published spec lacks ("loop:my_case")

export interface UpdatePlan {
	added?: string[]; updated?: string[]; kept_user_edit?: string[]; conflicts?: string[]; removed_upstream?: string[];
	carried_user_spec?: string[];
}

const names = (xs: string[], most = 4): string => {
	const shown = xs.slice(0, most).join(", ");
	return xs.length > most ? `${shown} and ${xs.length - most} more` : shown;
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : []);

/** What the update did to the person's files, in plain words, from the result's `plan`. Null with no plan (an older
 *  scheduler): the caller keeps its own sentence. Never a host path, never the result's `next`. */
export function updateResultWords(data: unknown): string | null {
	const plan = (data && typeof data === "object" ? (data as { plan?: unknown }).plan : null) as Record<string, unknown> | null;
	if (!plan || typeof plan !== "object") return null;
	const added = list(plan.added), updated = list(plan.updated), kept = list(plan.kept_user_edit);
	const clash = list(plan.conflicts), own = list(plan.removed_upstream);
	const spec = list(plan.carried_user_spec).map((x) => x.replace(/^[a-z_]+:/, ""));
	const out: string[] = [];
	if (added.length || updated.length) {
		const parts = [updated.length ? `changed ${plural(updated.length, "file", "files")}` : "", added.length ? `added ${plural(added.length, "file", "files")}` : ""].filter(Boolean);
		out.push(`It ${parts.join(" and ")}.`);
	} else if (!clash.length) out.push("Nothing new to bring in.");
	if (kept.length) out.push(`Your changes, kept: ${names(kept)}.`);
	if (own.length) out.push(`Your own ${own.length === 1 ? "file" : "files"}, kept: ${names(own)}.`);
	if (spec.length) out.push(`Your own workflows and experiments, kept: ${names(spec)}.`);
	if (clash.length) {
		out.push(`${clash.length === 1 ? "One file" : `${clash.length} files`} (${names(clash)}) changed both in your copy and in the new version: the new version is in place, and your copy was set aside on lum.id.`);
	}
	return out.join(" ");
}

/** An error from the update, with any folder on the host taken out (the scheduler's words can name
 *  /home/<operator>/.tenants/…). */
export function hideHostPaths(text: string): string {
	return text.replace(/(?:\/(?:home|root|var|tmp|opt|srv|data|mnt|proj|Users)\/)[^\s'",;:)]+/g, "a folder on lum.id");
}
