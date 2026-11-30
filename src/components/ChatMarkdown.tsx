// Renders chat bubble content as Markdown.
//
// Why a dedicated component (vs inline in StudioChat): we override the
// renderer for every element type to fit a chat-bubble context (tight
// spacing, scrollable tables, code blocks with proper backgrounds). The
// MessageBubble wrapper sets the user/assistant color and corner; this
// component only handles the inner formatting.
//
// GFM (GitHub-flavored markdown via remark-gfm) gives us tables,
// strikethrough, task lists, and autolinks — all useful when the agent
// is showing something the user wants to scan.
//
// Streaming-safe: react-markdown parses partial input gracefully (an
// unclosed `**` or a half-written table just renders as plain text
// until the closing marker arrives in a later chunk).

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import type { Components } from 'react-markdown';
import { memo, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeftToLine } from 'lucide-react';
import { applyToDraft, useDraftOpen } from '@/lib/draft-bus';

/** "Use in the form" under a code block while a New workflow draft is open
 *  (lib/draft-bus): the form works out what the block is and fills that tab. */
function UseInDraft({ text, lang }: { text: string; lang: string }) {
	const open = useDraftOpen();
	if (!open || text.trim().split('\n').length < 2) return null;
	return (
		<button type="button" onClick={() => applyToDraft(text, lang)} data-use-in-draft
			className="-mt-1.5 mb-3 inline-flex items-center gap-1.5 rounded-lg border border-gold-300 bg-gold-50 px-2.5 py-1 text-caption font-medium text-gold-800 hover:bg-gold-100">
			<ArrowLeftToLine className="h-3.5 w-3.5" aria-hidden />Use in the form
		</button>
	);
}

