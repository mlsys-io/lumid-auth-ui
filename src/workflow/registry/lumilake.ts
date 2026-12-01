// registry/lumilake.ts — parameter schemas for the nine Lumilake ops.
//
// Transcribed once, by hand, from the `lumilake_node_specs` catalog. Not
// generated from it: that catalog is an MCP tool, unreachable from a browser,
// and "required fields plus a snippet" is a conformance artifact rather than a
// UI schema — it has no labels, no ordering, no hints and no conditionals, and
// those are the parts that make a form worth using.
//
// The drift risk is real and handled two ways: any parameter not named here
// still renders as raw YAML in the inspector's Advanced group, and
// scripts/check-catalog.mjs asserts in CI that every field the tool marks
// required appears below.
//
// The hints are not filler. Three of them encode failures that have actually
// cost time: `messages` rather than `prompt`, a HuggingFace id rather than a
// lumid-llm mesh alias, and the fact that omitting `outputs:` fails the whole
// job server-side with "Missing output for workflow".

// 2026-12-01, aligned with n8n (operator: "review each Op, which parts can
// specify parameters? … try to align with n8n"): every op exposes what the
// deployed engine accepts — each shape below was dry-run on the home Lumilake
// first. Optional settings sit in "Add option" sections (n8n's collections);
// a model step chooses where it runs (Fleet GPU or lum.id/llm API — n8n's
// base-URL credential), and the fields follow that choice (displayOptions).

import { getAt, type Field, type NodeSpec, type NodeRegistry, type Params, type Section } from "./types";

/** What a model step asks for when nothing else is said: lum.id/llm's default, the fleet's. */
const DEFAULT_LLM_MODEL = "qwen3.8-27b";
const DEFAULT_FLEET_MODEL = "Qwen/Qwen2.5-7B-Instruct";

type Path = (string | number)[];

const str = (p: Params, path: Path): string | undefined => {
	let cur: unknown = p;
	for (const k of path) {
		if (cur == null || typeof cur !== "object") return undefined;
		cur = (cur as Record<string | number, unknown>)[k];
	}
	return typeof cur === "string" ? cur : undefined;
};
const has = (p: Params, path: Path): boolean => {
	let cur: unknown = p;
	for (const k of path) {
		if (cur == null || typeof cur !== "object") return false;
		cur = (cur as Record<string | number, unknown>)[k];
	}
	return cur !== undefined && cur !== null;
};
const viaApi = (p: Params) => has(p, ["config", "api"]);

/** A field that names an upstream step or a workflow input (n8n's mapping). */
const ref = (path: Path, label: string, hint: string, required = true): Field => ({
	path, label, type: "text", required, placeholder: "a step id or input name",
	hint: `${hint} Write the id of an earlier step or a workflow input, and list it in this step's inputs too (connecting the steps on the canvas does that).`,
});

// ── model steps ─────────────────────────────────────────────────────────────

