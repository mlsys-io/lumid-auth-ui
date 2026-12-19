// /onboarding/domain — 4 cards (Trading / Daily Life / Research / Learn Lumid). Click
// installs the domain's default app + triggers an immediate one-shot
// cycle. On success: navigate to /onboarding/ready which polls until
// the first artifact lands. The Learn card instead installs the onboarding
// app and opens its guide in the Studio rail (components/guide); once a
// guide is started the card says "Resume guide".

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { TrendingUp, Sun, FlaskConical, GraduationCap, ArrowRight, Loader2, AlertCircle } from "lucide-react";
import { me, MeApiError, waitForIntent } from "@/api/me";
import { cn } from "@/lib/utils";
import { ONBOARDING_APP } from "@/lib/guide";
import { startGuide, useActiveGuide } from "@/components/guide/useGuide";

interface DomainCard {
  id: "trading" | "daily" | "research" | "learn";
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  blurb: string;
  // Default app to install, FULLY QUALIFIED as "<owner_sub>/<name>".
  //
  // Never a bare name. An install intent records this slug verbatim, and
  // identity recovers the bundle's author from it; a bare name leaves no owner
  // to recover, so it falls back to the CALLER's sub, whose repo does not
  // exist. The install still reports ready and then every surface 404s.
  //
  // Identity now rescues a bare name by resolving it on xpcloud, but that only
  // works while exactly one public repo carries it — and two owners already
  // publish "auto-quant" and two publish "mbb-ai", so the rescue correctly
  // refuses to guess for precisely the apps this page installs. Qualifying here
  // does not depend on global name uniqueness at all.
  appSlug: string;
  // Local install directory name — what /me/apps lists and what runLoopNow and
  // /onboarding/ready match on. NOT the slug: those take the bare name.
  appName: string;
  // Loop to one-shot immediately after install. Optional: an interactive app
  // has nothing to pre-compute, and mbb-consultant's only loop is @trigger and
  // documents "never call run_loop_now to respond to a person".
  firstLoop?: { app: string; loop: string };
  needsGoogle?: boolean;
  /** Opens this guide (guide/<id>.yaml in the app) in the Studio guide rail after install. */
  guide?: string;
}

const DOMAINS: DomainCard[] = [
  {
    id: "trading",
    icon: TrendingUp,
    title: "Trading",
    blurb: "Auto-research crypto markets, draft trades, watch a daily leaderboard.",
    appSlug: "a3f48236-ffe9-4fb9-9548-6e044d5cd9c7/auto-quant",
    appName: "auto-quant",
    firstLoop: { app: "auto-quant", loop: "crypto_lqa" },
  },
  {
    id: "daily",
    icon: Sun,
    title: "Daily Life",
    blurb: "Morning brief over your email + calendar. A philosopher reflection over coffee.",
    appSlug: "a3f48236-ffe9-4fb9-9548-6e044d5cd9c7/personal-agent",
    appName: "personal-agent",
    firstLoop: { app: "personal-agent", loop: "morning_brief" },
    needsGoogle: true,
  },
  {
    id: "research",
    icon: FlaskConical,
    title: "Consulting & research",
    blurb: "Be interviewed on real consulting cases and scored against their ground truth — or put your own question to an analyst.",
    // Was mbb-ai, which ships NO ui/ at all: the card installed an agent whose
    // Studio page is an empty shell. mbb-consultant is the same casebook with a
    // real surface (case browser, Review queue, Results table).
    appSlug: "db86775d-91b1-4752-802f-926039ae648f/mbb-consultant",
    appName: "mbb-consultant",
    // No one-shot: this app answers in the chat, so there is no cycle to wait
    // on. Its only loop is @trigger-scheduled and its own description says it
    // "runs asynchronously and returns nothing to the conversation".
  },
  {
    // Onboarding v0.2 (contract C6): the tutorial app, walked with the guide rail instead of pages to read.
    // No one-shot: the guide's first runs are the person's own presses.
    id: "learn",
    icon: GraduationCap,
    // The guide's own estimate ("Learn Lumid in about an hour", guide/lumid-101.yaml `about`) until a measured time exists.
    title: "Learn Lumid in about an hour",
    blurb: "Build your first AI scientist, step by step. A guide beside every page shows you each control, or does it for you.",
    appSlug: ONBOARDING_APP.slug,
    appName: ONBOARDING_APP.appName,
    guide: ONBOARDING_APP.guide,
  },
];