const components: Components = {
	// Headings — chat is conversational, so we deflate visual weight
	// vs a docs page. h1 stays prominent but smaller than block-text;
	// h2/h3 read as section labels inside the bubble.
	h1: ({ children }) => <h1 className="text-[1.2em] leading-snug font-semibold mt-5 first:mt-0 mb-2 text-ink-900">{children}</h1>,
	h2: ({ children }) => <h2 className="text-[1.1em] leading-snug font-semibold mt-4 first:mt-0 mb-1.5 text-ink-900">{children}</h2>,
	h3: ({ children }) => <h3 className="font-semibold mt-3.5 first:mt-0 mb-1 text-ink-900">{children}</h3>,
	h4: ({ children }) => <h4 className="font-semibold mt-3 first:mt-0 mb-1 text-ink-700">{children}</h4>,

	p: ({ children }) => <p className="leading-[1.65] mb-3 last:mb-0">{children}</p>,

	// Lists — tighter than the default browser margins; the bubble is narrow.
	ul: ({ children }) => <ul className="list-disc marker:text-gold-500 pl-5 my-3 first:mt-0 last:mb-0 space-y-1.5">{children}</ul>,
	ol: ({ children }) => <ol className="list-decimal marker:text-ink-500 marker:tabular-nums pl-5 my-3 first:mt-0 last:mb-0 space-y-1.5">{children}</ol>,
	li: ({ children }) => <li className="leading-[1.6] pl-0.5">{children}</li>,

	// Inline + block code. The `inline` prop check used to work in v8;
	// in v9 we read the `node` position instead — anything inside a
	// `pre` is block-level, everything else inline.
	code: ({ node, className, children, ...rest }) => {
		// react-markdown v9: parent is on `node.parent` only when the
		// component is rendered inside a tree walk; we infer block vs
		// inline by checking if the node has the typical `language-*`
		// className or if there's a newline in the content.
		const text = String(children).replace(/\n$/, '');
		const isBlock = /\n/.test(text) || (className && className.startsWith('language-'));
		if (isBlock) {
			return (
				<>
					<pre className="my-3 first:mt-0 last:mb-0 px-3.5 py-3 rounded-xl bg-ink-900 text-ink-100 text-[0.82em] leading-relaxed overflow-x-auto shadow-e1">
						<code className={className} {...rest}>{children}</code>
					</pre>
					<UseInDraft text={text} lang={(className ?? '').replace(/^language-/, '')} />
				</>
			);
		}
		// Inline code — subtle gray pill so it's distinct from surrounding text.
		return (
			<code className="px-1.5 py-[1px] rounded-md text-[0.86em] font-mono bg-ink-100 text-ink-800 border border-ink-200/60">
				{children}
			</code>
		);
	},

	pre: ({ children }) => <>{children}</>, // Let the `code` block override above own the rendering.

	// Tables — GFM. Wrap in a scrollable container so wide tables
	// don't bust the bubble width.
	table: ({ children }) => (
		<div className="my-3 first:mt-0 last:mb-0 overflow-x-auto rounded-xl border border-border bg-card shadow-e1">
			<table className="min-w-full text-[0.88em] tabular-nums border-collapse">{children}</table>
		</div>
	),
	thead: ({ children }) => <thead className="bg-ink-50 border-b border-ink-200">{children}</thead>,
	tbody: ({ children }) => <tbody>{children}</tbody>,
	tr: ({ children }) => <tr className="border-b border-ink-100 last:border-b-0">{children}</tr>,
	th: ({ children }) => <th className="px-2.5 py-1.5 text-left font-semibold text-ink-700">{children}</th>,
	td: ({ children }) => <td className="px-2.5 py-1.5 text-ink-700 align-top">{children}</td>,

	// Blockquote — subtle left-bar treatment, mirrors the agent's
	// "quoting back" voice.
	blockquote: ({ children }) => (
		<blockquote className="my-3 first:mt-0 last:mb-0 pl-3.5 border-l-2 border-gold-400 text-ink-700">
			{children}
		</blockquote>
	),

	// Links — emerald + underline-on-hover. INTERNAL links (/studio/…,
	// /dashboard/…) navigate in-app via react-router — the chat lives
	// alongside the workspace, so "open the run" should move the
	// workspace pane, not spawn a tab. External links keep new-tab.
	a: ({ href, children }) => {
		const h = String(href || "");
		const cls = "text-gold-700 underline decoration-gold-300 hover:decoration-gold-600 underline-offset-2 break-words";
		if (h.startsWith("/studio") || h.startsWith("/dashboard")) {
			return <Link to={h} className={cls}>{children}</Link>;
		}
		return (
			<a href={href} target="_blank" rel="noopener noreferrer" className={cls}>
				{children}
			</a>
		);
	},

	// Images — let them go full bubble-width but cap height so a tall
	// chart doesn't flood the panel.
	img: ({ src, alt }) => (
		<img
			src={src}
			alt={alt}
			loading="lazy"
			className="my-2 first:mt-0 last:mb-0 max-w-full max-h-80 rounded-lg border border-ink-200 object-contain bg-card"
		/>
	),

	// HR — visible separator inside a bubble.
	hr: () => <hr className="my-3 border-ink-200" />,

	// Emphasis colors that read on white (assistant) — user bubble
	// (dark background) inherits white text via the wrapper, so we
	// avoid setting an absolute color here.
	strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
	em: ({ children }) => <em className="italic">{children}</em>,
	del: ({ children }) => <del className="opacity-60">{children}</del>,
};

