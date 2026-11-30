// ChatDraftCard — what draft_workflow produced, in the chat (2026-11-30).
//
// The draft itself has already gone into the app's New workflow canvas
// (lib/draft-bus, protocol.ts). This card says so, lists the steps in plain
// words, flags what still needs the person (n8n's "review required
// parameters"), and offers "Open in the canvas" — to bring it back after
// closing the canvas, or from a chat that isn't on the app's page.

import { useLocation, useNavigate } from "react-router-dom";
import { ArrowLeftToLine, Workflow as WorkflowIcon } from "lucide-react";
import { deliverWorkflowDraft, type ChatWorkflowDraft } from "@/lib/draft-bus";
import { newWorkflowPath } from "@/components/research/new-workflow";

const OP_WORDS: Record<string, string> = {
	LambdaOp: "Python", LLMChatOp: "model", FormatOp: "format", DataRetrievalOp: "warehouse query",
	MessageOp: "fixed value", DataOp: "values", LLMVisionOp: "vision model", EmbeddingOp: "embeddings", ImageGenerationOp: "image model",
};

export default function ChatDraftCard({ d }: { d: ChatWorkflowDraft }) {
	const nav = useNavigate();
	const loc = useLocation();
	const app = d.app || loc.pathname.match(/^\/studio\/apps\/([^/]+)/)?.[1] || "";
	const metrics = (d.feedback ?? []).flatMap((f) => f.metrics.map((m) => `${m.name} (${m.better})`));
	const open = () => {
		deliverWorkflowDraft(d);
		// Not on the app's page (or the canvas isn't up): go there; the page opens New workflow and takes the draft.
		if (app && !loc.pathname.startsWith(`/studio/apps/${app}`)) nav(newWorkflowPath(decodeURIComponent(app)));
		else if (app && !document.querySelector("[data-workflow-sheet]")) nav(newWorkflowPath(decodeURIComponent(app)));
	};
	return (
		<div className="my-2 overflow-hidden rounded-xl border border-plum-200 bg-card shadow-e1" data-chat-draft>
			<div className="flex items-center gap-2 border-b border-plum-100 bg-plum-50 px-3 py-2">
				<WorkflowIcon className="h-3.5 w-3.5 text-plum-700" aria-hidden />
				<span className="min-w-0 truncate text-caption font-semibold text-ink-900">{d.title}</span>
				<span className="ml-auto flex-shrink-0 text-micro text-plum-800">draft · not saved</span>
			</div>
			<div className="space-y-2 px-3 py-2.5">
				{d.about && <p className="text-caption text-ink-700">{d.about}</p>}
				{!!d.steps?.length && (
					<ol className="space-y-0.5">
						{d.steps.map((s, i) => (
							<li key={s.id} className="flex items-baseline gap-2 text-caption">
								<span className="w-4 flex-shrink-0 text-right tabular-nums text-ink-600">{i + 1}.</span>
								<span className="font-mono text-ink-900">{s.id}</span>
								<span className="flex-shrink-0 rounded bg-ink-100 px-1 text-nano text-ink-700">{OP_WORDS[s.op] ?? s.op}</span>
								{s.note && <span className="min-w-0 truncate text-ink-600">{s.note}</span>}
							</li>
						))}
					</ol>
				)}
				{(d.data?.length || metrics.length) ? (
					<p className="text-micro text-ink-600">
						{d.data?.length ? <>Reads <span className="font-mono">{d.data.join(", ")}</span>. </> : null}
						{metrics.length ? <>Judged on {metrics.join(", ")}.</> : null}
					</p>
				) : null}
				{!!d.problems?.length && (
					<div className="rounded-lg border border-ember-200 bg-ember-50 px-2.5 py-1.5">
						<p className="text-micro font-medium text-ember-800">To check before Create</p>
						<ul className="list-disc pl-4 text-micro text-ember-800">{d.problems.slice(0, 5).map((p) => <li key={p}>{p}</li>)}</ul>
					</div>
				)}
				<div className="flex flex-wrap items-center gap-2">
					<button type="button" onClick={open} data-open-draft
						className="inline-flex items-center gap-1.5 rounded-lg border border-gold-300 bg-gold-50 px-2.5 py-1 text-caption font-medium text-gold-800 hover:bg-gold-100">
						<ArrowLeftToLine className="h-3.5 w-3.5" aria-hidden />Open in the canvas
					</button>
					<span className="text-micro text-ink-600">Review the tabs there, then press Create workflow.</span>
				</div>
			</div>
		</div>
	);
}
