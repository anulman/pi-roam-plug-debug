import assert from "node:assert/strict";
import test from "node:test";
import { Capture, TTL } from "../diag-ring.ts";
import { fixture } from "./connection.ts";

function capture() {
	const now = { wall: 0, mono: 0 };
	const recorder = new Capture({ wall: () => now.wall, mono: () => now.mono, later: () => () => {} });
	const sinks = new Map();
	for (const name of ["audio", "music", "voice"])
		recorder.register({
			name,
			codes: [`${name}.tick`],
			bind(sink) {
				sinks.set(name, () => sink(`${name}.tick`));
				return true;
			},
		});
	return { now, recorder, sinks, read: () => recorder.command({ cmd: "read" }) };
}
test("drop erases prior events, retains deadlines, scoped overrides and exclusions only once", () => {
	const { now, recorder, sinks, read } = capture();
	recorder.command({ cmd: "on", minutes: 10 });
	recorder.command({ cmd: "on", plugins: ["audio"], minutes: 1 });
	recorder.command({ cmd: "off", plugins: ["music"] });
	const old = sinks.get("voice");
	old();
	assert.equal(read().retained, 1);
	now.mono = 1300;
	const resume = recorder.pause();
	old();
	assert.equal(read().retained, 0);
	assert.equal(read().global.mode, "off");
	now.wall = 5000;
	assert.equal(resume(), true);
	old();
	assert.equal(read().retained, 0);
	assert.equal(read().global.remainingMs, 595000);
	assert.deepEqual(
		read().plugins.map((p) => p.remainingMs),
		[55000, 0, 595000],
	);
	now.mono = 60000;
	for (const emit of sinks.values()) emit();
	assert.deepEqual(
		read().events.map((e) => e.code),
		["voice.tick"],
	);
	recorder.command({ cmd: "off" });
	assert.equal(resume(), false);
	assert.equal(read().global.mode, "off");
});
test("indefinite never resumes, including a scoped override on a timed window", () => {
	const { recorder, read } = capture();
	recorder.command({ cmd: "on", minutes: "indefinite" });
	assert.equal(recorder.pause(), undefined);
	recorder.command({ cmd: "on" });
	recorder.command({ cmd: "on", plugins: ["audio"], minutes: "indefinite" });
	assert.equal(recorder.pause()(), true);
	assert.equal(read().plugins[0].mode, "off");
	recorder.command({ cmd: "on", minutes: "indefinite" });
	recorder.command({ cmd: "on", plugins: ["audio"], minutes: 2 });
	assert.equal(recorder.pause()(), true);
	assert.equal(read().global.mode, "off");
	assert.deepEqual(
		read().plugins.map((p) => p.mode),
		["timed", "off", "off"],
	);
});
test("timeout, deadline, either clock rollback deny resumption", () => {
	for (const [wall, mono, minutes] of [
		[TTL, 0, 10],
		[0, TTL, 10],
		[60000, 0, 1],
		[0, 60000, 1],
		[0, -1, 10],
		[-1, 0, 10],
	]) {
		const { now, recorder, read } = capture();
		recorder.command({ cmd: "on", minutes });
		const resume = recorder.pause();
		now.wall = wall;
		now.mono = mono;
		assert.equal(resume(), false);
		assert.equal(read().global.mode, "off");
	}
});
test("continuity is independent of page target and lost on denied authority, scope change or offline Off", async () => {
	for (const loss of [
		"none",
		"off",
		"scoped",
		"target",
		"revoked",
		"different-person",
		"different-tab",
		"different-chat",
	]) {
		const { connect, send, forget } = fixture();
		const a = connect("audio.tick", "owner", "conversation", "guard");
		const token = a.state.permit;
		const on = await send({ cmd: "on" });
		const target = on.page.target;
		assert.equal((await send({ cmd: "status" })).page.target, target);
		assert.equal((await send({ cmd: "read" })).page.target, target);
		assert.notEqual(target, token);
		a.binding.close();
		if (loss === "revoked") forget("guard");
		if (loss === "off" || loss === "scoped" || loss === "target")
			await send({
				cmd: "off",
				plugins: loss === "scoped" ? ["audio"] : undefined,
				target: loss === "target" ? target : undefined,
			});
		const b = connect(
			"audio.tick",
			loss === "different-person" ? "guest" : "owner",
			loss === "different-chat" ? "elsewhere" : "conversation",
			loss === "different-tab" ? "other" : "guard",
		);
		assert.equal(b.state.previous, loss === "none" ? token : "", loss);
		assert.notEqual(b.state.permit, token);
	}
});
test("a dropped or unconfirmed activation cannot grant continuation", async () => {
	const { connect, send } = fixture();
	const a = connect("audio.tick", "owner", "conversation", "guard");
	a.state.manual = true;
	const pending = send({ cmd: "on" });
	const id = a.state.pending;
	assert.ok(a.binding.take(id));
	a.binding.close();
	assert.equal((await pending).error, "unconfirmed");
	const b = connect("audio.tick", "owner", "conversation", "guard");
	assert.equal(b.state.previous, "");
});