// Real math rendering (remark-math → rehype-katex) landed 2026-07-25 — the
// SDE/quant answers this product exists for were showing raw "$$X_t = …$$"
// source. remark-math only understands dollar delimiters, and Claude-family
// models mostly emit \( \) / \[ \], so those are normalized to dollars first.
//
// Single-dollar inline math is DISABLED (singleDollarTextMath: false): this
// is a trading UI, and "$5 … $10" ranges are everywhere; a money false
// positive is worse than a rare un-rendered $x$. Inline math therefore rides
// on $$…$$ (inline when not alone in its block) or \( \).
const TEX: Record<string, string> = {
	rightarrow: "→", to: "→", longrightarrow: "→", Rightarrow: "⇒", implies: "⇒",
	leftarrow: "←", leftrightarrow: "↔", uparrow: "↑", downarrow: "↓", mapsto: "↦",
	Delta: "Δ", delta: "δ", times: "×", cdot: "·", approx: "≈", sim: "∼",
	geq: "≥", ge: "≥", leq: "≤", le: "≤", neq: "≠", ne: "≠", pm: "±",
	alpha: "α", beta: "β", gamma: "γ", sigma: "σ", mu: "μ", lambda: "λ",
};
function sanitizeMath(s: string): string {
	return s
		// \[ display \] → block $$ … $$ (own paragraph so remark-math treats it
		// as display math)
		.replace(/\\\[([\s\S]+?)\\\]/g, (_m, inner) => `\n\n$$\n${inner}\n$$\n\n`)
		// \( inline \) → inline $$ … $$ (double-dollar inside a text run is
		// inline math to remark-math, and immune to money-ambiguity)
		.replace(/\\\((.+?)\\\)/g, (_m, inner) => `$$${inner}$$`)
		// $x_t$ single-dollar spans that LOOK like LaTeX (contain \ ^ _ { })
		// → $$…$$ so they render despite single-dollar parsing being off.
		// "$5 and $10" has none of those characters and stays plain money.
		.replace(/(?<!\$)\$(?!\$)([^$\n]+?)\$(?!\$)/g, (m, inner) =>
			/[\\^_{}]/.test(inner) ? `$$${inner}$$` : m)
		// $\macro$ or $macro$ (single-macro inline math, which the disabled
		// single-dollar parser would leave raw) → Unicode. The lookarounds keep
		// it OUT of $$…$$ spans the rules above just produced — without them it
		// ate the inner dollars of "$$\mu$$" and left a mangled "$μ$" behind.
		.replace(/(?<!\$)\$\s*\\?([a-zA-Z]+)\s*\$(?!\$)/g, (m, name) => TEX[name] ?? m)
		// bare \macro OUTSIDE math wrappers → Unicode (only known macros; the
		// same characters render fine if one slips inside a $$ span, KaTeX
		// accepts Unicode greek/arrows)
		.replace(/\\([a-zA-Z]+)/g, (m, name) => TEX[name] ?? m);
}

interface Props {
	children: string;
	/** When true, applies the dark-bubble color overrides (used for the user message bubble). */
	dark?: boolean;
}

// memo + prop-identical bail: react-markdown 9 has zero internal memoization —
// parse + rehype-katex run in the component body on EVERY render. Unmemoized,
// each streamed token re-parsed every settled paragraph and re-rendered every
// KaTeX equation in the message (O(n²) per turn — the "fast at first, slower
// and slower" signature).
export const ChatMarkdown = memo(function ChatMarkdown({ children, dark }: Props) {
	const clean = useMemo(
		() => (typeof children === "string" ? sanitizeMath(children) : children),
		[children],
	);
	return (
		<div className={[
			'chat-md',
			// Display math can be wider than the bubble (long derivations):
			// scroll it inside its own box instead of busting the layout.
			'[&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden [&_.katex-display]:py-1 [&_.katex-display]:my-2',
			// The dark variant flips code/table backgrounds so they stay
			// legible on the user-bubble dark background.
			dark ? '[&_code]:bg-ink-800 [&_code]:text-ink-100 [&_code]:border-ink-700 [&_blockquote]:text-ink-200 [&_blockquote]:border-gold-400 [&_a]:text-gold-300 [&_a]:decoration-gold-500/60 [&_hr]:border-ink-700 [&_table]:border-ink-700 [&_thead]:bg-ink-800 [&_thead]:border-ink-700 [&_tr]:border-ink-800 [&_th]:text-ink-200 [&_td]:text-ink-200' : '',
		].join(' ')}>
			{/* skipHtml is defense-in-depth, NOT the current protection: react-markdown
			    9.x already ignores raw HTML unless rehype-raw is added, and default
			    URL sanitization blocks javascript:/data: hrefs. But assistant text
			    is indirectly attacker-influenced (it summarizes tool output / file
			    contents), so if anyone ever adds rehype-raw this flag keeps a stray
			    <script>/<img onerror> in a tool result from becoming stored-XSS.
			    DO NOT add rehype-raw or route any tool field through
			    dangerouslySetInnerHTML. (rehype-katex is fine: it only renders
			    KaTeX-generated element trees from math nodes, and KaTeX's `trust`
			    option defaults to false so \href/\includegraphics stay inert.) */}
			<ReactMarkdown
				remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
				rehypePlugins={[[rehypeKatex, { output: 'html' }]]}
				skipHtml
				components={components}
			>
				{clean}
			</ReactMarkdown>
		</div>
	);
});

export default ChatMarkdown;
