// /onboard — the start page, and a new person's first landing in Studio (lib/first-landing).
// /onboarding, /onboarding/domain and /onboarding/welcome redirect here (the file keeps its old name).
//
// ONE card since 2026-12-20 (operator: "remove other 3 scenarios, just onboarding"): Learn Lumid.
// It installs the onboarding app (an install already there is kept) and opens it with its guide
// running in the Studio rail (components/guide). Once that guide is started the card says
// "Resume guide". The Trading / Daily Life / Consulting cards and their one-shot first runs are gone;
// /onboarding/ready stays mounted for old links.

import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { GraduationCap, ArrowRight, Loader2, AlertCircle } from "lucide-react";
import { me, MeApiError, waitForIntent } from "@/api/me";
import { cn } from "@/lib/utils";
import { ONBOARDING_APP } from "@/lib/guide";
import { markLandingDecided } from "@/lib/first-landing";
import { useAuth } from "@/hooks/useAuth";
import { startGuide, useActiveGuide } from "@/components/guide/useGuide";

export default function OnboardingDomain() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeGuide = useActiveGuide();
  const resumable = activeGuide?.app === ONBOARDING_APP.appName && activeGuide.guide === ONBOARDING_APP.guide;

  // Seeing this page is the first landing: Studio's home never sends the person here again.
  useEffect(() => { markLandingDecided(user?.id); }, [user?.id]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const installed = await me.listApps()
        .then((r) => r.apps.some((a) => a.name === ONBOARDING_APP.appName && a.status === "ready"))
        .catch(() => false);
      if (!installed && !resumable) {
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
    <div className="min-h-screen bg-slate-50 py-12 px-4">
      <div className="max-w-xl mx-auto">
        <div className="text-center mb-8">
          <h1 className="text-2xl font-semibold tracking-tight">Welcome to Lumid</h1>
          <p className="text-slate-600 mt-2">
            Start with the guided tutorial. You need no API key, no card and no GPU of your own.
          </p>
        </div>

        {error && (
          <div className="mb-6 text-sm rounded border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            Couldn't set that up: {error}
          </div>
        )}

        <button
          data-domain="learn"
          disabled={busy}
          onClick={start}
          className={cn(
            "w-full text-left rounded-lg bg-white border-2 p-6 transition-all",
            "hover:border-indigo-400 hover:shadow-md disabled:cursor-not-allowed",
            busy ? "border-indigo-500 shadow-lg" : "border-slate-200",
          )}
        >
          <div className="inline-flex p-2 rounded-md bg-indigo-100 text-indigo-700 mb-3">
            <GraduationCap className="w-5 h-5" />
          </div>
          {/* The guide's own estimate ("Learn Lumid in about an hour", guide/lumid-101.yaml `about`) until a measured time exists. */}
          <h3 className="font-medium">Learn Lumid in about an hour</h3>
          <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
            Your first AI research, step by step. Run four example workflows, then build and improve your own.
            A guide at the top of the chat shows you each control, or does it for you.
          </p>
          <div className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700">
            {busy ? (
              <><Loader2 className="w-4 h-4 animate-spin" />Setting up…</>
            ) : (
              <>{resumable ? "Resume guide" : "Start the guide"}<ArrowRight className="w-3.5 h-3.5" /></>
            )}
          </div>
        </button>

        <p className="text-xs text-slate-500 text-center mt-8">
          Or <Link to="/studio" className="text-indigo-600 hover:underline">skip to Studio</Link>. The tutorial stays in the marketplace.
        </p>
      </div>
    </div>
  );
}
