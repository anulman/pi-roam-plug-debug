import type { Action, Catalog, Reply } from "./contract.ts";
import { valid } from "./diag-ring.ts";

type Work = { id: string; action: Action; taken: boolean; deadline: number; finish: (r: Reply) => void };
type Peer = {
	person: string;
	allowed: () => boolean;
	catalog: () => Catalog;
	notify: (id: string) => void;
	permit: (id: string) => void;
	work?: Work;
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
					p.mode === "timed" && p.remainingMs! > (typeof action.minutes === "number" ? action.minutes : 3) * 60000,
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
		(!reply.events || reply.retained === undefined || reply.events.length !== Math.min(reply.retained, 96))
	)
		return false;
	let prev = 0,
		age = 180000;
	for (const e of reply.events ?? []) {
		if (!codes.has(e.code) || e.seq <= prev || e.ms > age) return false;
		prev = e.seq;
		age = e.ms;
	}
	return true;
}
export function hub() {
	const live = new Map<string, Set<Peer>>();
	function rotate(key: string) {
		const peers = live.get(key);
		if (!peers) return;
		for (const p of peers) {
			p.work?.finish({ error: "unconfirmed" });
			p.permit(peers.size === 1 ? crypto.randomUUID() : "");
		}
		if (!peers.size) live.delete(key);
	}
	return {
		connect(key: string, p: Peer) {
			const group = live.get(key) ?? new Set<Peer>();
			live.set(key, group);
			group.add(p);
			rotate(key);
			function current(id: string) {
				const w = p.work;
				if (
					!w ||
					w.id !== id ||
					!group.has(p) ||
					group.size !== 1 ||
					!p.allowed() ||
					performance.now() >= w.deadline
				)
					return;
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
					w.finish(reply);
					return true;
				},
				close() {
					if (!group.delete(p)) return;
					p.work?.finish({ error: "unconfirmed" });
					p.permit("");
					rotate(key);
				},
			};
		},
		async send(key: string, person: string, action: Action, signal?: AbortSignal): Promise<Reply> {
			if (!valid(action)) return { error: "invalid" };
			const group = live.get(key);
			if (!group?.size) return { error: "offline" };
			const p = group.values().next().value;
			if (!p || p.person !== person || !p.allowed()) return { error: "forbidden" };
			if (group.size !== 1) return { error: "ambiguous" };
			if (p.work) return { error: "busy" };
			if (signal?.aborted) return { error: "unconfirmed" };
			return new Promise((resolve) => {
				const id = crypto.randomUUID();
				const cancel = () => finish({ error: "unconfirmed" });
				const timer = setTimeout(cancel, 4000);
				function finish(r: Reply) {
					if (p?.work?.id !== id) return;
					clearTimeout(timer);
					signal?.removeEventListener("abort", cancel);
					const taken = p.work.taken;
					delete p.work;
					p.notify("");
					if ("error" in r && taken && action.cmd === "on") p.permit(crypto.randomUUID());
					resolve(r);
				}
				p.work = { id, action, taken: false, deadline: performance.now() + 4000, finish };
				signal?.addEventListener("abort", cancel, { once: true });
				p.notify(id);
			});
		},
	};
}