/** Where a model step runs: a fleet GPU (vLLM, a HuggingFace id) or lum.id/llm. */
const sourceField: Field = {
	path: ["config", "api"], label: "Runs on", type: "switch",
	options: [
		{ value: "fleet", label: "Fleet GPU", hint: "vLLM on a Research Fleet GPU; the model is a HuggingFace id." },
		{ value: "api", label: "lum.id/llm", hint: "An OpenAI-style call to lum.id/llm — no GPU wait; the model is a lum.id/llm name." },
	],
	read: (v) => (v !== undefined && v !== null ? "api" : "fleet"),
	write: (opt) => (opt === "api" ? {} : undefined),
	// A model name belongs to one side: lum.id/llm names have no owner ("qwen3.8-27b"),
	// fleet ones are HuggingFace ids ("Qwen/Qwen2.5-7B-Instruct"). Switching keeps a
	// model that fits and otherwise takes that side's default, so a run never goes
	// out asking lum.id/llm for a model it doesn't serve (found live 2026-12-01).
	alsoSet: (opt, p) => {
		const m = getAt(p, ["config", "model"]);
		const name = typeof m === "string" ? m.trim() : "";
		if (opt === "api" && (!name || name.includes("/"))) return [[["config", "model"], DEFAULT_LLM_MODEL]];
		if (opt === "fleet" && (!name || !name.includes("/"))) return [[["config", "model"], DEFAULT_FLEET_MODEL]];
		return [];
	},
	hint: "lum.id/llm answers in seconds and needs no GPU, but its messages can only read workflow inputs, inline data or other model steps — a model step that reads a Python, Web request or Text template step runs on a fleet GPU.",
};
const fleetModel = (defaultModel: string): Field => ({
	path: ["config", "model"], label: "Model", type: "resource", loader: "models", required: true,
	placeholder: defaultModel, when: (p) => !viaApi(p),
	hint: "A HuggingFace id vLLM can load, e.g. Qwen/Qwen2.5-7B-Instruct.",
	validate: (v) => (typeof v === "string" && v.length > 0 && !v.includes("/") ? "On the fleet this is a HuggingFace id (owner/name) — or switch Runs on to lum.id/llm for a name like qwen3.8-27b." : undefined),
});
const apiModel: Field = {
	path: ["config", "model"], label: "Model", type: "resource", loader: "llmModels", required: true,
	placeholder: "qwen3.8-27b", when: viaApi,
	hint: "A model lum.id/llm serves, e.g. qwen3.8-27b.",
	validate: (v) => (typeof v === "string" && v.includes("/") ? "lum.id/llm names have no owner/ part (e.g. qwen3.8-27b) — this looks like a fleet model; switch Runs on to Fleet GPU to keep it." : undefined),
};
const lengthFields: Field[] = [
	{ path: ["config", "max_tokens"], label: "Max tokens", type: "number", min: 1, default: 2048,
		hint: "Upper bound on the answer's length. lum.id/llm models think before they answer — keep 2048 or more there.",
		// A smaller budget is spent reasoning and the step comes back empty ("succeeded", null) — 2026-12-01.
		validate: (v, p) => (viaApi(p) && typeof v === "number" && v < 2048 ? "On lum.id/llm this is too small: the model spends it thinking and answers nothing. Use 2048 or more." : undefined) },
	{ path: ["config", "temperature"], label: "Temperature", type: "number", min: 0, max: 2, step: 0.1, default: 0.2, hint: "0 is deterministic; above ~1 gets loose." },
];
/** n8n's "Options" collection: hidden until added. */
const samplingOptions: Section = {
	title: "Options", collapsed: true,
	fields: [
		{ path: ["config", "top_p"], label: "Top P", type: "number", min: 0, max: 1, step: 0.05, default: 0.9, hint: "Nucleus sampling: keep the smallest set of tokens whose probability adds to this." },
		{ path: ["config", "top_k"], label: "Top K", type: "number", min: 1, default: 40, hint: "Sample only from the K likeliest tokens." },
		{ path: ["config", "min_p"], label: "Min P", type: "number", min: 0, max: 1, step: 0.01, default: 0.05 },
		{ path: ["config", "seed"], label: "Seed", type: "number", default: 42, hint: "Same seed, same input → the same answer (where the backend honours it)." },
		{ path: ["config", "stop"], label: "Stop at", type: "list", hint: "One stop string per line." },
		{ path: ["config", "presence_penalty"], label: "Presence penalty", type: "number", min: -2, max: 2, step: 0.1, default: 0 },
		{ path: ["config", "frequency_penalty"], label: "Frequency penalty", type: "number", min: -2, max: 2, step: 0.1, default: 0 },
		{ path: ["config", "repetition_penalty"], label: "Repetition penalty", type: "number", min: 0, step: 0.05, default: 1.05, when: (p) => !viaApi(p) },
		{ path: ["config", "min_tokens"], label: "Min tokens", type: "number", min: 0, default: 1, when: (p) => !viaApi(p) },
		{ path: ["config", "num_beams"], label: "Beams", type: "number", min: 1, default: 1, when: (p) => !viaApi(p) },
		{ path: ["config", "max_model_len"], label: "Context length", type: "number", min: 256, default: 8192, when: (p) => !viaApi(p), hint: "vLLM's max_model_len — lower it to fit a smaller GPU." },
		{ path: ["config", "gpu_memory_utilization"], label: "GPU memory share", type: "number", min: 0.1, max: 0.95, step: 0.05, default: 0.85, when: (p) => !viaApi(p) },
		{ path: ["config", "dtype"], label: "Weights dtype", type: "enum", default: "auto", when: (p) => !viaApi(p),
			options: [{ value: "auto", label: "auto" }, { value: "bfloat16", label: "bfloat16" }, { value: "float16", label: "float16" }] },
		{ path: ["config", "api", "url"], label: "Endpoint", type: "text", default: "https://lum.id/llm", when: viaApi, hint: "An OpenAI-style base URL. lum.id is trusted and signed for you; any other needs Authorization below." },
		{ path: ["config", "api", "authorization"], label: "Authorization", type: "text", when: viaApi, hint: "Only for a non-lum.id endpoint, e.g. Bearer …" },
		{ path: ["config", "api", "timeout_sec"], label: "Timeout (s)", type: "number", min: 1, default: 120, when: viaApi },
		{ path: ["config", "api", "retries"], label: "Retries", type: "number", min: 0, max: 10, default: 2, when: viaApi },
		{ path: ["config", "api", "concurrency"], label: "Parallel calls", type: "number", min: 1, max: 8, default: 4, when: viaApi },
	],
};
/** n8n's Structured Output Parser: make the answer follow a JSON schema or a pattern. */
const structuredOutput: Section = {
	title: "Structured output", collapsed: true,
	fields: [
		{ path: ["config", "output_enforcement", "json_schema"], label: "JSON schema", type: "code", language: "json",
			default: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] },
			hint: "The answer must be JSON that matches this schema. Use it OR a pattern, not both." },
		{ path: ["config", "output_enforcement", "text_regex"], label: "Pattern", type: "text", default: "^(yes|no)$", hint: "A regular expression the whole answer must match." },
		{ path: ["config", "output_enforcement", "mode"], label: "How", type: "enum", default: "retry",
			options: [{ value: "retry", label: "Check and retry" }, { value: "constrained", label: "Constrained decoding (fleet only)" }] },
		{ path: ["config", "output_enforcement", "max_attempts"], label: "Attempts", type: "number", min: 1, max: 10, default: 3 },
	],
};
const modelSection = (defaultModel: string, api: boolean): Section => ({
	title: "Model",
	fields: [...(api ? [sourceField] : []), fleetModel(defaultModel), ...(api ? [apiModel] : []), ...lengthFields],
});
const subtitleModel = (key: string) => (p: Params) => {
	const m = str(p, ["config", "model"]);
	return m ? (viaApi(p) ? `${m} · lum.id/llm` : m) : key;
};

