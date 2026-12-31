// ChatRail — the collapsible, drag-resizable docked-chat panel.
//
// Extracted from StudioWorkspace so /studio/data can dock the same chat
// without a second copy of the width/drag/narrow/persist logic. Two copies of
// a localStorage key is how they silently drift (see appChatMap.ts for the
// same reasoning applied to the per-app resume map).
//
// The rail is a flex SIBLING of the page content, so it renders as a fragment:
// the panel itself plus the panel toggle, portaled into the top strip's right
// cluster (`topstrip-ws-right`) so the surface keeps a single header row.

import { markRailMounted } from "@/components/chat/askBus";
import { GUIDE_OPEN_CHAT, GUIDE_STEP_ASIDE, markRailPresent, setGuideSlot, setRailTopVisible } from "@/lib/rail-top";
import { useActiveGuide } from "@/components/guide/useGuide";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PanelRightClose, MessageSquare, X } from "lucide-react";
import { StudioChat } from "@/components/StudioChat";
import { usePortalTarget } from "@/hooks/usePortalTarget";
import { useIsNarrow } from "@/hooks/useIsNarrow";
import { cn } from "@/lib/utils";

// Chat rail width. The rail was hardcoded `w-[400px] xl:w-[460px]` and could
// not be resized — while StudioChat carried a full, unreachable resize
// implementation (width state, bounds, drag handler, persistence) that nothing
// rendered, left behind when the chat became a centered column. So the feature
// looked implemented, in the wrong component, and did nothing.
//
// The width belongs HERE, because this is the element that has it: the rail is
// the parent, and StudioChat fills whatever it is given. Same storage key and
// bounds as the orphaned code, so anyone who had dragged it before the layout
// change gets their width back.
const WIDTH_KEY = "studio_chat_width_v1";
const MIN_WIDTH = 320;
const MAX_WIDTH = 720;
const DEFAULT_WIDTH = 460;

export const WS_CHAT_OPEN_KEY = "studio_ws_chat_open";

// Events StudioChat handles that mean "show me the chat". Each must open the
// rail when it is hidden, or the click that sent it does nothing.
// studio:ask too (2026-11-30): an ask from this page opens the hidden rail here
// instead of the shell sending the person to /studio (askBus isRailMounted).
const CHAT_EVENTS = ["studio:new-app-chat", "studio:open-chat", "studio:open-session", "studio:ask"] as const;

