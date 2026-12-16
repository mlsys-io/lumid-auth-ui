// failure-triage — classify a workflow's raw error strings into
// actionable categories with a CTA, instead of dumping 220 chars of
// mono text on the user.
//
// Live fixtures this was built against (2026-06-11):
//   - personal-agent hourly_triage: "Google isn't connected yet"  → oauth_google
//   - mbb-ai case_cycle: "cannot import name 'analyst' from 'skills'" → skill_import
//
// `cta.ask` routes the fix into the chat rail (chat is the action
// surface); `cta.to` navigates (e.g. the Google connect page).

export type FailureKind =
	| 'oauth_google'
	| 'oauth_microsoft'
	| 'skill_import'
	| 'missing_secret'
	| 'auth'
	| 'rate_limit'
	| 'llm_backend'
	| 'unknown';

export interface FailureTriage {
	kind: FailureKind;
	/** Short human label, e.g. "Google not connected". */
	label: string;
	/** One sentence: what's wrong and what fixing it unblocks. */
	explanation: string;
	cta?: {
		label: string;
		/** Navigate… */
		to?: string;
		/** …or hand to the chat rail (studio:ask; pre-fills the composer). */
		ask?: string;
	};
}

/** The run a question is about, named ("run 20261215T113235Z of simulate"), else "the latest run". */
export function runRef(loop?: string, run?: string): string {
	if (run) return `run ${run}${loop ? ` of ${loop}` : ''}`;
	return loop ? `the latest run of ${loop}` : 'the latest run';
}

/** The whole error, for a question to the chat: cut only when it is very long, and then says so
 *  (R15 UI/UX 10: the quoted error ended mid-sentence at 200 characters). */
export function quoteError(e: string, max = 1500): string {
	const t = e.trim();
	return t.length <= max ? t : `${t.slice(0, max)} … [${t.length - max} more characters]`;
}

export function triageFailure(error: string, app?: string, loop?: string, run?: string): FailureTriage {
	const e = String(error || '');
	const where = app && loop ? ` in ${app}'s ${loop}` : app ? ` in ${app}` : '';
	const q = quoteError(e);

	if (/google.*(isn't|is not|not).*(connect|authoriz)|invalid_grant|google (token|oauth|credential)/i.test(e)) {
		return {
			kind: 'oauth_google',
			label: 'Google not connected',
			explanation: 'This workflow reads your Gmail/Calendar but the Google connection is missing or expired. Runs will keep failing until it\'s reconnected.',
			cta: { label: 'Connect Google', to: '/studio/account/connect/google' },
		};
	}
	if (/microsoft|outlook.*(connect|authoriz|token)/i.test(e) && /(isn't|is not|not|expired|invalid)/i.test(e)) {
		return {
			kind: 'oauth_microsoft',
			label: 'Microsoft not connected',
			explanation: 'This workflow needs your Microsoft account but the connection is missing or expired.',
			cta: { label: 'Connect Microsoft', to: '/studio/account/connect/microsoft' },
		};
	}
	if (/cannot import name|ModuleNotFoundError|ImportError|skill .* not found|skill card missing|prompt card .* not found/i.test(e)) {
		return {
			kind: 'skill_import',
			label: 'Missing skill or prompt',
			explanation: 'The app references a skill or prompt card that isn\'t installed — usually a skill_imports[] entry that didn\'t get pulled. Updating the app re-pulls its imports.',
			cta: {
				label: 'Fix it',
				ask: `My workflow${where} is failing with: "${q}". Diagnose the missing skill import and fix it (try updating the app to re-pull skill_imports).`,
			},
		};
	}
	// A credential a service REFUSED is not transient — running again won't fix it
	// (2026-11-30: "no PAT-shaped credential" read as "Model backend hiccup …
	// usually transient", because LUMID_LLM_GATEWAY_TOKEN contains "LLM").
	if (/PAT-shaped|no usable credential|not PAT|credential.*(rejected|refused|invalid)|\b401\b|\b403\b|unauthori[sz]ed|forbidden/i.test(e)) {
		return {
			kind: 'auth',
			label: 'Credential refused',
			explanation: 'A service this workflow calls did not accept its credential. This is not a passing glitch — running again gives the same error until the credential is fixed.',
			cta: {
				label: 'Ask what to fix',
				ask: `My workflow${where} failed because a service refused its credential: "${q}". Which service, why, and what fixes it?`,
			},
		};
	}
	if (/missing (api[_ ]?key|secret|token)|API key|credential.* (missing|empty|not set)|env(ironment)? var/i.test(e)) {
		return {
			kind: 'missing_secret',
			label: 'Missing credential',
			explanation: 'A required API key or secret isn\'t configured for this app.',
			cta: {
				label: 'Fix it',
				ask: `My workflow${where} is failing with a missing credential: "${q}". What secret does it need and where do I set it?`,
			},
		};
	}
	if (/429|rate.?limit|quota.*exceed|budget exhausted/i.test(e)) {
		return {
			kind: 'rate_limit',
			label: 'Rate limited',
			explanation: 'An upstream service is rate-limiting this workflow. It usually recovers on its own; consider spacing the schedule out.',
			cta: {
				label: 'Adjust schedule',
				ask: `My workflow${where} is hitting rate limits. Suggest and apply a less aggressive schedule.`,
			},
		};
	}
	if (/IncompleteRead|claude exited|no text \(stream\)|\bLLM\b|model.*(offline|unavailable)|\b503\b/i.test(e)) {
		return {
			kind: 'llm_backend',
			label: 'Model backend hiccup',
			explanation: 'The LLM backend dropped or refused a call mid-run. These are usually transient — the next scheduled run often succeeds.',
			cta: {
				label: 'Run again now',
				ask: `My workflow${where} failed with an LLM backend error ("${q}"). Fire a one-off run now and tell me if it recovers.`,
			},
		};
	}
	return {
		kind: 'unknown',
		label: 'Run failed',
		explanation: 'The last run failed and hasn\'t recovered yet.',
		cta: {
			label: 'Diagnose in chat',
			ask: `My workflow${where} is failing with: "${q}". Look at ${runRef(loop, run)} and tell me what's wrong and how to fix it.`,
		},
	};
}
