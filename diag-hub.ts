import type { Action, Catalog, Dispatch, Reply, Request } from "./contract.ts";
import { DEFAULT_MINUTES, MAX_READ, REQUEST_TIMEOUT_MS, TTL, valid } from "./diag-ring.ts";

type Work = { id: string; action: Action; taken: boolean; deadline: number; finish: (r: Reply) => void };
type Peer = {
	person: string;
	allowed: () => boolean;
	catalog: () => Catalog;
	notify: (id: string) => void;
	permit: (id: string) => void;
	identify: (label: string) => void;
	guard: string;
	previous: (token: string) => void;
};
function checked(catalog: Catalog, action: Action, reply: Reply): boolean {
	if ("error" in reply) return true;
	if (action.cmd !== "read" && (reply.events !== undefined || reply.retained !== undefined)) return false;
	const known = new Set(catalog.map((r) => r.declaration.name));
	if (
		reply.global.excluded.some((n) => !known.has(n)) ||
		(reply.global.mode === "off" && reply.global.excluded.length)
	)
		return false;
	function duration({ mode, remainingMs: n }: { mode: string; remainingMs: number | null }) {
		if (mode === "timed") return n !== null && n > 0;
		return mode === "off" ? n === 0 : n === null;
	}
	if (![reply.global, ...reply.plugins].every(duration)) return false;
	const expected = action.minutes === "indefinite" ? "indefinite" : "timed";
	if (action.cmd === "on" || action.cmd === "off") {
		const checked = action.plugins ? reply.plugins : [...reply.plugins, reply.global];
		if (
			checked.some(
				(p) =>
					p.mode !== "unavailable" && p.mode !== "excluded" && p.mode !== (action.cmd === "on" ? expected : "off"),
			)
		)
			return false;
		if (
			action.cmd === "on" &&
			checked.some(
				(p) =>
					p.mode === "timed" &&
					p.remainingMs! > (typeof action.minutes === "number" ? action.minutes : DEFAULT_MINUTES) * 60_000,
			)
		)
			return false;
	}
	const names = action.plugins ?? catalog.map((x) => x.declaration.name);
	const set = new Set(reply.plugins.map((p) => p.name));
	if (set.size !== names.length || reply.plugins.length !== set.size || names.some((n) => !set.has(n))) return false;
	const codes = new Set(catalog.flatMap((x) => (names.includes(x.declaration.name) ? x.declaration.codes : [])));
	if (reply.plugins.some((p) => !known.has(p.name) && p.mode !== "unavailable" && p.mode !== "excluded")) return false;
	if (reply.plugins.some((p) => p.mode === "excluded" && (reply.global.mode === "off" || action.cmd === "on")))
		return false;
	if (
		action.cmd === "read" &&
		(!reply.events || reply.retained === undefined || reply.events.length !== Math.min(reply.retained, MAX_READ))
	)
		return false;
	let prev = 0,
		age = TTL,
		gaps = Infinity;
	for (const e of reply.events ?? []) {
		if (!codes.has(e.code) || e.seq <= prev || e.ms > age || (e.gaps ?? 0) > gaps) return false;
		prev = e.seq;
		age = e.ms;
		gaps = e.gaps ?? 0;
	}
	return true;
}
type Page = Peer & { token: string; target: string; label: string; work?: Work };
function deliver(p: Page, action: Action, signal?: AbortSignal): Promise<Reply> {
	if (signal?.aborted) return Promise.resolve({ error: "unconfirmed" });
	if (p.work) {
		if (action.cmd !== "off" || (p.work.action.cmd === "off" && (action.plugins || !p.work.action.plugins)))
			return Promise.resolve({ error: "busy" });
		p.work.finish({ error: "unconfirmed" });
	}
	return new Promise((resolve) => {
		const id = crypto.randomUUID();
		const cancel = () => finish({ error: "unconfirmed" });
		const timer = setTimeout(cancel, REQUEST_TIMEOUT_MS);
		function finish(r: Reply) {
			if (p.work?.id !== id) return;
			clearTimeout(timer);
			signal?.removeEventListener("abort", cancel);
			const taken = p.work.taken;
			delete p.work;
			p.notify("");
			if ("error" in r && ((taken && action.cmd === "on") || (action.cmd === "off" && !action.plugins))) {
				p.token = crypto.randomUUID();
				p.permit(p.token);
			}
			resolve(r);
		}
		p.work = { id, action, taken: false, deadline: performance.now() + REQUEST_TIMEOUT_MS, finish };
		signal?.addEventListener("abort", cancel, { once: true });
		p.notify(id);
	});
}
export function hub() {
	const live = new Map<string, Map<string, Page>>();
	const leases = new Map<string, { key: string; person: string; token: string; target: string }>();
	return {
		forget(guard: string) {
			leases.delete(guard);
		},
		connect(key: string, peer: Peer) {
			const group = live.get(key) ?? new Map<string, Page>();
			live.set(key, group);
			const target = crypto.randomUUID();
			if (group.has(target)) throw Error("Duplicate page target");
			const used = new Set(Array.from(group.values(), (p) => p.label));
			let label = `Page ${target.slice(0, 4).toUpperCase()}`;
			for (let i = 4; used.has(label); i++) label += target.charAt(i).toUpperCase();
			const p: Page = { ...peer, target, label, token: crypto.randomUUID() };
			group.set(target, p);
			function grant() {
				leases.set(p.guard, { key, person: p.person, token: p.token, target });
			}
			const prior = leases.get(p.guard);
			leases.delete(p.guard);
			if (prior && prior.person === p.person && prior.key === key && p.allowed()) {
				p.previous(prior.token);
				grant();
			}
			p.permit(p.token);
			function current(id: string) {
				const w = p.work;
				if (!w || w.id !== id || group.get(target) !== p || !p.allowed() || performance.now() >= w.deadline) return;
				return w;
			}
			return {
				take(id: string) {
					const w = current(id);
					if (!w || w.taken) return null;
					w.taken = true;
					return w.action;
				},
				ack(id: string, reply: Reply) {
					const w = current(id);
					if (!w?.taken) return false;
					if (!checked(p.catalog(), w.action, reply)) {
						w.finish({ error: "invalid" });
						return false;
					}
					if (!("error" in reply) && (w.action.cmd === "on" || (w.action.cmd === "off" && w.action.plugins)))
						grant();
					w.finish(reply);
					return true;
				},
				close() {
					if (!group.delete(target)) return;
					p.work?.finish({ error: "unconfirmed" });
					p.permit("");
					p.identify("");
					if (!group.size) live.delete(key);
				},
			};
		},
		async send(key: string, person: string, request: Request, signal?: AbortSignal): Promise<Dispatch> {
			const { target, cmd, ...options } = request;
			if (
				cmd === "pages"
					? target !== undefined || options.plugins !== undefined || options.minutes !== undefined
					: !valid({ cmd, ...options })
			)
				return { error: "invalid" };
			if (signal?.aborted) return { error: "unconfirmed" };
			if (cmd === "off") {
				for (const [guard, lease] of leases) {
					if (lease.person === person && lease.key === key && (!target || lease.target === target))
						leases.delete(guard);
				}
			}
			const group = live.get(key);
			if (!group?.size) return { error: target ? "stale" : "offline" };
			const peers = Array.from(group.values()).filter((p) => p.person === person && p.allowed());
			if (!peers.length) return { error: "forbidden" };
			if (cmd === "pages" || (!target && peers.length > 1 && cmd !== "off")) {
				const pages = peers.map((p) => {
					p.identify(p.label);
					return { target: p.target, label: p.label };
				});
				const instruction =
					"Match the Page label under your composer. Specify that page for this request. No command was sent.";
				return cmd === "pages" ? { pages, instruction } : { error: "ambiguous", pages, instruction };
			}
			const action: Action = { cmd, ...options };
			if (!target && peers.length > 1 && cmd === "off") {
				const stops = await Promise.all(
					peers.map(async (p) => ({ target: p.target, label: p.label, reply: await deliver(p, action, signal) })),
				);
				return {
					stops,
					confirmed: stops.every(
						({ reply }) => !("error" in reply) && reply.plugins.every((row) => row.mode === "off"),
					),
				};
			}
			const page = target ? peers.find((p) => p.target === target) : peers[0];
			if (!page) return { error: "stale" };
			if (cmd === "on" && !page.work) leases.delete(page.guard);
			const reply = await deliver(page, action, signal);
			return "error" in reply ? reply : { ...reply, page: { label: page.label, target: page.target } };
		},
	};
}