const MESSAGES_HINT = "A list of {role, content}. A content that is just a step or input id is replaced by that step's text for each row.";

const LLMChatOp: NodeSpec = {
	key: "LLMChatOp", family: "lumilake-op", label: "Model (chat)",
	summary: "Ask a model, once per row: messages in, its answer out. Runs on a fleet GPU or through lum.id/llm.",
	subtitleFrom: subtitleModel("LLMChatOp"),
	sections: [
		{ title: "Prompt", fields: [
			{ path: ["messages"], label: "Messages", type: "code", language: "yaml", required: true, hint: MESSAGES_HINT,
				placeholder: "- {role: system, content: Reply in one sentence.}\n- {role: user, content: question}" },
		] },
		modelSection("Qwen/Qwen2.5-7B-Instruct", true),
		samplingOptions,
		structuredOutput,
		{ title: "More", collapsed: true, fields: [
			{ path: ["messages_ref"], label: "Messages from a step", type: "text", hint: "Instead of Messages: the id of a Message step that holds them." },
			{ path: ["return_history"], label: "Return the whole chat", type: "boolean", default: true, hint: "Output the conversation, not just the answer." },
			{ path: ["cacheable"], label: "Reuse identical answers", type: "boolean", default: true },
		] },
	],
};

const LLMVisionOp: NodeSpec = {
	key: "LLMVisionOp", family: "lumilake-op", label: "Model (vision)",
	summary: "Ask a vision model about an image, once per row.",
	subtitleFrom: subtitleModel("LLMVisionOp"),
	sections: [
		{ title: "Image", fields: [
			ref(["image_source"], "Images from", "The step or input whose rows carry the images (URLs or paths)."),
			{ path: ["image_path"], label: "Field holding the image", type: "text", default: "images", hint: "When the rows are records, the field with the image." },
		] },
		{ title: "Prompt", fields: [
			{ path: ["messages"], label: "Messages", type: "code", language: "yaml", required: true, hint: MESSAGES_HINT },
		] },
		modelSection("Qwen/Qwen2.5-VL-7B-Instruct", false),
		samplingOptions,
	],
};

