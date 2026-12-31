// "Continue with Google", the same on the login and the sign-up page. A Google account that has no Lumid account yet
// gets one on the way back (pages/auth/callback), so both pages start the same flow.
import { Button } from '../ui/button';
import { Separator } from '../ui/separator';
import { GOOGLE_CLIENT_ID } from '../../config/env';
import { encodeOAuthState } from '../auth-guard';

const OAUTH_REDIRECT_URI = `${window.location.origin}/auth/callback`;

// Generate random state for CSRF protection
function generateRandomState(): string {
	const array = new Uint8Array(32);
	window.crypto.getRandomValues(array);
	return Array.from(array, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Initiate Google OAuth flow. Packs a validated ?return_to into the OAuth
// `state` (alongside the CSRF nonce) so the post-login destination survives
// the Google round-trip — see encodeOAuthState/decodeOAuthState.
function initiateGoogleLogin() {
	const nonce = generateRandomState();

	// Store ONLY the nonce in sessionStorage; the callback compares it to the
	// nonce decoded from the round-tripped state.
	sessionStorage.setItem('oauth_state', nonce);

	const returnTo = new URLSearchParams(window.location.search).get('return_to');
	const state = encodeOAuthState(nonce, returnTo);

	const params = new URLSearchParams({
		client_id: GOOGLE_CLIENT_ID,
		redirect_uri: OAUTH_REDIRECT_URI,
		response_type: 'code',
		scope: 'email profile',
		access_type: 'offline',
		prompt: 'consent',
		state: state,
	});
	// Redirect to Google OAuth
	window.location.href = `https://accounts.google.com/o/oauth2/auth?${params.toString()}`;
}

/** The button and its divider; nothing when Google sign-in is not configured. */
export function GoogleButton({ disabled }: { disabled?: boolean }) {
	if (!GOOGLE_CLIENT_ID) return null;
	return (
		<>
			<Button variant="outline" className="w-full h-12" onClick={initiateGoogleLogin} disabled={disabled} type="button">
				<svg className="w-5 h-5 mr-2" viewBox="0 0 24 24">
		<path
			fill="#4285F4"
			d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
		/>
		<path
			fill="#34A853"
			d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
		/>
		<path
			fill="#FBBC05"
			d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
		/>
		<path
			fill="#EA4335"
			d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
		/>
	</svg>
				Continue with Google
			</Button>
			<div className="relative">
				<div className="absolute inset-0 flex items-center">
					<Separator className="w-full" />
				</div>
				<div className="relative flex justify-center text-xs uppercase">
					<span className="bg-card px-2 text-ink-600">Or continue with email</span>
				</div>
			</div>
		</>
	);
}
