/**
 * /handoff — session handoff via a written brief.
 *
 * The human-gated ("A") half of the handoff-brief convention
 * (CameraProject AGENTS.md, "Handoff briefs"; decision recorded in
 * DECISIONS.md 2026-12-29). The agent composes; the human triggers
 * and confirms. An agent-triggered handoff tool is deliberately NOT
 * registered — the /new boundary is a human judgment checkpoint, and
 * the context thresholds stay a human gate (see the DECISIONS entry
 * for why option B was deferred).
 *
 * Flow: /handoff [brief]
 *   1. Resolve the brief: the argument (absolute path, path relative
 *      to cwd, or a basename inside motion-core-tmp/briefs/), or the
 *      newest Brief-*.md in <cwd>/motion-core-tmp/briefs/.
 *   2. Validate: the section headings of the AGENTS.md template must
 *      all be present and the Goal section must be non-empty.
 *   3. Compose the four-element kickoff (goal; pointer to the brief;
 *      verify-the-facts-first; STATUS fallback).
 *   4. Show brief + composed kickoff in a confirm dialog (with a
 *      warning if the brief exceeds the convention line cap).
 *   5. On confirmation, start a fresh session (parent recorded) and
 *      send the kickoff as its first message.
 *
 * REQUIRED_SECTIONS must stay in sync with the AGENTS.md template.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Where briefs live, relative to the project root (AGENTS.md). */
export const BRIEF_DIR = join("motion-core-tmp", "briefs");

/** Section headings every brief must carry (AGENTS.md template). */
export const REQUIRED_SECTIONS = [
	"## Goal",
	"## Inputs",
	"## Constraints",
	"## Definition of done",
	"## Out of scope",
	"## Citations",
] as const;

/** Convention cap from AGENTS.md; above the warn line it reads as a Plan doc. */
export const LINE_CAP = 40;
export const LINE_WARN = 60;

export interface ResolvedBrief {
	path: string;
	content: string;
}

type ResolveResult =
	| { ok: true; brief: ResolvedBrief }
	| { ok: false; error: string };

/** Line-anchored heading check (headings are exact, e.g. "## Goal"). */
export function hasSection(content: string, heading: string): boolean {
	return content.split("\n").some((l) => l.trim() === heading);
}

/** Newest-first list of Brief-*.md in a directory (empty if none/missing). */
export function listBriefs(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((f) => f.startsWith("Brief-") && f.endsWith(".md"))
		.map((f) => join(dir, f))
		.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
}

/**
 * Resolve the brief to hand off. `arg` may be an absolute path, a path
 * relative to `cwd`, or a basename (with or without .md) inside the
 * project's brief directory; empty means "newest brief in the brief
 * directory".
 */
export function resolveBrief(arg: string | undefined, cwd: string): ResolveResult {
	const dir = join(cwd, BRIEF_DIR);
	let candidate: string | undefined;

	if (arg && arg.trim()) {
		const a = arg.trim();
		if (isAbsolute(a)) {
			candidate = a;
		} else if (existsSync(resolve(cwd, a))) {
			candidate = resolve(cwd, a);
		} else {
			const named = join(dir, a.endsWith(".md") ? a : `${a}.md`);
			if (existsSync(named)) candidate = named;
		}
		if (!candidate) {
			const found = listBriefs(dir);
			return {
				ok: false,
				error:
					`no brief matching "${a}"` +
					(found.length
						? `; available: ${found.map((f) => basename(f)).join(", ")}`
						: `; no briefs found in ${BRIEF_DIR}/ yet`),
			};
		}
	} else {
		const briefs = listBriefs(dir);
		if (briefs.length === 0) {
			return {
				ok: false,
				error: `no briefs found in ${BRIEF_DIR}/ — write one first (template in AGENTS.md, "Handoff briefs")`,
			};
		}
		candidate = briefs[0];
	}

	if (!existsSync(candidate)) return { ok: false, error: `no brief at ${candidate}` };
	try {
		return { ok: true, brief: { path: candidate, content: readFileSync(candidate, "utf8") } };
	} catch (err) {
		return { ok: false, error: `could not read ${candidate}: ${String(err)}` };
	}
}