const LLMCompletionOp: NodeSpec = {
	key: "LLMCompletionOp", family: "lumilake-op", label: "Model (completion)",
	summary: "Plain text completion: one prompt string per row in, the continuation out (fleet GPU).",
	subtitleFrom: subtitleModel("LLMCompletionOp"),
	sections: [
		{ title: "Prompt", fields: [ref(["prompt"], "Prompt from", "A step or input giving ONE prompt string per row (a Format step's output is not one string per row).")] },
		modelSection("Qwen/Qwen2.5-0.5B-Instruct", false),
		samplingOptions,
	],
};

const ClassificationOp: NodeSpec = {
	key: "ClassificationOp", family: "lumilake-op", label: "Classify",
	summary: "Pick the best label for each row from a list of candidates (fleet GPU).",
	subtitleFrom: subtitleModel("ClassificationOp"),
	sections: [
		{ title: "What to classify", fields: [
			ref(["query"], "Text from", "The step or input with the text to classify."),
			ref(["candidates"], "Labels from", "A step or input whose row is a JSON list of labels, e.g. [\"weather\", \"sports\"]."),
		] },
		{ title: "Model", fields: [
			{ ...fleetModel("BAAI/bge-small-en-v1.5"), when: undefined },
			{ path: ["config", "backend"], label: "Backend", type: "enum", default: "vllm", options: [{ value: "vllm", label: "vLLM" }, { value: "transformers", label: "Transformers" }] },
		] },
	],
};

const EmbeddingOp: NodeSpec = {
	key: "EmbeddingOp", family: "lumilake-op", label: "Embed",
	summary: "Turn each row's text into an embedding vector (fleet GPU).",
	subtitleFrom: subtitleModel("EmbeddingOp"),
	sections: [
		{ title: "Text", fields: [ref(["input"], "Text from", "The step or input whose rows to embed.")] },
		{ title: "Model", fields: [{ ...fleetModel("BAAI/bge-small-en-v1.5"), when: undefined }] },
	],
};

const ImageGenerationOp: NodeSpec = {
	key: "ImageGenerationOp", family: "lumilake-op", label: "Generate image",
	summary: "Text to image, once per row (fleet GPU).",
	subtitleFrom: subtitleModel("ImageGenerationOp"),
	sections: [
		{ title: "Prompt", fields: [ref(["content"], "Prompt from", "The step or input whose rows describe the image.")] },
		{ title: "Model", fields: [{ ...fleetModel("stabilityai/sdxl-turbo"), when: undefined }] },
		{ title: "Options", collapsed: true, fields: [
			{ path: ["config", "extra_sampling_params"], label: "Sampling", type: "keyValue", default: { num_inference_steps: "8", width: "1024", height: "1024" }, hint: "e.g. num_inference_steps, guidance_scale, width, height." },
		] },
	],
};

// ── data and code steps ─────────────────────────────────────────────────────

const FormatOp: NodeSpec = {
	key: "FormatOp", family: "lumilake-op", label: "Text template",
	summary: "Fill a text template from upstream values, once per row.",
	subtitleFrom: (p) => {
		const t = str(p, ["template"]);
		return t ? `"${t.slice(0, 30)}${t.length > 30 ? "…" : ""}"` : "FormatOp";
	},
	sections: [{ title: "Template", fields: [
		{ path: ["template"], label: "Template", type: "code", language: "text", required: true, placeholder: "Forecast: {weather}\nVerdict: {verdict}",
			hint: "Each {name} is filled from the binding of the same name below." },
		{ path: ["format_kwargs"], label: "Bindings", type: "keyValue", hint: "name: the step or input id that fills {name}." },
	] }],
};

