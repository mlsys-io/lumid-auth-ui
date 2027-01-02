// The two things a person can send into a turn that is at work (CONTRACT section I.2 and I.3). `stream` is the turn's
// stream_id. Plain browser requests with the session cookie: an answer is never given with a token.

import type { Answer } from './claudeChat';
import type { Attachment } from './types';

const post = (stream: string, what: 'answer' | 'steer', body: unknown): Promise<{ status: number; code?: string }> =>
	fetch(`/api/v1/me/agent/chat/${encodeURIComponent(stream)}/${what}`, {
		method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
	}).then(async (r) => ({ status: r.status, code: r.ok ? undefined : (await r.json().catch(() => null))?.code }), () => ({ status: 0 }));

/** ok; over = nobody waits for this answer any more; elsewhere = it was answered before; failed = try again. */
export async function sendAnswer(stream: string, turn: string, askId: string, a: Answer): Promise<'ok' | 'over' | 'elsewhere' | 'failed'> {
	const { status: s, code } = await post(stream, 'answer', { turn_id: turn, ask_id: askId, ...a });
	return s >= 200 && s < 300 ? 'ok' : s === 409 && code !== 'over' ? 'elsewhere' : s === 409 || s === 404 ? 'over' : 'failed';
}

/** True when Claude has it. False = the caller sends it as the next message, so nothing is lost. */
export async function steer(stream: string, turn: string, text: string, images: Attachment[]): Promise<boolean> {
	const { status: s } = await post(stream, 'steer', { turn_id: turn, text, ...(images.length ? { images: images.flatMap((a) => (a.kind === 'image' ? [{ name: a.name, mime: a.mime, data_b64: a.dataB64 }] : [])) } : {}) });
	return s >= 200 && s < 300;
}
