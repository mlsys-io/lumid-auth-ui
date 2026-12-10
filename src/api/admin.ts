import apiClient from './client';
import type { DataResponse } from './types';
import type { AdminStorageQuota } from '@/lib/storage-words';

export interface InvitationCode {
	code: string;
	note?: string;
	/**
	 * Space-separated access grants applied when the code is redeemed,
	 * e.g. "lumid:write". Surfaced in the list because once a code confers
	 * entitlement rather than mere signup, "what does this code do" is no
	 * longer answerable from the note field.
	 */
	scopes?: string;
	max_uses: number;
	uses_remaining: number;
	expires_at?: string;
	revoked_at?: string;
	last_used_at?: string;
	created_at: string;
}

export interface MintInviteReq {
	count?: number;
	max_uses?: number;
	note?: string;
	ttl_days?: number;
	/**
	 * Space-separated scopes, e.g. "lumid:write findata:read". Redeeming writes
	 * these as durable user_access_grants rows, which is how an operator hands
	 * out an entitlement a user cannot self-grant WITHOUT any credential passing
	 * through their hands. The server validates at mint and refuses wildcards.
	 */
	scopes?: string;
}

export async function mintInvitations(req: MintInviteReq): Promise<{ codes: InvitationCode[]; total: number }> {
	const r = await apiClient.post<DataResponse<{ codes: InvitationCode[]; total: number }>>(
		'/api/v1/admin/invitation-codes',
		req
	);
	return r.data.data;
}

export async function listInvitations(status = 'active'): Promise<{ codes: InvitationCode[]; total: number }> {
	const r = await apiClient.get<DataResponse<{ codes: InvitationCode[]; total: number }>>(
		'/api/v1/admin/invitation-codes',
		{ params: { status } }
	);
	return r.data.data;
}

export async function revokeInvitation(code: string): Promise<void> {
	await apiClient.delete(`/api/v1/admin/invitation-codes/${encodeURIComponent(code)}`);
}

// ── Per-person storage quota (operator only; services batch 2, 2026-12-11) ──
// GET  /api/v1/admin/storage-quota?email=  → {email, sub, quota_bytes, quota_source, used_bytes, as_of}
// PATCH /api/v1/admin/storage-quota {email, gb}  (gb null = back to Lumid's default)

function unwrap<T>(body: unknown): T {
	const b = body as { data?: T } | T;
	return (b && typeof b === 'object' && 'data' in (b as object) ? (b as { data: T }).data : b) as T;
}

export async function getStorageQuota(email: string): Promise<AdminStorageQuota> {
	const r = await apiClient.get('/api/v1/admin/storage-quota', { params: { email: email.trim() } });
	return unwrap<AdminStorageQuota>(r.data);
}

export async function setStorageQuota(email: string, gb: number | null): Promise<AdminStorageQuota> {
	const r = await apiClient.patch('/api/v1/admin/storage-quota', { email: email.trim(), gb });
	return unwrap<AdminStorageQuota>(r.data);
}