const LambdaOp: NodeSpec = {
	key: "LambdaOp", family: "lumilake-op", label: "Python",
	summary: "Run a Python function over its inputs — once per row, or once over all rows. No internet; json, re, math, np, pd are there.",
	subtitleFrom: (p) => {
		const fn = str(p, ["fn_name"]);
		const mode = str(p, ["mode"]);
		return fn ? `fn ${fn}${mode && mode !== "row" ? ` · ${mode === "list" ? "all rows" : mode}` : ""}` : "LambdaOp";
	},
	sections: [
		{ title: "Function", fields: [
			{ path: ["mode"], label: "Run", type: "enum", default: "row",
				options: [
					{ value: "row", label: "Once per row", hint: "inputs is a tuple: one value per input, for this row." },
					{ value: "list", label: "Once for all rows", hint: "inputs is a tuple of lists: every row of each input." },
					{ value: "aligned", label: "Aligned rows", hint: "Like once per row, pairing rows across inputs by position." },
				] },
			{ path: ["fn_name"], label: "Function name", type: "text", required: true, placeholder: "shout", hint: "Must match the def in the code below." },
			{ path: ["code"], label: "Code", type: "code", language: "python", required: true,
				placeholder: "def shout(inputs: tuple[str, ...]) -> str:\n    (x,) = inputs\n    return x.upper()",
				hint: "Return a string (json.dumps a dict). Inputs arrive in the order listed. Fleet steps have no internet: read web data with a Web request step or a fetch: input.",
				validate: (v, p) => {
					const fn = str(p, ["fn_name"]);
					return typeof v === "string" && fn && !v.includes(`def ${fn}`) ? `The code defines no \`def ${fn}\`.` : undefined;
				} },
		] },
		{ title: "Options", collapsed: true, fields: [
			{ path: ["timeout_s"], label: "Time limit (s)", type: "number", min: 1, max: 600, default: 60 },
			{ path: ["memory_mb"], label: "Memory (MB)", type: "number", min: 128, max: 8192, default: 512 },
			{ path: ["cache"], label: "Reuse results for identical inputs", type: "boolean", default: true },
		] },
	],
};

const HttpFetchOp: NodeSpec = {
	key: "HttpFetchOp", family: "lumilake-op", label: "Web request",
	summary: "Call a web API once per row; {query} in the address, parameters or body is that row's value. Each row's result is {status_code, json or text}.",
	subtitleFrom: (p) => {
		const u = str(p, ["url"]);
		try { return u ? `${str(p, ["method"]) ?? "GET"} ${new URL(u.replace("{query}", "x")).host}` : "HttpFetchOp"; } catch { return u ?? "HttpFetchOp"; }
	},
	sections: [
		{ title: "Request", fields: [
			{ path: ["method"], label: "Method", type: "enum", default: "GET", options: [{ value: "GET", label: "GET" }, { value: "POST", label: "POST" }] },
			{ path: ["url"], label: "URL", type: "text", required: true, placeholder: "https://api.example.com/search?q={query}",
				hint: "{query} is replaced by each row's value — it must appear in the URL, the parameters or the body.",
				validate: (v, p) => {
					const any = [v, JSON.stringify(p.params ?? ""), JSON.stringify(p.body ?? "")].some((x) => typeof x === "string" && x.includes("{query}"));
					return typeof v === "string" && !/^https?:\/\//.test(v) ? "Write a full http(s):// address." : !any ? "Put {query} in the URL, a parameter or the body." : undefined;
				} },
			ref(["query"], "Query from", "The step or input whose value fills {query}."),
			{ path: ["params"], label: "Query parameters", type: "keyValue", hint: "name: value — {query} works here too." },
			{ path: ["body"], label: "Body", type: "code", language: "json", when: (p) => str(p, ["method"]) === "POST", hint: "The POST body (JSON)." },
		] },
		{ title: "Options", collapsed: true, fields: [
			{ path: ["config", "headers"], label: "Headers", type: "keyValue", default: { Accept: "application/json" } },
			{ path: ["config", "timeout_sec"], label: "Timeout (s)", type: "number", min: 1, default: 30 },
			{ path: ["config", "retries"], label: "Retries", type: "number", min: 0, max: 10, default: 2 },
			{ path: ["config", "max_concurrency"], label: "Parallel requests", type: "number", min: 1, max: 8, default: 8 },
			{ path: ["config", "request_delay_sec"], label: "Delay between requests (s)", type: "number", min: 0, step: 0.1, default: 0.5 },
			{ path: ["config", "fail_open"], label: "Keep going on errors", type: "boolean", default: true, hint: "A failed request yields its error as the row instead of failing the run." },
		] },
	],
};

