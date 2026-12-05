// CodeEditor — YAML, Python, JSON and SQL with highlighting and real indentation
// (2026-11-30, operator: "yaml and python and other code need proper
// indentation and highlighting").
//
// CodeMirror 6, BUNDLED (npm, no CDN): the inspector once used Monaco, which
// fetches itself from cdn.jsdelivr.net at runtime and sat on "Loading…" forever
// under lum.id's `script-src 'self'` CSP (FieldRow's note). CodeMirror is plain
// ES modules Vite bundles into our own lazy chunk, so it loads under the CSP.
// Loaded on first use; until then the text shows as plain mono so the page
// never waits on the editor. Colours come from the Lumen palette (no new hex).
//
// Tab indents (Shift-Tab outdents), Enter keeps the indent, brackets match,
// lines are numbered; Python indents 4, YAML 2. Commits on blur (one undo entry
// per burst of edits, like every other field), or per change with onChange.

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { brick, ember, gold, ink, lagoon, plum } from "@/styles/palette";

export type CodeLanguage = "yaml" | "python" | "json" | "sql" | "text";

/** A field's language name (registry `language`, a file extension) as one we highlight. */
export function codeLanguage(name?: string | null): CodeLanguage {
	const n = String(name ?? "").toLowerCase();
	if (n === "py" || n === "python") return "python";
	if (n === "yml" || n === "yaml") return "yaml";
	if (n === "json" || n === "jsonl") return "json";
	if (n === "sql") return "sql";
	return "text";
}

export interface CodeEditorProps {
	value: string;
	/** Every change (the caller keeps the text). */
	onChange?: (text: string) => void;
	/** When the editor loses focus, with its text: the commit point. */
	onBlur?: (text: string) => void;
	language?: CodeLanguage;
	readOnly?: boolean;
	/** CSS height of the editing area; "auto" grows with the text up to maxHeight. */
	height?: string;
	minHeight?: string;
	maxHeight?: string;
	ariaLabel?: string;
	className?: string;
	/** Show line numbers (default true). */
	lineNumbers?: boolean;
	invalid?: boolean;
	/** Open scrolled to this 1-based line, with it selected (once, when the
	 *  editor and its text are ready) — e.g. one workflow's entry in a spec. */
	revealLine?: number | null;
}

type CM = Awaited<ReturnType<typeof loadCodeMirror>>;
let cmPromise: Promise<CM> | null = null;

async function loadCodeMirror() {
	const [view, state, language, commands, search, autocomplete, highlight] = await Promise.all([
		import("@codemirror/view"),
		import("@codemirror/state"),
		import("@codemirror/language"),
		import("@codemirror/commands"),
		import("@codemirror/search"),
		import("@codemirror/autocomplete"),
		import("@lezer/highlight"),
	]);
	const t = highlight.tags;
	const style = language.HighlightStyle.define([
		{ tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: plum["700"], fontWeight: "600" },
		{ tag: [t.definition(t.propertyName), t.propertyName, t.attributeName], color: gold["800"], fontWeight: "600" },
		{ tag: [t.string, t.special(t.string), t.regexp], color: lagoon["700"] },
		{ tag: [t.number, t.bool, t.null, t.atom], color: ember["700"] },
		{ tag: [t.comment, t.lineComment, t.blockComment], color: ink["500"], fontStyle: "italic" },
		{ tag: [t.function(t.variableName), t.function(t.definition(t.variableName)), t.definition(t.variableName)], color: plum["800"] },
		{ tag: [t.className, t.typeName], color: plum["700"] },
		{ tag: [t.invalid], color: brick["700"] },
		{ tag: [t.punctuation, t.separator, t.bracket], color: ink["600"] },
	]);
	const theme = view.EditorView.theme({
		"&": { fontSize: "12px", backgroundColor: "transparent", color: ink["900"], height: "100%" },
		".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "1.6", overflow: "auto" },
		".cm-content": { caretColor: ink["900"], padding: "6px 0" },
		".cm-gutters": { backgroundColor: ink["50"], color: ink["500"], border: "none", borderRight: `1px solid ${ink["100"]}` },
		".cm-activeLineGutter": { backgroundColor: ink["100"], color: ink["700"] },
		".cm-activeLine": { backgroundColor: `${gold["50"]}` },
		"&.cm-focused": { outline: "none" },
		".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": { backgroundColor: `${gold["200"]} !important` },
		".cm-matchingBracket": { backgroundColor: lagoon["100"], outline: `1px solid ${lagoon["300"]}` },
		".cm-foldPlaceholder": { backgroundColor: ink["100"], border: "none", color: ink["600"] },
		".cm-tooltip": { border: `1px solid ${ink["200"]}`, backgroundColor: "rgb(var(--card-rgb))" },
	});
	return { view, state, language, commands, search, autocomplete, style, theme };
}

