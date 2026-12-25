import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { SessionManager } from "../../coding-agent/src/core/session-manager.ts";

it("reopens both branches of one session without leaking a sibling result", () => {
	const output = process.env.L6_TRACE_DIR;
	if (!output) throw new Error("Missing output");
	const load = (name: string): Message[] => JSON.parse(readFileSync(join(import.meta.dirname, `${name}.json`), "utf8"));
	const good = load("normal");
	const bad = load("missing");
	expect(good[0]).toEqual(bad[0]);
	const dir = mkdtempSync(join(tmpdir(), "pi-l6-"));
	const session = SessionManager.create(dir, dir);
	const file = session.getSessionFile();
	if (!file) throw new Error("Expected a local session");
	try {
		const root = session.appendMessage(good[0]);
		session.appendMessage(good[1]);
		const success = session.appendMessage(good[2]);
		session.branch(root);
		session.appendMessage(bad[1]);
		const failure = session.appendMessage(bad[2]);
		const raw = readFileSync(file, "utf8");
		const manager = SessionManager.open(file, dir);
		const snapshot = (source: SessionManager, leaf: string, expected: Message[]) => {
			expect(source.getLeafId()).toBe(leaf);
			const messages = source.buildSessionContext().messages;
			expect(messages).toEqual(expected);
			return { leaf, ids: source.getBranch().map((e) => e.id), messages };
		};
		const reopened = snapshot(manager, failure, bad);
		manager.branch(success);
		const selected = snapshot(manager, success, good);
		expect(readFileSync(file, "utf8")).toBe(raw);
		const reloaded = snapshot(SessionManager.open(file, dir), failure, bad);
		// The header contains the temporary working directory. Only export the five message entries.
		const entries = raw.trim().split(/\r?\n/).slice(1);
		expect(entries).toHaveLength(5);
		writeFileSync(join(output, "session.jsonl"), `${entries.join("\n")}\n`);
		writeFileSync(join(output, "branches.json"), `${JSON.stringify({ reopened, selected, reloaded }, null, 2)}\n`);
	} finally {
		try { unlinkSync(file); } finally { rmdirSync(dir); }
	}
});
