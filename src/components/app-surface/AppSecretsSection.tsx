// App credentials — the pure-UI path for the secrets an app declares in its
// xpcloud.yaml `config_schema`. Values are AES-256-GCM encrypted server-side
// (app_secrets table), NEVER returned to the browser (only `is_set`), and
// injected into the cycle env by the scheduler at run time (keyed 1:1 to env
// var names). This is what lets a user run an app end-to-end without touching
// a terminal: paste the key here → Run now → it works.
//
// config_schema is best-effort (the manage panel loads it from the installed
// xpcloud.yaml when reachable). Any already-set secret NOT in the schema is
// still shown so it can be rotated/removed, and a free-form row lets a user
// add a key the schema didn't declare.

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { KeyRound, Check, Loader2, Trash2, Plus, Sparkles, Copy, X } from "lucide-react";
import { me } from "@/api/me";

// Keys that get the guided "Connect Claude" pop-out login window instead of a
// bare paste field. Anthropic has no third-party OAuth (we can't own the
// redirect), so the flow is: run `claude setup-token` (subscription) → paste
// the sk-ant-oat01 token → we verify it live against Anthropic + store only if
// it authenticates. Also accepts an sk-ant-api03 API key.
const CLAUDE_KEYS = new Set(["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"]);

function ClaudeConnectModal({
	app,
	fieldKey,
	onClose,
	onSaved,
}: {
	app: string;
	fieldKey: string;
	onClose: () => void;
	onSaved: () => void;
}) {
	const [token, setToken] = useState("");
	const [busy, setBusy] = useState(false);
	const [result, setResult] = useState<{ valid: boolean; reason: string } | null>(null);
	const cmd = "claude setup-token";

	const verifyAndSave = async () => {
		const v = token.trim();
		if (!v) return;
		setBusy(true);
		setResult(null);
		try {
			const r = await me.verifyClaude(app, v, fieldKey);
			setResult({ valid: r.valid, reason: r.reason });
			if (r.valid && r.stored) {
				toast.success("Claude connected — token verified and saved");
				onSaved();
				onClose();
			} else if (r.valid) {
				toast.success("Token verified");
				onSaved();
			} else {
				toast.error(`Token rejected: ${r.reason}`);
			}
		} catch (e) {
			setResult({ valid: false, reason: e instanceof Error ? e.message : String(e) });
			toast.error("Verification failed");
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/40 p-4" onClick={onClose}>
			<div className="w-full max-w-lg rounded-xl bg-card p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
				<div className="flex items-center gap-2 mb-3">
					<Sparkles className="w-4 h-4 text-gold-500" />
					<h3 className="text-body font-semibold text-ink-900">Connect Claude</h3>
					<button onClick={onClose} className="ml-auto p-1 rounded-lg text-ink-600 hover:bg-ink-100">
						<X className="w-4 h-4" />
					</button>
				</div>
				<p className="text-meta text-ink-600 mb-3">
					Run this in a terminal (needs a Claude subscription), sign in when the browser opens,
					then paste the <code className="text-micro">sk-ant-oat01-…</code> token it prints.
					An <code className="text-micro">sk-ant-api03-…</code> API key from{" "}
					<a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer"
						className="text-gold-600 underline">console.anthropic.com</a> works too.
				</p>
				<div className="flex items-center gap-2 mb-3 rounded-lg bg-ink-900 px-3 py-2">
					<code className="flex-1 text-caption font-mono text-gold-700">{cmd}</code>
					<button
						onClick={() => { navigator.clipboard?.writeText(cmd); toast.success("Copied"); }}
						className="p-1 rounded text-ink-600 hover:text-white" title="Copy">
						<Copy className="w-3.5 h-3.5" />
					</button>
				</div>
				<textarea
					value={token}
					onChange={(e) => setToken(e.target.value)}
					placeholder="paste sk-ant-oat01-… or sk-ant-api03-…"
					rows={3}
					className="w-full px-3 py-2 text-caption font-mono rounded-lg border border-ink-200 focus:outline-none focus:ring-2 focus:ring-gold-400/20 focus:border-gold-400 resize-none"
				/>
				{result && (
					<p className={`mt-2 text-caption ${result.valid ? "text-gold-700" : "text-brick-600"}`}>
						{result.valid ? "✓ Verified" : `✗ ${result.reason}`}
					</p>
				)}
				<div className="mt-3 flex items-center justify-end gap-2">
					<button onClick={onClose} className="px-3 py-1.5 text-sm rounded-lg border border-ink-200 hover:bg-ink-50">
						Cancel
					</button>
					<button
						onClick={verifyAndSave}
						disabled={busy || !token.trim()}
						className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg bg-ink-900 text-white disabled:opacity-40"
					>
						{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
						Verify &amp; Save
					</button>
				</div>
			</div>
		</div>
	);
}

export type ConfigField = {
	key: string;
	label?: string;
	description?: string;
	secret?: boolean;
	required?: boolean;
};

type SecretRow = { key: string; is_set: boolean; preview?: string; updated_at?: string };

export default function AppSecretsSection({
	app,
	schema,
}: {
	app: string;
	schema?: ConfigField[];
}) {
	const [rows, setRows] = useState<SecretRow[]>([]);
	const [draft, setDraft] = useState<Record<string, string>>({});
	const [busy, setBusy] = useState<string | null>(null);
	const [customKey, setCustomKey] = useState("");
	const [customVal, setCustomVal] = useState("");
	const [err, setErr] = useState("");
	const [claudeModal, setClaudeModal] = useState<string | null>(null); // fieldKey when open

	const reload = useCallback(() => {
		me.listSecrets(app)
			.then((r) => setRows(r.secrets ?? []))
			.catch((e) => setErr(e instanceof Error ? e.message : String(e)));
	}, [app]);
	useEffect(() => { reload(); }, [reload]);

	const isSet = (k: string) => rows.find((r) => r.key === k)?.is_set ?? false;
	const preview = (k: string) => rows.find((r) => r.key === k)?.preview ?? "";

	const save = async (key: string, value: string) => {
		if (!value) return;
		setBusy(key);
		try {
			await me.putSecret(app, key, value);
			toast.success(`Saved ${key}`);
			setDraft((d) => ({ ...d, [key]: "" }));
			reload();
		} catch (e) {
			toast.error(`Save failed: ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			setBusy(null);
		}
	};

	const remove = async (key: string) => {
		setBusy(key);
		try {
			await me.deleteSecret(app, key);
			toast.success(`Removed ${key}`);
			reload();
		} catch (e) {
			toast.error(`Remove failed: ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			setBusy(null);
		}
	};

	// Declared secret fields (schema) + any set-but-undeclared keys (rotate/remove).
	const declared = (schema ?? []).filter((f) => f.secret !== false && f.key);
	const declaredKeys = new Set(declared.map((f) => f.key));
	// `__`-prefixed keys are the PLATFORM's own per-app caches (e.g. the
	// brokered compute credential, `__lumilake_compute_pat_cache`), written by
	// identity, not by the user. Listing one — with its masked value — directly
	// under "never shown again" read as a leaked secret to a researcher
	// (2026-09-25). They stay stored and working; they are just not user-editable.
	const extras = rows
		.filter((r) => !declaredKeys.has(r.key) && !r.key.startsWith("__"))
		.map((r) => r.key);

	const Field = ({ f }: { f: ConfigField }) => (
		<div className="rounded-lg border border-ink-200 p-3">
			<div className="flex items-center gap-2 mb-1">
				<span className="text-meta font-medium text-ink-800">{f.label || f.key}</span>
				{f.required && <span className="text-brick-600 text-micro">required</span>}
				{isSet(f.key) ? (
					<span className="inline-flex items-center gap-1 text-micro text-gold-700">
						<Check className="w-3 h-3" /> set
						{preview(f.key) && (
							<code className="ml-1 text-micro text-ink-600 font-mono" title="stored value (masked)">{preview(f.key)}</code>
						)}
					</span>
				) : (
					<span className="text-micro text-ember-600">not set</span>
				)}
				<code className="ml-auto text-micro text-ink-600 font-mono">{f.key}</code>
			</div>
			{f.description && <p className="text-caption text-ink-600 mb-2">{f.description}</p>}
			{CLAUDE_KEYS.has(f.key) && (
				<button
					onClick={() => setClaudeModal(f.key)}
					className="mb-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-caption rounded-lg bg-gradient-to-r from-gold-500 to-ember-500 text-white hover:opacity-90"
				>
					<Sparkles className="w-3.5 h-3.5" /> Connect Claude…
				</button>
			)}
			<div className="flex flex-wrap items-center gap-2">
				<input
					type="password"
					autoComplete="off"
					value={draft[f.key] ?? ""}
					onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
					placeholder={isSet(f.key) ? "•••••••• (enter a new value to replace)" : "paste value"}
					className="min-w-0 flex-1 basis-40 px-3 py-1.5 text-sm rounded-lg border border-ink-200 bg-card focus:outline-none focus:ring-2 focus:ring-gold-400/20 focus:border-gold-400"
				/>
				<button
					onClick={() => save(f.key, draft[f.key] ?? "")}
					disabled={busy === f.key || !(draft[f.key] ?? "").trim()}
					className="px-3 py-1.5 text-sm rounded-lg bg-ink-900 text-white disabled:opacity-40"
				>
					{busy === f.key ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
				</button>
				{isSet(f.key) && (
					<button onClick={() => remove(f.key)} disabled={busy === f.key} title="Remove"
						className="p-1.5 rounded-lg text-ink-600 hover:text-brick-600 hover:bg-brick-50">
						<Trash2 className="w-4 h-4" />
					</button>
				)}
			</div>
		</div>
	);

	return (
		<section className="space-y-3" data-guide="app.credentials">
			<div className="flex items-start gap-2">
				<KeyRound className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-600" aria-hidden />
				<div className="min-w-0">
					<h2 className="text-meta font-semibold text-ink-900">Credentials</h2>
					<p className="text-caption text-ink-600">
						Keys this app needs to run. Values are encrypted, never shown again, and passed to the
						app as environment variables when a run starts.
					</p>
				</div>
			</div>

			{declared.length === 0 && extras.length === 0 && (
				<p className="text-caption text-ink-600">
					This app declares no credentials — add one below only if you know it needs it.
				</p>
			)}

			<div className="space-y-2">
				{declared.map((f) => <Field key={f.key} f={f} />)}
				{extras.map((k) => <Field key={k} f={{ key: k, secret: true, label: k }} />)}
			</div>

			{/* Free-form add (for keys the schema didn't declare) */}
			<div className="rounded-lg border border-dashed border-ink-300 p-3">
				{/* Wraps at phone width (390 px overflowed by the fixed key box). */}
				<div className="flex flex-wrap items-center gap-2">
					<input
						value={customKey}
						onChange={(e) => setCustomKey(e.target.value)}
						placeholder="KEY (env var name)"
						className="w-48 min-w-0 max-w-full px-3 py-1.5 text-sm rounded-lg border border-ink-200 font-mono"
					/>
					<input
						type="password"
						autoComplete="off"
						value={customVal}
						onChange={(e) => setCustomVal(e.target.value)}
						placeholder="value"
						className="min-w-0 flex-1 basis-40 px-3 py-1.5 text-sm rounded-lg border border-ink-200"
					/>
					<button
						onClick={() => {
							const k = customKey.trim().toUpperCase();
							if (k && customVal) { save(k, customVal); setCustomKey(""); setCustomVal(""); }
						}}
						disabled={!customKey.trim() || !customVal}
						className="inline-flex items-center gap-1 px-3 py-1.5 text-sm rounded-lg border border-ink-200 hover:bg-ink-50 disabled:opacity-40"
					>
						<Plus className="w-3.5 h-3.5" /> Add
					</button>
				</div>
			</div>

			{err && <p className="text-caption text-brick-600">{err}</p>}

			{claudeModal && (
				<ClaudeConnectModal
					app={app}
					fieldKey={claudeModal}
					onClose={() => setClaudeModal(null)}
					onSaved={reload}
				/>
			)}
		</section>
	);
}
