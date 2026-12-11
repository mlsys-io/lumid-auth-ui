// What renting an AMD 395 box actually gives you, said where the rows are.
//
// These boxes are FlowMesh workers on AMD's network, not sandbox nodes: no sandbox-control, no
// k3s. A "sandbox" here is one FlowMesh SSH task, so it behaves unlike the home/office/NUS ones
// and this text must travel with every list that can show one.

export const AMD_SITE = "amd";

export const AMD_SHELL_LIMITS: string[] = [
	"One session per box, and it takes the whole machine (3 boxes, one Radeon 8060S each, 128 GB memory shared with the CPU). No GPU slicing or limits.",
	"Nothing is kept: files are lost when the session ends or the worker restarts. No /home, no datasets, no public ports, no choice of image (the ROCm worker image).",
	"Connect only through the AMD jump host, so it needs your own AMD access. The command in the Connect column does not work from lum.id.",
	"The session runs as the worker's own account and can read its credentials. Admin only, and for personal research: AMD's rules forbid renting these boxes to anyone else.",
];

export function AmdShellNotice() {
	return (
		<div className="rounded-lg border border-ember-200 bg-ember-50 px-4 py-3 text-meta text-ember-800"
			data-testid="amd-shell-notice">
			<p className="font-medium text-ember-800">AMD 395 boxes work differently from other sandboxes</p>
			<ul className="mt-1 list-disc space-y-0.5 pl-5">
				{AMD_SHELL_LIMITS.map((t) => <li key={t}>{t}</li>)}
			</ul>
		</div>
	);
}