export default function OnboardingDomain() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeGuide = useActiveGuide();
  const resumable = (d: DomainCard) => !!d.guide && activeGuide?.app === d.appName && activeGuide.guide === d.guide;

  const pick = async (d: DomainCard) => {
    setBusy(d.id);
    setError(null);
    // The guide card: install once (an install already there is kept), then open the rail on the app.
    if (d.guide) {
      try {
        const installed = await me.listApps().then((r) => r.apps.some((a) => a.name === d.appName && a.status === "ready")).catch(() => false);
        if (!installed && !resumable(d)) {
          const { intent_id } = await me.installApp(d.appSlug, "local");
          await waitForIntent(intent_id, { timeoutMs: 90_000 });
        }
        startGuide(d.appName, d.guide, d.appSlug);
        navigate(`/studio/apps/${encodeURIComponent(d.appName)}`);
      } catch (e) {
        setError(e instanceof MeApiError ? e.message : String(e));
        setBusy(null);
      }
      return;
    }
    try {
      // 1. Install the app (intent queue → scheduler picks it up).
      const { intent_id } = await me.installApp(d.appSlug, "local");
      await waitForIntent(intent_id, { timeoutMs: 90_000 });

      // 2. Fire a one-shot of the first loop so the user has a real
      //    artifact when they land on /onboarding/ready.
      if (d.firstLoop) {
        try {
          await me.runLoopNow(d.firstLoop.app, d.firstLoop.loop);
        } catch {
          // Non-fatal — the next scheduled cycle will fire anyway.
        }
      }

      // 3. If the app needs an external connection (Google for daily),
      //    detour to that flow before /ready. P0 routes through the
      //    existing /dashboard/account/connect/google page.
      if (d.needsGoogle) {
        navigate("/studio/account/connect/google?return_to=/onboarding/ready");
        return;
      }
      // No loop to wait on → land the user IN the app rather than parking them
      // on a progress page that would poll for a cycle that is never coming and
      // time out after three minutes. For an app you talk to, the app IS the
      // first artifact. /ready matches on the bare name, so pass appName.
      if (!d.firstLoop) {
        navigate(`/studio/apps/${encodeURIComponent(d.appName)}`);
        return;
      }
      navigate(`/onboarding/ready?app=${encodeURIComponent(d.appName)}&loop=${encodeURIComponent(d.firstLoop.loop)}`);
    } catch (e) {
      setError(e instanceof MeApiError ? e.message : String(e));
      setBusy(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-12 px-4">
      <div className="max-w-3xl mx-auto">
        <div className="text-center mb-10">
          <h1 className="text-2xl font-semibold tracking-tight">What do you want Lumid to do for you?</h1>
          <p className="text-slate-600 mt-2">
            Pick a starting point — personal, consulting, or systems research — or
            learn Lumid step by step. Or assemble your own creation in your words.
            You can add more later.
          </p>
        </div>

        {error && (
          <div className="mb-6 text-sm rounded border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            Couldn't set that up: {error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {DOMAINS.map((d) => {
            const isBusy = busy === d.id;
            const isLocked = busy !== null && busy !== d.id;
            const Icon = d.icon;
            return (
              <button
                key={d.id}
                data-domain={d.id}
                disabled={busy !== null}
                onClick={() => pick(d)}
                className={cn(
                  "text-left rounded-lg bg-white border-2 p-5 transition-all",
                  "hover:border-indigo-400 hover:shadow-md",
                  "disabled:cursor-not-allowed",
                  isBusy && "border-indigo-500 shadow-lg",
                  isLocked && "border-slate-200 opacity-40",
                  !isBusy && !isLocked && "border-slate-200",
                )}
              >
                <div className="inline-flex p-2 rounded-md bg-indigo-100 text-indigo-700 mb-3">
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="font-medium">{d.title}</h3>
                <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">{d.blurb}</p>
                {d.needsGoogle && (
                  <p className="text-[11px] text-amber-700 mt-2">Connects to Gmail + Calendar</p>
                )}
                <div className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700">
                  {isBusy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Setting up…
                    </>
                  ) : (
                    <>
                      {d.guide ? (resumable(d) ? "Resume guide" : "Start the guide") : "Set me up"}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <p className="text-xs text-slate-500 text-center mt-8">
          Or <a
            href={`/app?ask=${encodeURIComponent("Help me set up Lumid for my situation — ask me a few questions about what I want to automate, then install what fits.")}`}
            className="text-indigo-600 hover:underline"
          >
            tell me what you want done in your own words
          </a>{" "}
          — I'll set it up via chat. Or <a href="https://xp.io" target="_blank" rel="noreferrer" className="text-slate-600 hover:underline">skip and browse the marketplace</a>.
        </p>
      </div>
    </div>
  );
}