const DataRetrievalOp: NodeSpec = {
	key: "DataRetrievalOp", family: "lumilake-op", label: "Warehouse",
	summary: "Read from the lumid-data warehouse: a SQL query, files from S3, or an agent that finds the data from a description.",
	subtitleFrom: (p) => {
		const m = str(p, ["data_spec", "mode"]) ?? str(p, ["data_spec", "type"]);
		return m ? `data · ${m}` : "data";
	},
	sections: [
		{ title: "Source", fields: [
			{ path: ["data_spec", "mode"], label: "Mode", type: "enum", required: true, default: "sql",
				options: [
					{ value: "sql", label: "SQL", hint: "A SELECT against a lumid-data table." },
					{ value: "s3", label: "S3", hint: "Objects under a prefix." },
					{ value: "agent", label: "Agent", hint: "Describe the data; an agent writes and runs the query." },
				] },
			{ path: ["data_spec", "template"], label: "Query", type: "code", language: "sql", required: true,
				when: (p) => (str(p, ["data_spec", "mode"]) ?? "sql") === "sql", hint: "Parameters are written {like_this} and bound below." },
			{ path: ["data_spec", "template"], label: "Prefix", type: "text", required: true,
				when: (p) => str(p, ["data_spec", "mode"]) === "s3", hint: "An S3 key template, e.g. docs/{entity}.json." },
			{ path: ["data_spec", "description"], label: "What data", type: "code", language: "text", required: true,
				when: (p) => str(p, ["data_spec", "mode"]) === "agent", hint: "In words, e.g. 'the 5 most recent rows about weather'." },
			{ path: ["data_spec", "params"], label: "Parameters", type: "code", language: "yaml",
				when: (p) => str(p, ["data_spec", "mode"]) !== "agent", hint: "A list of {label, node, path}: each binds a {placeholder} to an upstream step." },
		] },
		{ title: "Options", collapsed: true, fields: [
			{ path: ["data_spec", "table"], label: "Table", type: "text", when: (p) => (str(p, ["data_spec", "mode"]) ?? "sql") === "sql", hint: "When the query's table can't be read from it." },
			{ path: ["data_spec", "output_format"], label: "Output format", type: "enum", default: "jsonl",
				when: (p) => str(p, ["data_spec", "mode"]) !== "s3", options: [{ value: "jsonl", label: "JSONL" }, { value: "json", label: "JSON" }] },
			{ path: ["data_spec", "encoding"], label: "Encoding", type: "text", default: "utf-8", when: (p) => str(p, ["data_spec", "mode"]) === "s3" },
			{ path: ["data_spec", "schema_scope"], label: "Schema", type: "text", when: (p) => str(p, ["data_spec", "mode"]) === "agent", hint: "Limit the agent to one schema." },
			{ path: ["data_spec", "max_steps"], label: "Agent steps", type: "number", min: 1, default: 4, when: (p) => str(p, ["data_spec", "mode"]) === "agent" },
			{ path: ["data_spec", "model"], label: "Agent model", type: "text", when: (p) => str(p, ["data_spec", "mode"]) === "agent" },
		] },
	],
};

const MessageOp: NodeSpec = {
	key: "MessageOp", family: "lumilake-op", label: "Messages",
	summary: "A fixed set of chat messages another model step reads (its 'Messages from a step').",
	subtitleFrom: (p) => {
		const n = Array.isArray(p.messages) ? p.messages.length : 0;
		return n ? `${n} message${n === 1 ? "" : "s"}` : "MessageOp";
	},
	sections: [{ title: "Messages", fields: [
		{ path: ["messages"], label: "Messages", type: "code", language: "yaml", required: true, hint: MESSAGES_HINT,
			placeholder: "- {role: system, content: Be brief.}" },
	] }],
};

