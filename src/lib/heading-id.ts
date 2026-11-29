// Ids for markdown headings on /studio/docs, GitHub's way, so `#12-api--rent-query-stop-and-operate`-style links
// written against GitHub (and the API tab's guide link) land on the heading. Tested in fleet-api.test.ts.
import { Children, isValidElement, type ReactNode } from "react";

/** GitHub-style slug: lower case, punctuation dropped (letters, digits, space, - and _ kept), each space -> "-". */
export function headingId(text: string): string {
	return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
}

/** The plain text of a heading's rendered children (code spans, emphasis, links). */
export function nodeText(n: ReactNode): string {
	if (n == null || typeof n === "boolean") return "";
	if (typeof n === "string" || typeof n === "number") return String(n);
	if (Array.isArray(n)) return n.map(nodeText).join("");
	if (isValidElement<{ children?: ReactNode }>(n)) return nodeText(n.props.children);
	return Children.toArray(n).map(nodeText).join("");
}
