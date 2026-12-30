import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./connection.ts";

test("arrival cannot cancel active recording or its in-flight read; no guessed destination", async () => {
	const { send, connect } = fixture();
	const a = connect("audio.first");
	assert.equal((await send({ cmd: "on", minutes: 10 })).global.remainingMs, 600000);
	a.emit();
	const before = a.state.permit;
	const read = send({ cmd: "read" });
	const b = connect("audio.second");
	assert.equal((await read).events[0].code, "audio.first");
	assert.equal(a.state.permit, before);
	for (const cmd of ["read", "on", "list", "status"]) {
		const reply = await send({ cmd });
		assert.equal(reply.error, "ambiguous");
		assert.equal(reply.pages.length, 2);
		assert.ok(!reply.events);
	}
	assert.equal(b.state.deliveries, 0);
	assert.equal(a.state.deliveries, 2);
	const { pages } = await send({ cmd: "pages" });
	const target = pages.find((p) => p.label === b.state.label).target;
	assert.notEqual(a.state.label, b.state.label);
	assert.equal((await send({ cmd: "on", target })).global.mode, "timed");
	b.emit();
	assert.equal((await send({ cmd: "read", target })).events[0].code, "audio.second");
	await send({ cmd: "off", target });
	assert.equal((await send({ cmd: "read", target })).retained, 0);
	b.binding.close();
	assert.equal((await send({ cmd: "read" })).retained, 1);
	assert.deepEqual(await send({ cmd: "read", target }), { error: "stale" });
	const c = connect("audio.second");
	assert.deepEqual(await send({ cmd: "on", target }), { error: "stale" });
	assert.equal(c.state.deliveries, 0);
});
test("person, conversation, authority and command identity must match", async () => {
	const { connect, send } = fixture();
	const a = connect("audio.first");
	const b = connect("audio.second");
	const { pages } = await send({ cmd: "pages" });
	const target = pages.find((p) => p.label === a.state.label).target;
	assert.deepEqual(await send({ cmd: "pages" }, undefined, "guest"), { error: "forbidden" });
	connect("audio.third", "owner", "elsewhere");
	assert.equal((await send({ cmd: "on", target }, undefined, "owner", "elsewhere")).error, "stale");
	a.state.manual = true;
	const start = send({ cmd: "on", target });
	const id = a.state.pending;
	assert.equal(b.binding.take(id), null);
	assert.ok(a.binding.take(id));
	assert.equal(a.binding.take(id), null);
	a.state.allowed = false;
	const reply = a.capture.command({ cmd: "on" });
	assert.equal(a.binding.ack(id, reply), false);
	a.binding.close();
	assert.equal((await start).error, "unconfirmed");
	assert.equal(a.capture.command({ cmd: "status" }).global.mode, "off");
	assert.equal((await send({ cmd: "read", target })).error, "stale");
	assert.equal(b.state.deliveries, 0);
});
test("off fans out to all authorized pages; failed peers reported individually", async () => {
	const { connect, send } = fixture();
	const a = connect("audio.first");
	const b = connect("audio.second");
	const { pages } = await send({ cmd: "pages" });
	await Promise.all(pages.map(({ target }) => send({ cmd: "on", target })));
	a.emit();
	b.emit();
	const stop = await send({ cmd: "off", plugins: ["audio"] });
	assert.equal(stop.confirmed, true);
	assert.equal(stop.stops.length, 2);
	for (const p of pages) assert.equal((await send({ cmd: "read", target: p.target })).retained, 0);
	const c = connect("audio.third");
	c.state.manual = true;
	const ctrl = new AbortController();
	const pending = send({ cmd: "off" }, ctrl.signal);
	await Promise.resolve();
	ctrl.abort();
	const result = await pending;
	assert.equal(result.confirmed, false);
	assert.equal(result.stops.filter((s) => s.reply.error === "unconfirmed").length, 1);
	for (const p of pages) assert.equal((await send({ cmd: "status", target: p.target })).global.mode, "off");
});
test("one busy receiver cannot block a sibling; global Off preempts pending start", async () => {
	const { connect, send } = fixture();
	const a = connect("audio.first");
	const b = connect("audio.second");
	const { pages } = await send({ cmd: "pages" });
	const target = pages.find((p) => p.label === a.state.label).target;
	a.state.manual = true;
	const start = send({ cmd: "on", target });
	const old = a.state.pending;
	const action = a.binding.take(old);
	const reply = a.capture.command(action);
	assert.equal((await send({ cmd: "status", target })).error, "busy");
	assert.equal(
		(await send({ cmd: "on", target: pages.find((p) => p.label === b.state.label).target })).global.mode,
		"timed",
	);
	const off = send({ cmd: "off" });
	assert.ok(a.respond());
	assert.equal(a.binding.ack(old, reply), false);
	assert.equal((await start).error, "unconfirmed");
	assert.equal((await off).confirmed, true);
	assert.equal(a.capture.command({ cmd: "status" }).global.mode, "off");
});
test("deadline, malformed requests, abort and wrong event code cannot leak a result", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const { connect, send } = fixture();
	const a = connect("audio.first");
	a.state.manual = true;
	for (const request of [
		{ cmd: "pages", minutes: 1 },
		{ cmd: "pages", target: crypto.randomUUID() },
		{ cmd: "on", minutes: 0 },
		{ cmd: "on", plugins: ["audio", "audio"] },
	])
		assert.equal((await send(request)).error, "invalid");
	const read = send({ cmd: "read" });
	const id = a.state.pending;
	assert.ok(a.binding.take(id));
	const reply = a.capture.command({ cmd: "read" });
	assert.equal(
		a.binding.ack(id, { ...reply, events: [{ code: "music.private", seq: 1, ms: 0 }], retained: 1 }),
		false,
	);
	assert.equal((await read).error, "invalid");
	const start = send({ cmd: "on" });
	const expired = a.state.pending;
	a.binding.take(expired);
	const started = a.capture.command({ cmd: "on" });
	t.mock.timers.tick(4000);
	assert.equal((await start).error, "unconfirmed");
	assert.equal(a.binding.ack(expired, started), false);
	assert.equal(a.capture.command({ cmd: "status" }).global.mode, "off");
	const cancel = AbortSignal.abort();
	assert.equal((await send({ cmd: "pages" }, cancel)).error, "unconfirmed");
	assert.equal(a.state.label, "");
});
test("expiry stops writing without erasing readable unexpired events, off erases", async () => {
	const { connect, send, advance } = fixture();
	const a = connect("audio.first");
	await send({ cmd: "on", minutes: 1 });
	a.emit();
	advance(60001);
	a.emit();
	const b = connect("audio.second");
	const { pages } = await send({ cmd: "pages" });
	const target = pages.find((p) => p.label === a.state.label).target;
	const read = await send({ cmd: "read", target });
	assert.equal(read.global.mode, "off");
	assert.equal(read.retained, 1);
	assert.equal(read.events[0].ms, 60001);
	advance(120000);
	assert.equal((await send({ cmd: "read", target })).retained, 0);
	b.binding.close();
	await send({ cmd: "on", minutes: "indefinite" });
	a.emit();
	await send({ cmd: "off" });
	assert.equal((await send({ cmd: "read" })).retained, 0);
});

