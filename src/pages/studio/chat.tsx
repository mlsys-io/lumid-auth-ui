// /studio — the AI chat as THE main surface (claude.ai layout).
// /studio/chat/:id — the same surface with one saved thread opened by URL.
// Thin route wrapper; all behavior lives in StudioChat.
//
// First landing (lib/first-landing, 2026-12-20): a person with no app and no saved chat who opens
// /studio for the first time in this browser is sent to the start page (/onboarding/domain) instead.
// The chat renders meanwhile; the check never blocks it, and a failed read sends no one anywhere.

import { useEffect } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";

import { StudioChat } from "@/components/StudioChat";
import { me } from "@/api/me";
import { useAuth } from "@/hooks/useAuth";
import { FIRST_LANDING_PATH, decideLanding, landingDecided, markLandingDecided } from "@/lib/first-landing";

function useFirstLanding(enabled: boolean) {
	const { user } = useAuth();
	const navigate = useNavigate();
	const userId = user?.id;
	useEffect(() => {
		if (!enabled || userId === undefined || landingDecided(userId)) return;
		let live = true;
		const count = (p: Promise<number>) => p.catch(() => null);
		Promise.all([
			count(me.listApps().then((r) => (r.apps || []).length)),
			count(me.chats().then((r) => (r.chats || []).length)),
		]).then(([apps, chats]) => {
			if (!live) return;
			const landing = decideLanding(apps, chats);
			if (landing === null) return; // unknown: decide on a later visit
			markLandingDecided(userId);
			if (landing === "wizard") navigate(FIRST_LANDING_PATH, { replace: true });
		});
		return () => { live = false; };
	}, [enabled, userId, navigate]);
}

export default function StudioChatHome() {
	// Present only on /studio/chat/:id. StudioChat treats it as "open this
	// thread"; without it the component keeps its own last-thread behaviour.
	const { id } = useParams<{ id: string }>();
	const { search } = useLocation();
	// Only the bare home: a thread link or an ask (?ask=, ?q=) is somewhere the person meant to go.
	useFirstLanding(!id && !search);
	return <StudioChat threadId={id} />;
}
