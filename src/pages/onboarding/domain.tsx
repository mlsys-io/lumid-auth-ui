// /onboard — the start page, and a new person's first landing in Studio (lib/first-landing).
// /onboarding, /onboarding/domain and /onboarding/welcome redirect here (the file keeps its old name).
//
// ONE card since 2026-12-20 (operator: "remove other 3 scenarios, just onboarding"): Learn Lumid.
// It installs the onboarding app (an install already there is kept) and opens it with its guide
// running in the Studio rail (components/guide). Once that guide is started here, or the account
// has saved progress for it, the card says "Resume guide". Lumen tokens; data-surface=studio
// scopes it (hooks/useStudioSurface). The Trading / Daily Life / Consulting cards and their
// one-shot first runs are gone; /onboarding/ready stays mounted for old links.

import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { GraduationCap, ArrowRight, Loader2, AlertCircle } from "lucide-react";
import { me, MeApiError, waitForIntent } from "@/api/me";
import { cn } from "@/lib/utils";
import { ONBOARDING_APP } from "@/lib/guide";
import { markLandingDecided } from "@/lib/first-landing";
import { useAuth } from "@/hooks/useAuth";
import { PageContainer } from "@/components/ui/page-container";
import { startGuide, useActiveGuide, useSavedProgress } from "@/components/guide/useGuide";

export default function OnboardingDomain() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeGuide = useActiveGuide();
  // "Resume guide" when the guide runs in this browser OR the account has progress saved for it
  // (a fresh browser, or a reinstall: the progress lives on the account, components/guide/useGuide).
  const savedOnAccount = useSavedProgress(ONBOARDING_APP.appName, ONBOARDING_APP.guide);
  const runningHere = activeGuide?.app === ONBOARDING_APP.appName && activeGuide.guide === ONBOARDING_APP.guide;
  const resumable = runningHere || savedOnAccount;

  // Seeing this page is the first landing: Studio's home never sends the person here again.
  useEffect(() => { markLandingDecided(user?.id); }, [user?.id]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const installed = await me.listApps()
        .then((r) => r.apps.some((a) => a.name === ONBOARDING_APP.appName && a.status === "ready"))
        .catch(() => false);
      // Saved progress does not mean the app is still installed (it may have been removed): install whenever it is missing.
      if (!installed) {
        const { intent_id } = await me.installApp(ONBOARDING_APP.slug, "local");
        await waitForIntent(intent_id, { timeoutMs: 90_000 });
      }
      startGuide(ONBOARDING_APP.appName, ONBOARDING_APP.guide, ONBOARDING_APP.slug);
      navigate(`/studio/apps/${encodeURIComponent(ONBOARDING_APP.appName)}`);
    } catch (e) {
      setError(e instanceof MeApiError ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-background py-12 sm:py-16">
      <PageContainer width="read" className="mx-auto">
        <div className="mb-8 text-center">
          <h1 className="font-display text-h2 text-ink-900">Welcome to Lumid</h1>
          <p className="mt-2 text-body text-ink-600">
            Start with the guided tutorial. You need no API key, no card and no GPU of your own.
          </p>
        </div>

        {error && (
          <div role="alert" className="mb-6 flex items-center gap-2 rounded-md border border-brick-100 bg-brick-50 px-3 py-2 text-meta text-brick-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            Couldn't set that up: {error}
          </div>
        )}

        <button
          type="button"
          data-domain="learn"
          disabled={busy}
          onClick={start}
          className={cn(
            "w-full rounded-lg border bg-card p-6 text-left shadow-e1 transition-[border-color,box-shadow] duration-180 ease-lumen lumen-press",
            "hover:border-gold-300 hover:shadow-e2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500/40 disabled:cursor-not-allowed",
            busy ? "border-gold-400 shadow-e2" : "border-ink-200",
          )}
        >
          <div className="mb-3 inline-flex rounded-md bg-gold-50 p-2 text-gold-700">
            <GraduationCap className="h-5 w-5" />
          </div>
          {/* The guide's own estimate ("Learn Lumid in about an hour", guide/lumid-101.yaml `about`) until a measured time exists. */}
          <h2 className="font-display text-title text-ink-900">Learn Lumid in about an hour</h2>
          <p className="mt-1.5 text-body text-ink-600">
            Your first AI research, step by step. Run four example workflows, then build and improve your own.
            A guide at the top of the chat shows you each control, or does it for you.
          </p>
          <div className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-md bg-gold-700 px-4 text-meta font-medium text-white shadow-e1">
            {busy ? (
              <><Loader2 className="h-4 w-4 animate-spin" />Setting up…</>
            ) : (
              <>{resumable ? "Resume guide" : "Start the guide"}<ArrowRight className="h-3.5 w-3.5" /></>
            )}
          </div>
        </button>

        <p className="mt-8 text-center text-caption text-ink-500">
          Or <Link to="/studio" className="text-gold-700 hover:underline">skip to Studio</Link>. The tutorial stays in the marketplace.
        </p>
      </PageContainer>
    </div>
  );
}
