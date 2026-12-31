// app-template.test.ts — New app from a template: one form, drawn from the template's own fields.
import { asTemplates, templateFieldsShown, templateDefaults, templateProblems, templateBody, templateAppName, templateEffort } from "./app-template";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const TPL = { templates: [{
	id: "analyst", app: "mbb-consultant", owner: "o", title: "Analyst agent on a dataset", about: "…", fields: [
		{ name: "title", label: "Name", default: "My Analyst Lab" },
		{ name: "data", label: "Data", default: "mbb-casebook", choices: [{ value: "mbb-casebook", label: "MBB Casebook Cases" }] },
		{ name: "agents.analyst.title", label: "Agent name", default: "My analyst" },
		{ name: "agents.analyst.model", label: "Model", default: "claude-sonnet-4-6", choices: ["claude-sonnet-4-6", "claude-haiku-4-5"] },
		{ name: "agents.analyst.prompt", label: "Prompt", default: "You are a consultant.\nBe concise." },
	],
}, { id: "", app: "x" }] };

check("a template's one form: ≤4 fields on show, the prompt under More, every default prefilled", () => {
	const [t] = asTemplates(TPL);
	eq(asTemplates(TPL).length, 1, "a malformed template is left out");
	const { main, more } = templateFieldsShown(t);
	eq(main.map((f) => f.name), ["title", "data", "agents.analyst.title", "agents.analyst.model"]);
	eq(more.map((f) => f.name), ["agents.analyst.prompt"]);
	eq(t.fields[3].choices.map((c) => c.label), ["Claude Sonnet 4.6", "Claude Haiku 4.5"]);
	eq(templateEffort(t), { shown: 4, mustType: 0 });
	const v = templateDefaults(t);
	const name = templateAppName(t, v, []);
	eq(name, "my-analyst-lab");
	eq(templateProblems(t, v, name, []), []);
	eq(templateProblems(t, { ...v, "agents.analyst.model": "qwen" }, name, []), ["Model: pick one of the choices."]);
	eq(templateBody(t, v, name), { name: "my-analyst-lab", title: "My Analyst Lab", template: { app: "mbb-consultant", owner: "o", id: "analyst" },
		fields: { title: "My Analyst Lab", data: "mbb-casebook", "agents.analyst.title": "My analyst", "agents.analyst.model": "claude-sonnet-4-6", "agents.analyst.prompt": "You are a consultant.\nBe concise." } });
});

check("a template that ships with Lumid: no owner travels, and its app gets a private repository", () => {
	const [t] = asTemplates({ templates: [{ app: "lumid", owner: "", id: "workspace", title: "Workspace", private_repo: true, fields: [{ name: "title", label: "Name", default: "Workspace" }] }] });
	eq(t.privateRepo, true);
	eq(templateBody(t, templateDefaults(t), "workspace"), { name: "workspace", title: "Workspace", template: { app: "lumid", id: "workspace" }, fields: { title: "Workspace" } });
	eq(asTemplates(TPL)[0].privateRepo, undefined, "only when it says so");
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) { try { c.run(); } catch (e) { failed++; console.error(`✗ app-template: ${c.name}\n  ${(e as Error).message}`); } }
	return failed;
}
