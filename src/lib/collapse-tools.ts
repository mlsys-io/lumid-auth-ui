import type { Block, ToolBlock, ToolCall } from "@/components/chat/types";

/** Runs of the same tool, one after another, drawn as ONE row with a count (2026-12-17, operator, of sixteen
 *  identical "lumid data_query ✓" chips: "same items just show once"). Only adjacent, finished, successful-or-failed
 *  (never pending or awaiting approval) calls of the same tool with the same one-line summary merge, and only where
 *  `canMerge` says the chip is the generic one (a Bash / Edit view or an entity card carries content of its own, so
 *  each stays). The first call's block (id, args) is kept and says how many there were; a sub-agent's own blocks
 *  collapse the same way. */
export function collapseRepeatedTools(blocks: Block[], canMerge: (t: ToolCall) => boolean): Block[] {
	const out: Block[] = [];
	for (const raw of blocks) {
		const b: Block = raw.kind === 'subagent' ? { ...raw, children: collapseRepeatedTools(raw.children, canMerge) } : raw;
		const prev = out[out.length - 1];
		if (b.kind === 'tool' && prev && prev.kind === 'tool' && same(prev.tool, b.tool, canMerge)) {
			const first: ToolBlock = { ...prev, tool: { ...prev.tool, repeat: (prev.tool.repeat ?? 1) + 1 } };
			out[out.length - 1] = first;
			continue;
		}
		out.push(b);
	}
	return out;
}

function same(a: ToolCall, b: ToolCall, canMerge: (t: ToolCall) => boolean): boolean {
	if (a.pending || b.pending || a.approvalRequired || b.approvalRequired) return false;
	if (a.name !== b.name || a.ok !== b.ok || (a.summary ?? "") !== (b.summary ?? "")) return false;
	if (a.link || b.link) return false;
	return canMerge(a) && canMerge(b);
}