/** Validate a brief against the template. Returns issues (blocking) and warnings (non-blocking). */
export function validateBrief(content: string): { issues: string[]; warnings: string[] } {
	const issues: string[] = [];
	const warnings: string[] = [];
	for (const section of REQUIRED_SECTIONS) {
		if (!hasSection(content, section)) issues.push(`missing section: ${section}`);
	}
	if (!extractGoal(content)) issues.push("Goal section is empty");
	const lineCount = content.split("\n").length;
	if (lineCount > LINE_WARN) {
		warnings.push(
			`${lineCount} lines — above the ${LINE_CAP}-line convention cap; this reads as a Plan document, not a brief`,
		);
	}
	return { issues, warnings };
}

/** First non-empty line of the Goal section, or null. */
export function extractGoal(content: string): string | null {
	const lines = content.split("\n");
	const i = lines.findIndex((l) => l.trim() === "## Goal");
	if (i === -1) return null;
	for (let j = i + 1; j < lines.length; j++) {
		const t = lines[j].trim();
		if (t.startsWith("## ")) break;
		if (t) return t;
	}
	return null;
}

/** Intended session name: the "Session:" header field, else derived from the filename. */
export function extractSessionName(content: string, briefPath: string): string {
	const m = content.match(/^Session:\s*([^\s·]+)/m);
	if (m) return m[1];
	const base = basename(briefPath);
	const mm = base.match(/^Brief-(.+)-\d{4}-\d{2}-\d{2}\.md$/);
	return mm ? mm[1] : base.replace(/\.md$/, "");
}

/** The four-element kickoff (AGENTS.md, "Handoff briefs"). */
export function composeKickoff(briefPath: string, goal: string, sessionName: string): string {
	return [
		`Handoff brief: ${briefPath}`,
		"",
		`Goal: ${goal}`,
		"",
		"First action: verify the brief's factual claims (file shas, git HEAD, service state) before acting — the brief is a curated cache; the system of record is the top block of STATUS.md and DECISIONS.md. If the brief is missing, stale, or contradicts verified state, resume from the top STATUS block instead and tell the developer.",
		"",
		`Then proceed per the brief, following AGENTS.md working style. Intended session name: ${sessionName}.`,
	].join("\n");
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("handoff", {
		description:
			"Hand off to a fresh session via a handoff brief (validates + confirms; optional brief argument)",
		handler: async (args, ctx) => {
			if (!ctx.hasUI) {
				ctx.ui.notify("/handoff needs an interactive session (TUI)", "error");
				return;
			}
			await ctx.waitForIdle();

			const resolved = resolveBrief(args, process.cwd());
			if (!resolved.ok) {
				ctx.ui.notify(resolved.error, "error");
				return;
			}
			const { path: briefPath, content } = resolved.brief;

			const { issues, warnings } = validateBrief(content);
			if (issues.length > 0) {
				ctx.ui.notify(
					`brief not valid — ${issues.join("; ")}. Template: AGENTS.md, "Handoff briefs".`,
					"error",
				);
				return;
			}

			const goal = extractGoal(content)!;
			const sessionName = extractSessionName(content, briefPath);
			const kickoff = composeKickoff(briefPath, goal, sessionName);

			const warnText = warnings.length
				? `\n\nWarnings:\n- ${warnings.join("\n- ")}`
				: "";
			const ok = await ctx.ui.confirm(
				"Start handoff?",
				`Brief: ${briefPath}\nSession: ${sessionName}\n\nKickoff:\n---\n${kickoff}\n---${warnText}\n\nStart a fresh session with this kickoff?`,
			);
			if (!ok) {
				ctx.ui.notify("handoff cancelled", "info");
				return;
			}

			const parentSession = ctx.sessionManager.getSessionFile() ?? undefined;
			const result = await ctx.newSession({
				parentSession,
				withSession: async (nctx) => {
					await nctx.sendUserMessage(kickoff);
				},
			});
			// On success the current session is replaced — do not touch ctx
			// afterwards. Only a cancelled switch leaves us here intact.
			if (result.cancelled) {
				ctx.ui.notify("handoff cancelled (session switch refused)", "info");
			}
		},
	});
}