export default function ChatRail({
	groundApp,
	enabled = true,
	openKey = WS_CHAT_OPEN_KEY,
	top,
	greetingInTop = false,
	defaultOpen = true,
}: {
	/** App slug (or virtual scope key) the conversation is grounded on. */
	groundApp: string;
	/** Whether the rail may render at all — e.g. the workspace has no app yet. */
	enabled?: boolean;
	/**
	 * localStorage key for the open/closed preference. Defaulted so the app
	 * workspace keeps its existing key; other surfaces pass their own so
	 * hiding the chat on one doesn't hide it everywhere. The WIDTH is
	 * deliberately shared — one drag sets the rail width everywhere.
	 */
	openKey?: string;
	/** Rendered above the chat, in the same column — e.g. <RunningNow />, so
	 *  live work stays beside the conversation about it. */
	top?: ReactNode;
	/** No greeting block in the empty chat: its composer offers one good question instead (StudioChat `noGreeting`). */
	greetingInTop?: boolean;
	/** Open state before the person has ever toggled it on this surface. */
	defaultOpen?: boolean;
}) {
	const [chatOpen, setChatOpen] = useState<boolean>(() => {
		try {
			const v = localStorage.getItem(openKey);
			return v === null ? defaultOpen : v !== "0";
		} catch { return defaultOpen; }
	});
	useEffect(() => { try { localStorage.setItem(openKey, chatOpen ? "1" : "0"); } catch { /* ignore */ } }, [openKey, chatOpen]);

	// Low-width: auto-hide the chat panel so the center has room (derived
	// override — never writes the persisted pref). On narrow it starts hidden;
	// the toggle opens it for the session (it then takes over, full width).
	const isNarrow = useIsNarrow(1024);
	// Arriving with a thread to open (a Recent row stashes studio_open_chat_v1
	// and navigates here): the chat must be visible or the stash waits unseen
	// behind a closed rail. Read once, on mount; StudioChat consumes the stash.
	const [arrivingWithThread] = useState(() => {
		try { return !!sessionStorage.getItem("studio_open_chat_v1"); } catch { return false; }
	});
	useEffect(() => { if (arrivingWithThread) setChatOpen(true); }, [arrivingWithThread]);
	const [narrowChatOpen, setNarrowChatOpen] = useState(arrivingWithThread);
	useEffect(() => { if (!isNarrow) setNarrowChatOpen(false); }, [isNarrow]);
	const chatVisible = enabled && (isNarrow ? narrowChatOpen : chatOpen);

	// The guide sits at the top of this column (GuideHost portals into the slot below). Starting or resuming it,
	// or pressing its bar, shows the rail; on a desktop a guide already open shows it too, so the guide is never
	// left behind a hidden rail. On a phone the rail covers the page, so it opens only when asked, and steps
	// aside for Show me so the ring can be seen.
	const guideOpen = !!useActiveGuide()?.open;
	useEffect(() => {
		if (!enabled) return;
		const unmark = markRailPresent();
		const open = () => { if (isNarrow) setNarrowChatOpen(true); else setChatOpen(true); };
		const aside = () => { if (isNarrow) setNarrowChatOpen(false); };
		window.addEventListener(GUIDE_OPEN_CHAT, open);
		window.addEventListener(GUIDE_STEP_ASIDE, aside);
		return () => { unmark(); window.removeEventListener(GUIDE_OPEN_CHAT, open); window.removeEventListener(GUIDE_STEP_ASIDE, aside); };
	}, [enabled, isNarrow]);
	useEffect(() => { if (enabled && guideOpen && !isNarrow) setChatOpen(true); }, [enabled, guideOpen, isNarrow]);
	const guideSlotRef = useCallback((el: HTMLDivElement | null) => setGuideSlot(el), []);
	// Tell the page whether the rail's top panel is on screen (see lib/rail-top).
	useEffect(() => { setRailTopVisible(chatVisible && !!top); return () => setRailTopVisible(false); }, [chatVisible, top]);
	const toggleChat = () => { if (isNarrow) setNarrowChatOpen((v) => !v); else setChatOpen((v) => !v); };

	// Events addressed to the docked chat — "New chat in <app>" and a Recent
	// row on the page you are already on both dispatch one instead of
	// navigating — were silently dropped while the rail was hidden: StudioChat
	// is not mounted then, so nothing listens. Reported 2026-09-22 as "New chat
	// did not open a composer; selecting the conversation did not reopen it".
	// Open the rail, hold the event, and replay it once StudioChat is mounted.
	const pendingRef = useRef<Event | null>(null);
	const visibleRef = useRef(chatVisible);
	visibleRef.current = chatVisible;
	useEffect(() => {
		if (!enabled) return;
		const onChatEvent = (e: Event) => {
			if (visibleRef.current || pendingRef.current) return;
			const d = (e as CustomEvent).detail;
			pendingRef.current = new CustomEvent(e.type, { detail: d });
			if (isNarrow) setNarrowChatOpen(true); else setChatOpen(true);
		};
		for (const t of CHAT_EVENTS) window.addEventListener(t, onChatEvent);
		const unmark = markRailMounted();
		return () => { unmark(); for (const t of CHAT_EVENTS) window.removeEventListener(t, onChatEvent); };
	}, [enabled, isNarrow]);
	// Child effects run before the parent's, so StudioChat's listeners are
	// attached by the time this fires for the commit that mounted it.
	useEffect(() => {
		if (!chatVisible || !pendingRef.current) return;
		const ev = pendingRef.current;
		pendingRef.current = null;
		window.dispatchEvent(ev);
	}, [chatVisible]);

	// Chat-panel toggle lives in the top strip (single header row).
	const chatTarget = usePortalTarget("topstrip-ws-right", enabled);

	// Rail width + drag-to-resize.
	const [width, setWidth] = useState<number>(() => {
		try {
			const n = parseInt(localStorage.getItem(WIDTH_KEY) || "", 10);
			return Number.isFinite(n) && n >= MIN_WIDTH && n <= MAX_WIDTH ? n : DEFAULT_WIDTH;
		} catch { return DEFAULT_WIDTH; }
	});
	const [resizing, setResizing] = useState(false);
	useEffect(() => {
		// Persist on release, not on every pointermove — a drag is ~100 events
		// and localStorage writes are synchronous.
		if (resizing) return;
		try { localStorage.setItem(WIDTH_KEY, String(width)); } catch { /* ignore */ }
	}, [resizing, width]);

	const startResize = useCallback((e: React.PointerEvent) => {
		e.preventDefault();
		setResizing(true);
		const startX = e.clientX;
		const startW = width;
		const onMove = (ev: PointerEvent) => {
			// Handle sits on the rail's LEFT edge and the rail is right-anchored,
			// so dragging left GROWS it — hence startX - clientX, not the reverse.
			setWidth(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, startW + (startX - ev.clientX))));
		};
		const onUp = () => {
			setResizing(false);
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	}, [width]);

	// Double-click the handle restores the default — the only way back from a
	// width dragged to an extreme without hunting for the pixel.
	const resetWidth = useCallback(() => setWidth(DEFAULT_WIDTH), []);

	// While dragging, hold the resize cursor and kill text selection GLOBALLY.
	// Without this the cursor reverts the moment the pointer leaves the 3px
	// handle — which it does immediately — and the drag selects the transcript
	// text it passes over. Cleanup restores both, including on unmount mid-drag.
	useEffect(() => {
		if (!resizing) return;
		const { body } = document;
		const prevCursor = body.style.cursor;
		const prevSelect = body.style.userSelect;
		body.style.cursor = "col-resize";
		body.style.userSelect = "none";
		return () => {
			body.style.cursor = prevCursor;
			body.style.userSelect = prevSelect;
		};
	}, [resizing]);

	return (
		<>
			{chatVisible && (
				<div
					className={cn("relative flex-shrink-0 flex flex-col min-h-0 bg-background", isNarrow && "w-full")}
					// Inline width, not a class: the value is a dragged number, and
					// Tailwind cannot generate arbitrary classes at runtime. On narrow
					// the rail takes over full width, so the drag width does not apply.
					style={isNarrow ? undefined : { width }}
				>
					{!isNarrow && (
						<div
							onPointerDown={startResize}
							onDoubleClick={resetWidth}
							role="separator"
							aria-orientation="vertical"
							aria-label="Resize chat panel (double-click to reset)"
							title="Drag to resize · double-click to reset"
							// 3px of hit area straddling the border, pulled left by half
							// its width so it sits ON the seam rather than beside it.
							// Wider than it looks: a 1px target is unhittable.
							className={cn(
								"absolute left-0 top-0 h-full w-[3px] -ml-[1px] z-10 cursor-col-resize",
								"hover:bg-ink-200 transition-colors",
								resizing && "bg-ink-300",
							)}
						/>
					)}
					{/* On a phone the rail takes over the whole app, so it carries its own
					    obvious way back — the top-strip toggle alone was a 16px icon
					    (2026-11-28 sweep, #9). */}
					{isNarrow && (
						<div className="flex items-center justify-between gap-2 px-3 pt-2 pb-1 border-b border-border flex-shrink-0">
							<span className="text-meta font-medium text-ink-900">Chat</span>
							<button type="button" onClick={() => setNarrowChatOpen(false)} aria-label="Close chat"
								className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-border bg-card text-meta text-ink-700 hover:text-ink-900 hover:bg-muted transition-colors">
								<X className="w-4 h-4" aria-hidden /> Close
							</button>
						</div>
					)}
					<div className="flex-1 min-h-0 flex flex-col px-3 py-3">
						{/* A hairline between the panel above (Running) and the chat,
						    edge to edge of the rail (2026-11-27). */}
						{/* `empty:hidden`: when the panel renders nothing (nothing running) the
						    wrapper and its separator go too. */}
						{/* The guide first, then Running and the app's tiles, then the chat (2026-12-20). The two panels above
						    give way (each scrolls inside itself) before the chat drops under its floor. */}
						<div ref={guideSlotRef} data-rail-guide className="-mx-3 mb-3 flex min-h-0 flex-shrink flex-col border-b border-ink-200 px-3 empty:hidden" />
						{/* `has-[>[data-rail-empty]]:hidden`: a top that renders but has nothing to show (RailTop) takes no strip. */}
						{top && <div data-rail-top className="-mx-3 mb-3 flex min-h-0 flex-shrink flex-col overflow-hidden border-b border-ink-200 px-3 empty:hidden has-[>[data-rail-empty]]:hidden">{top}</div>}
						<div className="flex min-h-[min(40dvh,22rem)] flex-1 flex-col">
							<StudioChat docked groundApp={groundApp} noGreeting={greetingInTop} />
						</div>
					</div>
				</div>
			)}

			{/* Chat toggle, portaled into the top strip's right cluster. */}
			{chatTarget && createPortal(
				<button onClick={toggleChat} title={chatVisible ? "Hide chat" : "Show chat"} aria-label={chatVisible ? "Hide chat" : "Show chat"}
					className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
					{chatVisible ? <PanelRightClose className="w-4 h-4" /> : <MessageSquare className="w-4 h-4" />}
				</button>,
				chatTarget,
			)}
		</>
	);
}