test("colliding short labels remain distinct, never reveal a raw tab identity", async (t) => {
	let n = 0;
	t.mock.method(crypto, "randomUUID", () => `cb23${(++n).toString(16).padEnd(4, "0")}-1234-4412-a222-000000000000`);
	const { connect, send } = fixture();
	const a = connect("audio.first");
	const b = connect("audio.second");
	assert.equal(a.state.label, "");
	assert.equal(b.state.label, "");
	const { pages } = await send({ cmd: "pages" });
	assert.equal(new Set(pages.map((p) => p.label)).size, 2);
	assert.equal(
		pages.every((p) => p.label.startsWith("Page CB23")),
		true,
	);
	assert.notEqual(a.state.label, b.state.label);
});

test("global off supersedes a pending source stop, even with concurrent requests", async () => {
	const { connect, send } = fixture();
	const a = connect("audio.first");
	await send({ cmd: "on" });
	a.emit();
	const b = connect("audio.second");
	const { pages } = await send({ cmd: "pages" });
	const target = pages.find((p) => p.label === a.state.label).target;
	a.state.manual = true;
	const scoped = send({ cmd: "off", plugins: ["audio"], target });
	const old = a.state.pending;
	const global = send({ cmd: "off" });
	assert.equal((await scoped).error, "unconfirmed");
	assert.equal(a.respond(old), false);
	assert.equal(a.respond(), true);
	assert.equal((await global).confirmed, true);
	assert.equal(a.capture.command({ cmd: "read" }).retained, 0);
	assert.equal(b.state.deliveries, 1);
});

test("a longer recording never extends event retention or the reply size", async () => {
	const { send, connect, advance } = fixture();
	const page = connect("audio.tick");
	assert.equal((await send({ cmd: "on" })).global.remainingMs, 180_000);
	await send({ cmd: "on", minutes: 10 });
	for (let i = 0; i < 513; i++) page.emit();
	advance(179_999);
	const full = await send({ cmd: "read" });
	assert.equal(full.retained, 512);
	assert.equal(full.events.length, 96);
	assert.equal(full.events[0].seq, 418);
	assert.equal(full.events.at(-1).ms, 179_999);
	advance(1);
	const empty = await send({ cmd: "read" });
	assert.equal(empty.retained, 0);
	assert.equal(empty.global.remainingMs, 420_000);
});