async function languageExtension(lang: CodeLanguage, cm: CM) {
	const unit = (n: number) => cm.language.indentUnit.of(" ".repeat(n));
	switch (lang) {
		case "python": return [(await import("@codemirror/lang-python")).python(), unit(4)];
		case "yaml": return [(await import("@codemirror/lang-yaml")).yaml(), unit(2)];
		case "json": return [(await import("@codemirror/lang-json")).json(), unit(2)];
		case "sql": return [(await import("@codemirror/lang-sql")).sql(), unit(2)];
		default: return [unit(2)];
	}
}

export default function CodeEditor({
	value, onChange, onBlur, language = "text", readOnly, height = "auto", minHeight = "8rem", maxHeight = "28rem",
	ariaLabel, className, lineNumbers = true, invalid, revealLine,
}: CodeEditorProps) {
	const host = useRef<HTMLDivElement>(null);
	const viewRef = useRef<import("@codemirror/view").EditorView | null>(null);
	const cbs = useRef({ onChange, onBlur });
	cbs.current = { onChange, onBlur };
	const [ready, setReady] = useState(false);

	useEffect(() => {
		let gone = false;
		(async () => {
			cmPromise ??= loadCodeMirror();
			const cm = await cmPromise;
			const lang = await languageExtension(language, cm);
			if (gone || !host.current) return;
			const { view: V, state: S, language: L, commands: C, search: Se, autocomplete: A } = cm;
			const extensions = [
				lineNumbers ? V.lineNumbers() : [],
				V.highlightActiveLineGutter(),
				V.drawSelection(),
				V.highlightActiveLine(),
				L.foldGutter(),
				L.indentOnInput(),
				L.bracketMatching(),
				A.closeBrackets(),
				C.history(),
				Se.highlightSelectionMatches(),
				L.syntaxHighlighting(cm.style),
				cm.theme,
				lang,
				V.keymap.of([C.indentWithTab, ...A.closeBracketsKeymap, ...C.defaultKeymap, ...Se.searchKeymap, ...C.historyKeymap, ...L.foldKeymap]),
				S.EditorState.readOnly.of(!!readOnly),
				V.EditorView.editable.of(!readOnly),
				V.EditorView.lineWrapping,
				V.EditorView.contentAttributes.of({ "aria-label": ariaLabel ?? "Code", spellcheck: "false" }),
				V.EditorView.updateListener.of((u) => { if (u.docChanged) cbs.current.onChange?.(u.state.doc.toString()); }),
				V.EditorView.domEventHandlers({ blur: (_e, v) => { cbs.current.onBlur?.(v.state.doc.toString()); return false; } }),
			];
			viewRef.current = new V.EditorView({ parent: host.current, state: S.EditorState.create({ doc: value, extensions }) });
			setReady(true);
		})();
		return () => { gone = true; viewRef.current?.destroy(); viewRef.current = null; setReady(false); };
	// The editor is rebuilt only when what it IS changes; text flows in below.
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [language, readOnly, lineNumbers]);

	// Text changed from outside (a chat draft, Undo on the canvas): take it in,
	// unless it is already what the editor holds.
	useEffect(() => {
		const v = viewRef.current;
		if (!v) return;
		const cur = v.state.doc.toString();
		if (cur !== value) v.dispatch({ changes: { from: 0, to: cur.length, insert: value } });
	}, [value, ready]);

	// Reveal a line once: after the text is in (a spec loads after the editor).
	const revealed = useRef<number | null>(null);
	useEffect(() => {
		const v = viewRef.current;
		if (!v || !revealLine || revealed.current === revealLine) return;
		if (revealLine > v.state.doc.lines) return;
		const line = v.state.doc.line(revealLine);
		revealed.current = revealLine;
		void (cmPromise ?? loadCodeMirror()).then((cm) => {
			if (viewRef.current !== v) return;
			v.dispatch({ selection: { anchor: line.from, head: line.to }, effects: cm.view.EditorView.scrollIntoView(line.from, { y: "center" }) });
		});
	}, [revealLine, value, ready]);

	return (
		<div
			className={cn("relative overflow-hidden rounded-lg border bg-card", invalid ? "border-brick-300" : "border-ink-200", "focus-within:border-gold-400 focus-within:ring-4 focus-within:ring-gold-400/15", className)}
			style={{ height: height === "auto" ? undefined : height, minHeight, maxHeight: height === "auto" ? maxHeight : undefined }}
			data-code-editor={language}
		>
			<div ref={host} className="h-full" style={{ minHeight, maxHeight: height === "auto" ? maxHeight : undefined }} />
			{!ready && (
				<pre aria-hidden className="absolute inset-0 m-0 overflow-auto whitespace-pre-wrap px-3 py-1.5 font-mono text-micro leading-relaxed text-ink-800">{value}</pre>
			)}
		</div>
	);
}
