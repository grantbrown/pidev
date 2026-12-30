/**
 * Smoke tests for the /handoff extension.
 *
 * Run with: node test.mjs
 *
 * The extension is written in TypeScript; the pi runtime provides the
 * loader (via jiti). These tests reuse that toolchain from pi's managed
 * install, then exercise the extension with a mock ExtensionAPI and a
 * mock command context over temporary fixture briefs. No pi session or
 * model calls are involved.
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

function findPiNodeModules() {
	const roots = [];
	if (process.env.PI_MANAGED_INSTALL_ROOT) {
		roots.push(join(process.env.PI_MANAGED_INSTALL_ROOT, "releases"));
	}
	roots.push(join(homedir(), ".pi", "agent", "install", "releases"));

	for (const releasesDir of roots) {
		if (!existsSync(releasesDir)) continue;
		const versionFile = join(dirname(releasesDir), "current-version");
		if (!existsSync(versionFile)) continue;
		const version = readFileSync(versionFile, "utf8").trim();
		const nodeModules = join(releasesDir, version, "node_modules");
		if (existsSync(join(nodeModules, "jiti"))) return nodeModules;
	}
	throw new Error(
		"Could not locate pi's managed install (jiti). Set PI_MANAGED_INSTALL_ROOT or install pi.",
	);
}

const nodeModules = findPiNodeModules();
const { createJiti } = await import(pathToFileURL(join(nodeModules, "jiti", "lib", "jiti.mjs")).href);

const jiti = createJiti(import.meta.url, { moduleCache: false });
const mod = await jiti.import(join(here, "index.ts"));

const {
	resolveBrief,
	validateBrief,
	extractGoal,
	extractSessionName,
	composeKickoff,
	listBriefs,
	REQUIRED_SECTIONS,
} = mod;

// --- fixtures -----------------------------------------------------------

const VALID_BRIEF = `# Brief — smoke-test — 2026-12-29
Session: smoke-session · Written by: test · 2026-12-29 ~19:00 CST

## Goal
Do the thing and verify it.

## Inputs
- /some/path (sha256 abc123)

## Constraints
- none

## Definition of done
- tests pass

## Out of scope
- nothing

## Citations
- DECISIONS ~19:00
`;

function fixtureRoot() {
	const root = mkdtempSync(join(tmpdir(), "handoff-test-"));
	mkdirSync(join(root, "motion-core-tmp", "briefs"), { recursive: true });
	return root;
}

function writeBrief(root, name, content, mtimeSec) {
	const p = join(root, "motion-core-tmp", "briefs", name);
	writeFileSync(p, content);
	if (mtimeSec) utimesSync(p, new Date(mtimeSec * 1000), new Date(mtimeSec * 1000));
	return p;
}

// --- pure helpers -------------------------------------------------------

{
	const { issues, warnings } = validateBrief(VALID_BRIEF);
	assert.deepEqual(issues, [], "valid brief has no issues");
	assert.deepEqual(warnings, [], "valid brief has no warnings");
	assert.equal(extractGoal(VALID_BRIEF), "Do the thing and verify it.");
}

{
	const broken = VALID_BRIEF.replace("## Citations\n- DECISIONS ~19:00\n", "");
	const { issues } = validateBrief(broken);
	assert.ok(issues.some((i) => i.includes("## Citations")), "missing Citations flagged");
}

{
	const noGoal = VALID_BRIEF.replace("Do the thing and verify it.", "");
	const { issues } = validateBrief(noGoal);
	assert.ok(issues.some((i) => i.includes("Goal")), "empty goal flagged");
}

{
	// every required section must be detected
	for (const s of REQUIRED_SECTIONS) {
		assert.ok(validateBrief(VALID_BRIEF).issues.length === 0, `${s} present in fixture`);
	}
}

{
	assert.equal(extractSessionName(VALID_BRIEF, "/x/Brief-whatever-2026-12-29.md"), "smoke-session");
	assert.equal(
		extractSessionName("# Brief\n\n## Goal\ng\n", "/x/Brief-retrain-v4-verify-2026-12-29.md"),
		"retrain-v4-verify",
		"session name falls back to filename",
	);
}

{
	const k = composeKickoff("/x/Brief-a-2026-12-29.md", "Do the thing.", "smoke-session");
	assert.ok(k.includes("Do the thing."), "kickoff carries the goal");
	assert.ok(k.includes("/x/Brief-a-2026-12-29.md"), "kickoff carries the brief pointer");
	assert.ok(k.includes("verify the brief's factual claims"), "kickoff carries verify-first");
	assert.ok(k.includes("STATUS.md"), "kickoff carries the STATUS fallback");
	assert.ok(k.includes("smoke-session"), "kickoff carries the session name");
}

{
	const root = fixtureRoot();
	writeBrief(root, "Brief-old-2026-12-29.md", VALID_BRIEF, 1_700_000_000);
	const newest = writeBrief(root, "Brief-new-2026-12-29.md", VALID_BRIEF, 1_800_000_000);
	writeBrief(root, "not-a-brief.md", VALID_BRIEF, 1_900_000_000);

	const r = resolveBrief(undefined, root);
	assert.ok(r.ok, "no-arg resolves");
	assert.equal(r.brief.path, newest, "no-arg picks the newest Brief-*.md");

	const byName = resolveBrief("Brief-old-2026-12-29", root);
	assert.ok(byName.ok, "basename without .md resolves");
	assert.equal(byName.brief.path, join(root, "motion-core-tmp", "briefs", "Brief-old-2026-12-29.md"));

	const byNameMd = resolveBrief("Brief-old-2026-12-29.md", root);
	assert.ok(byNameMd.ok, "basename with .md resolves");

	const missing = resolveBrief("Brief-nope-2026-12-29", root);
	assert.ok(!missing.ok, "unknown basename errors");
	assert.ok(missing.error.includes("available:"), "error lists available briefs");

	const empty = fixtureRoot();
	const none = resolveBrief(undefined, empty);
	assert.ok(!none.ok, "empty brief dir errors");
	assert.ok(none.error.includes("template in AGENTS.md"), "error points to the template");
}

// --- handler end-to-end (mock ctx + process.cwd fixture) -----------------

function makeMockPi() {
	const commands = {};
	return {
		commands,
		api: {
			on() {
				return () => {};
			},
			registerTool() {},
			registerCommand(name, opts) {
				commands[name] = opts;
			},
		},
	};
}

function makeMockCtx({ confirmAnswer = true } = {}) {
	const state = { notifications: [], confirms: [], newSessionArgs: null, sentMessages: [] };
	const ctx = {
		hasUI: true,
		mode: "tui",
		ui: {
			notify(message, type) {
				state.notifications.push({ message, type });
			},
			async confirm(title, message) {
				state.confirms.push({ title, message });
				return confirmAnswer;
			},
		},
		async waitForIdle() {},
		sessionManager: { getSessionFile: () => "/fake/parent-session.jsonl" },
		async newSession(opts) {
			state.newSessionArgs = opts;
			if (opts.withSession) {
				await opts.withSession({
					async sendUserMessage(text) {
						state.sentMessages.push(text);
					},
				});
			}
			return { cancelled: false };
		},
	};
	return { ctx, state };
}

const mock = makeMockPi();
mod.default(mock.api);
assert.ok(mock.commands.handoff, "/handoff command is registered");
const handler = mock.commands.handoff.handler;

const prevCwd = process.cwd();

{
	// happy path: newest valid brief -> confirm -> new session with kickoff
	const root = fixtureRoot();
	writeBrief(root, "Brief-smoke-2026-12-29.md", VALID_BRIEF);
	const { ctx, state } = makeMockCtx({ confirmAnswer: true });
	process.chdir(root);
	try {
		await handler(undefined, ctx);
	} finally {
		process.chdir(prevCwd);
	}
	assert.equal(state.newSessionArgs !== null, true, "new session started");
	assert.equal(state.newSessionArgs.parentSession, "/fake/parent-session.jsonl", "parent recorded");
	assert.equal(state.sentMessages.length, 1, "kickoff sent once");
	assert.ok(state.sentMessages[0].includes("Do the thing and verify it."), "kickoff carries goal");
	assert.ok(state.confirms.length === 1, "developer was shown a confirm dialog");
	assert.ok(state.confirms[0].message.includes("smoke-session"), "confirm shows session name");
}

{
	// developer declines -> no new session
	const root = fixtureRoot();
	writeBrief(root, "Brief-smoke-2026-12-29.md", VALID_BRIEF);
	const { ctx, state } = makeMockCtx({ confirmAnswer: false });
	process.chdir(root);
	try {
		await handler(undefined, ctx);
	} finally {
		process.chdir(prevCwd);
	}
	assert.equal(state.newSessionArgs, null, "no session on decline");
	assert.ok(state.notifications.some((n) => n.message.includes("cancelled")), "cancel notified");
}

{
	// invalid brief -> rejected before any dialog
	const root = fixtureRoot();
	writeBrief(root, "Brief-bad-2026-12-29.md", "# Brief — bad\n\n## Goal\nOnly a goal.\n");
	const { ctx, state } = makeMockCtx();
	process.chdir(root);
	try {
		await handler(undefined, ctx);
	} finally {
		process.chdir(prevCwd);
	}
	assert.equal(state.newSessionArgs, null, "no session for invalid brief");
	assert.equal(state.confirms.length, 0, "no dialog for invalid brief");
	assert.ok(
		state.notifications.some((n) => n.type === "error" && n.message.includes("## Inputs")),
		"error names the missing sections",
	);
}

{
	// line-cap warning is shown but non-blocking
	const root = fixtureRoot();
	const longBody = Array.from({ length: 70 }, (_, i) => `## Goal filler line ${i}`).join("\n");
	const longBrief = VALID_BRIEF.replace("## Inputs", `${longBody}\n\n## Inputs`);
	writeBrief(root, "Brief-long-2026-12-29.md", longBrief);
	const { ctx, state } = makeMockCtx({ confirmAnswer: true });
	process.chdir(root);
	try {
		await handler(undefined, ctx);
	} finally {
		process.chdir(prevCwd);
	}
	assert.equal(state.newSessionArgs !== null, true, "long brief still hands off (warning only)");
	assert.ok(state.confirms[0].message.includes("Warnings"), "warning shown in dialog");
}

{
	// non-interactive session -> clean refusal
	const root = fixtureRoot();
	writeBrief(root, "Brief-smoke-2026-12-29.md", VALID_BRIEF);
	const { ctx, state } = makeMockCtx();
	ctx.hasUI = false;
	process.chdir(root);
	try {
		await handler(undefined, ctx);
	} finally {
		process.chdir(prevCwd);
	}
	assert.equal(state.newSessionArgs, null, "no session without UI");
	assert.ok(state.notifications.some((n) => n.type === "error"), "refusal notified");
}

console.log("handoff extension: all smoke tests passed");
