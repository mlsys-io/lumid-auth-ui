// GuideAwareToaster — the app's one Toaster, placed clear of the guide.
//
// Under the 56 px header, not on it (a toast covered the header's Guide button, 2026-12-20 pass). On a desktop with
// a guide open, the guide's step sits at the top of the right-hand rail, so toasts come in at the top centre instead
// of over its title (2026-12-21 fresh-user pass: "Installed" covered the step being read). A phone's guide is a
// bottom sheet, so the top stays theirs.

import { Toaster } from "sonner";
import { useActiveGuide } from "@/components/guide/useGuide";
import { useIsNarrow } from "@/hooks/useIsNarrow";

export default function GuideAwareToaster() {
	const active = useActiveGuide();
	const narrow = useIsNarrow();
	const clear = !!active?.open && !narrow;
	return <Toaster richColors position={clear ? "top-center" : "top-right"} offset={{ top: 68, right: 16 }} mobileOffset={{ top: 64 }} />;
}
