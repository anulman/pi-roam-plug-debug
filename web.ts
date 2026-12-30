import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { PageConnection, useAction, useHeld, useHost, useMe, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { createElement, useLayoutEffect, useRef, useState } from "react";
import { type Catalog, debug, Receiver } from "./contract.ts";
import { Capture, REQUEST_TIMEOUT_MS } from "./diag-ring.ts";

type Scope = { session: string; conversation: string };
type Bind = (sink: (code: string) => void, signal: AbortSignal, scope: Scope) => boolean;
type Port = { publish: (key: object, bind: Bind) => undefined | (() => void) };
const Markers = debug.registry<object, object>("markers", { version: 1 });
const inbox = (source: string) => debug.registry<Port, unknown>(`inbox-${source}`, { version: 1 });
export default defineFacet((host, self) => {
	const markers = new WeakMap<object, Map<string, object>>();
	const feeds = new Map<string, Bind>();
	const pages = new Map<object, () => void>();
	function refresh() {
		for (const fn of pages.values()) fn();
	}
	host.serve(Markers, {
		compose(rows) {
			const result = new Map<string, object>();
			for (const row of rows)
				if (
					row.version === 1 &&
					row.type === undefined &&
					row.value &&
					typeof row.value === "object" &&
					/^git-[a-z0-9-]+$/.test(row.plugin) &&
					rows.filter((r) => r.plugin === row.plugin).length === 1
				)
					result.set(row.plugin, row.value);
			const token = Object.freeze({});
			markers.set(token, result);
			return token;
		},
	});
	contribute(host, debug.id("ports"), (life) => {
		const table = life.registry(Markers);
		for (const [source, marker] of markers.get(table.value) ?? []) {
			life.contribute(inbox(source), {
				publish(key, bind) {
					if (markers.get(table.value)?.get(source) !== marker || key !== marker || feeds.has(source)) return;
					const invoke: Bind = (sink, signal, scope) => bind(sink, signal, scope);
					feeds.set(source, invoke);
					refresh();
					return () => {
						if (feeds.get(source) === invoke) {
							feeds.delete(source);
							refresh();
						}
					};
				},
			});
		}
	});
	function Debug({ where }: ComposerButtonProps) {
		const { session, conversation } = where;
		const me = useMe(),
			page = useHost();
		const person = me?.kind === "person" ? me.person : undefined;
		const connected = useRegistry(PageConnection) === "connected";
		const [tab, rotateTab] = useState(() => crypto.randomUUID());
		useLayoutEffect(() => {
			function shown(event: PageTransitionEvent) {
				if (event.persisted) rotateTab(crypto.randomUUID());
			}
			window.addEventListener("pageshow", shown);
			return () => window.removeEventListener("pageshow", shown);
		}, []);
		const [capture] = useState(() => new Capture());
		const recovery = useRef<"fresh" | "resumed" | "reset">("fresh");
		const paused = useRef<{ owner: string; token: string; resume: ReturnType<Capture["pause"]> } | undefined>(
			undefined,
		);
		const changing = useRef("");
		const owner = JSON.stringify([person, session, conversation, tab]);
		useLayoutEffect(() => {
			if (paused.current?.owner !== owner) {
				if (paused.current) capture.clear();
				paused.current = undefined;
				recovery.current = "fresh";
			}
		}, [owner, capture]);
		const params =
			person && session && conversation !== undefined && connected ? { session, conversation, tab } : undefined;
		const hold = useHeld(Receiver, params, ["catalog", "pending", "permit", "label", "previous"]);
		const active = hold.kind === "ready" ? hold.held.plain : undefined;
		const data = hold.kind === "ready" ? hold.held.data : undefined;
		const { overlap } = useAction(active);
		useLayoutEffect(() => {
			if (hold.kind === "unavailable" || hold.kind === "failed") {
				paused.current = undefined;
				capture.clear();
				recovery.current = "reset";
			}
		}, [hold.kind, capture]);
		const generation = useRef(0);
		const alive = useRef(false);
		const catalog = useRef<Catalog>([]);
		const update = useRef(() => {});
		useLayoutEffect(() => {
			if (!active || !person) return;
			void overlap((ctx) => active.open({}, ctx));
		}, [active, person, overlap]);
		useLayoutEffect(() => {
			catalog.current = data?.catalog ?? [];
			update.current();
		}, [data?.catalog]);
		useLayoutEffect(() => {
			if (!session || conversation === undefined || !person) return;
			const guard = Object.freeze({});
			const connectedNow = () => page.usableRegistry(PageConnection)?.value === "connected";
			const records = new Map<string, { bind?: Bind; signature: string; remove: () => void }>();
			function sync() {
				if (!alive.current) return;
				const wanted = new Set<string>();
				for (const { source, declaration } of catalog.current) {
					const { name, scoped, codes } = declaration;
					const bind = scoped || pages.size === 1 ? feeds.get(source) : undefined;
					const current = records.get(source);
					wanted.add(source);
					const signature = JSON.stringify(declaration);
					if (current && current.bind === bind && current.signature === signature) continue;
					current?.remove();
					records.delete(source);
					const remove = capture.register({
						identity: JSON.stringify([source, signature]),
						name,
						codes,
						bind(sink, signal) {
							if (!bind || !session || conversation === undefined || !connectedNow()) return false;
							const scope = Object.freeze({ session, conversation });
							return bind(
								(code) => {
									if (
										!signal.aborted &&
										alive.current &&
										connectedNow() &&
										feeds.get(source) === bind &&
										(scoped || pages.size === 1)
									)
										sink(code);
								},
								signal,
								scope,
							);
						},
						ready: !!bind,
					});
					if (remove) records.set(source, { bind, signature, remove });
				}
				for (const [source, row] of records)
					if (!wanted.has(source)) {
						row.remove();
						records.delete(source);
					}
			}
			function detach() {
				alive.current = false;
				generation.current++;
				if (!paused.current?.resume) capture.clear();
				for (const row of records.values()) row.remove();
				records.clear();
			}
			function stop() {
				paused.current = undefined;
				detach();
			}
			alive.current = !!data?.permit && !!active && connectedNow();
			update.current = sync;
			pages.set(guard, sync);
			refresh();
			if (alive.current && paused.current && data?.permit) {
				const prior = paused.current;
				paused.current = undefined;
				recovery.current = prior.token === data.previous && prior.resume?.() ? "resumed" : "reset";
				if (recovery.current === "reset") capture.clear();
			}
			window.addEventListener("pagehide", stop);
			return () => {
				window.removeEventListener("pagehide", stop);
				const lost =
					alive.current && data?.permit && !connectedNow()
						? { owner, token: data.permit, resume: changing.current ? undefined : capture.pause() }
						: undefined;
				paused.current = lost ?? paused.current;
				detach();
				changing.current = "";
				pages.delete(guard);
				update.current = () => {};
				refresh();
			};
		}, [active, data?.permit, data?.previous, owner, person, page, session, conversation, capture]);
		useLayoutEffect(() => () => capture.clear(), [capture]);
		const pending = data?.pending;
		const last = useRef("");
		useLayoutEffect(() => {
			if (!active || !data?.permit || !pending || !alive.current || pending === last.current) return;
			last.current = pending;
			const rev = generation.current;
			const start = performance.now();
			void overlap((ctx) => active.take({ id: pending }, ctx)).then(async (taken) => {
				if (
					!alive.current ||
					generation.current !== rev ||
					last.current !== pending ||
					taken.kind !== "done" ||
					!taken.value ||
					performance.now() - start >= REQUEST_TIMEOUT_MS ||
					page.usableRegistry(PageConnection)?.value !== "connected"
				)
					return;
				const mutation = taken.value.cmd === "on" || taken.value.cmd === "off";
				if (mutation) changing.current = pending;
				const result = capture.command(taken.value);
				if (taken.value.cmd === "on") recovery.current = "fresh";
				const reply = "error" in result ? result : { ...result, recovery: recovery.current };
				const ack = await overlap((ctx) => active.ack({ id: pending, reply }, ctx));
				if (mutation && generation.current === rev && changing.current === pending) {
					changing.current = "";
					if (ack.kind !== "done" || ack.value !== true) capture.clear();
				}
			});
		}, [active, pending, overlap, page, capture, data?.permit]);
		return data?.label && data.permit
			? createElement("small", { role: "status" }, `PlugDebug · ${data.label}`)
			: null;
	}
	composerPart(self, { slot: "below", part: debug.id("receiver"), component: Debug });
});
