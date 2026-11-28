// check-hooks.mjs — no React hook below a component's early return.
//
//   node scripts/check-hooks.mjs
//
// A hook after `if (…) return …;` runs on some renders and not others, and
// React throws #310 ("Rendered more hooks than during the previous render").
// It crashed the MBB app home twice (2026-11-28, 2026-11-29), both times in
// ResearchMap, both caught only by the visual gate on nightly. There is no
// eslint here, so this is the one rule we need, done with the TS parser:
// for every function whose name starts with a capital (a component) or "use"
// (a hook), once a top-level statement has returned, a later top-level
// statement that CALLS useX(...) is reported.

import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ts = createRequire(import.meta.url)("typescript");

async function* walk(dir) {
	for (const e of await readdir(dir, { withFileTypes: true })) {
		const p = join(dir, e.name);
		if (e.isDirectory()) yield* walk(p);
		else if (/\.tsx?$/.test(e.name) && !/\.test\./.test(e.name)) yield p;
	}
}

const isHookName = (s) => /^use[A-Z0-9]/.test(s);
const isComponentOrHook = (s) => /^[A-Z]/.test(s) || isHookName(s);

// Does this statement return (at its own level or in a nested if/else/block)?
// Returns inside nested functions don't count.
function returns(n) {
	let found = false;
	const visit = (x) => {
		if (found) return;
		if (ts.isReturnStatement(x)) { found = true; return; }
		if (ts.isFunctionLike(x) || ts.isClassLike(x)) return;
		ts.forEachChild(x, visit);
	};
	visit(n);
	return found;
}

// Hook calls in this statement, not inside a nested function.
function hookCalls(n, sf) {
	const out = [];
	const visit = (x) => {
		if (ts.isFunctionLike(x)) return;
		if (ts.isCallExpression(x)) {
			const e = x.expression;
			const name = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "React" ? e.name.text : "";
			if (isHookName(name)) out.push({ name, line: sf.getLineAndCharacterOfPosition(x.getStart(sf)).line + 1 });
		}
		ts.forEachChild(x, visit);
	};
	visit(n);
	return out;
}

const problems = [];
for await (const file of walk(join(root, "src"))) {
	const src = await readFile(file, "utf8");
	if (!/\buse[A-Z]/.test(src)) continue;
	const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
	const check = (name, body) => {
		if (!body || !ts.isBlock(body) || !isComponentOrHook(name)) return;
		let returned = null;
		for (const st of body.statements) {
			if (returned) for (const h of hookCalls(st, sf)) problems.push(`${relative(root, file)}:${h.line}  ${h.name}() in ${name} runs after the return on line ${returned}`);
			if (!returned && returns(st)) returned = sf.getLineAndCharacterOfPosition(st.getStart(sf)).line + 1;
		}
	};
	const visit = (n) => {
		if (ts.isFunctionDeclaration(n) && n.name) check(n.name.text, n.body);
		else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
			let f = n.initializer;
			// memo(...) / forwardRef(...) wrappers
			while (ts.isCallExpression(f) && f.arguments.length) f = f.arguments[0];
			if (ts.isArrowFunction(f) || ts.isFunctionExpression(f)) check(n.name.text, f.body);
		}
		ts.forEachChild(n, visit);
	};
	visit(sf);
}

if (problems.length) {
	console.error(`check-hooks: ${problems.length} hook(s) after an early return (React #310):`);
	for (const p of problems) console.error("  " + p);
	process.exit(1);
}
console.log("check-hooks: ok");