const DataOp: NodeSpec = {
	key: "DataOp", family: "lumilake-op", label: "Inline data",
	summary: "Rows written into the workflow itself.",
	subtitleFrom: (p) => {
		const n = Array.isArray(p.data) ? p.data.length : 0;
		return n ? `${n} row${n === 1 ? "" : "s"}` : "inline data";
	},
	sections: [{ title: "Data", fields: [
		{ path: ["data"], label: "Rows", type: "code", language: "yaml", required: true,
			hint: "A list of strings, one per row — a record goes in as its JSON text, e.g. '{\"city\": \"Singapore\"}'." },
	] }],
};

/** A workflow-level input: plain values given per run, or web data lum.id fetches. */
const IO_INPUT: NodeSpec = {
	key: "io.input",
	family: "io",
	label: "Input",
	summary: "What each run starts from: values given per run, or web data lum.id fetches when the run starts (fleet machines have no internet).",
	sections: [
		{
			title: "Web data",
			fields: [
				{
					path: ["address"], label: "Web address", type: "text", required: true,
					placeholder: "https://api.example.com/…",
					hint: "lum.id fetches this when a run starts and hands the text to the steps that read this input. https only, public addresses, up to 512 KB.",
					when: (p) => "address" in p,
					validate: (v) => (typeof v === "string" && /^https:\/\/[^\s/]+\.[^\s]+/.test(v.trim()) ? undefined : "Write a full https:// address."),
				},
			],
		},
		{
			title: "Values",
			fields: [
				{
					path: ["values"], label: "Values", type: "list",
					hint: "One per line: each run gets these rows. To read a web API instead, write one line: fetch:https://…",
					when: (p) => !("address" in p),
				},
			],
		},
	],
};

export const LUMILAKE_REGISTRY: NodeRegistry = {
	"io.input": IO_INPUT,
	LLMChatOp, LLMVisionOp, LLMCompletionOp, ClassificationOp, EmbeddingOp, ImageGenerationOp,
	FormatOp, LambdaOp, HttpFetchOp, DataRetrievalOp, MessageOp, DataOp,
};

/** Seed params for a freshly added op: a new node is valid as it lands (every
 *  shape here passed the home Lumilake's dry run, 2026-12-01). */
export function seedParams(op: string): Params {
	switch (op) {
		case "LLMChatOp":
			return {
				messages: [{ role: "user", content: "" }],
				config: { model: "qwen3.8-27b", max_tokens: 2048, temperature: 0.2, api: {} },
			};
		case "LLMVisionOp":
			return { image_source: "", messages: [{ role: "user", content: "Describe the image." }], config: { model: "Qwen/Qwen2.5-VL-7B-Instruct", max_tokens: 256 } };
		case "LLMCompletionOp":
			return { prompt: "", config: { model: "Qwen/Qwen2.5-0.5B-Instruct", max_tokens: 64 } };
		case "ClassificationOp":
			return { query: "", candidates: "", config: { model: "BAAI/bge-small-en-v1.5" } };
		case "FormatOp":
			return { template: "Hello, {name}!", format_kwargs: {} };
		case "LambdaOp":
			return { fn_name: "fn", code: "def fn(inputs: tuple[str, ...]) -> str:\n    (x,) = inputs\n    return x\n" };
		case "HttpFetchOp":
			return { method: "GET", url: "https://api.example.com/search?q={query}", query: "", config: { timeout_sec: 30, retries: 2 } };
		case "DataRetrievalOp":
			return { data_spec: { type: "lumid", mode: "sql", template: "SELECT 1", output_format: "jsonl" } };
		case "EmbeddingOp":
			return { input: "", config: { model: "BAAI/bge-small-en-v1.5" } };
		case "ImageGenerationOp":
			return { content: "", config: { model: "stabilityai/sdxl-turbo" } };
		case "MessageOp":
			return { messages: [{ role: "system", content: "Answer in one sentence." }] };
		case "DataOp":
			return { data: ["row 1"] };
		default:
			return {};
	}
}
