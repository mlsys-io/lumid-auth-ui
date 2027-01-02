// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { fieldBoxLabel, fieldBoxName, fieldBoxNameWithLabel } from "./field-box-name";

const cases: [string, string, string][] = [
	["a moved box shows its new name", fieldBoxName("denmark"), "stockholm"],
	["the other moved box too", fieldBoxName("nightly-dk"), "stavanger"],
	["and the one that left San Jose", fieldBoxName("sjo"), "sydney"],
	["other boxes keep their label", fieldBoxName("chicago"), "chicago"],
	["an inherited object key is not a name", fieldBoxName("constructor"), "constructor"],
	["the picker shows name and label", fieldBoxNameWithLabel("denmark"), "stockholm (label: denmark)"],
	["an unmoved box is not repeated", fieldBoxNameWithLabel("nyc"), "nyc"],
	["a typed name gives the label", fieldBoxLabel(" Stockholm "), "denmark"],
	["a typed label stays", fieldBoxLabel("nightly-dk"), "nightly-dk"],
	["empty stays empty", fieldBoxLabel("  "), ""],
];

export const caseCount = cases.length;
export function run(): number {
	let failed = 0;
	for (const [name, got, want] of cases) {
		if (got === want) continue;
		failed++;
		console.error(`FAIL field-box-name: ${name}: expected "${want}", got "${got}"`);
	}
	return failed;
}
