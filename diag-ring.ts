export const DEFAULT_MINUTES = 3;
export const MAX_FEEDS = 32;
export const REQUEST_TIMEOUT_MS = 4_000;
export const TTL = 180_000;
export const MAX_EVENTS = 512;
export const MAX_READ = 96;
export const MAX_MINUTES = Math.floor(Number.MAX_SAFE_INTEGER / 120_000);
export type Duration = number | "indefinite";
export type Command = {
	cmd: "on" | "status" | "list" | "off" | "read";
	plugins?: readonly string[];
	minutes?: Duration;
};
export type Clock = { wall(): number; mono(): number; later(fn: () => void, ms: number): () => void };
const system: Clock = {
	wall: Date.now,
	mono: () => performance.now(),
	later(fn, ms) {
		const timer = setTimeout(fn, ms);
		return () => clearTimeout(timer);
	},
};
export type Feed = {
	ready?: boolean;
	identity?: string;
	name: string;
	codes: readonly string[];
	bind: (sink: (code: string) => void, signal: AbortSignal) => boolean;
};
export type Event = { seq: number; ms: number; code: string; gaps?: number };
type Slot = { feed: Feed; until: number; live: AbortController };
export function valid({ cmd, plugins, minutes }: Command) {
	return (
		["on", "off", "status", "read", "list"].includes(cmd) &&
		(!plugins || (plugins.length > 0 && plugins.length <= MAX_FEEDS && new Set(plugins).size === plugins.length)) &&
		(minutes === undefined ||
			(cmd === "on" &&
				(minutes === "indefinite" || (Number.isSafeInteger(minutes) && minutes > 0 && minutes <= MAX_MINUTES))))
	);
}
export class Capture {
	#events: Event[] = [];
	#sealed?: { key: symbol; events: Event[]; until: number };
	#timed = new WeakSet<Event>();
	#global: number | undefined;
	#excluded = new Set<string>();
	#verified = new Set<string>();
	#seq = 0;
	#slots = new Map<string, Slot>();
	#feeds = new Map<string, Feed>();
	#clock: Clock;
	#now = 0;
	#mono: number;
	#wall: number;
	#last: number;
	#timer?: () => void;
	#generation = 0;
	constructor(clock: Clock = system) {
		this.#clock = clock;
		this.#mono = clock.mono();
		this.#wall = this.#last = clock.wall();
	}
	register(feed: Feed) {
		if (this.#feeds.has(feed.name) || this.#feeds.size >= MAX_FEEDS) return;
		feed = Object.freeze({ ...feed, codes: Object.freeze([...feed.codes]) });
		this.#tick();
		this.#feeds.set(feed.name, feed);
		if (this.#global !== undefined) {
			if (this.#verified.size >= MAX_FEEDS && !this.#verified.has(feed.name)) this.clear();
			else this.#verified.add(feed.name);
		}
		if (feed.ready !== false && this.#global !== undefined && !this.#excluded.has(feed.name))
			this.#start(feed, this.#global);
		return () => {
			if (this.#feeds.get(feed.name) !== feed) return;
			this.#feeds.delete(feed.name);
			this.#stop(feed.name, true);
			this.#schedule();
		};
	}
	#start(feed: Feed, until: number) {
		const name = feed.name;
		const prior = this.#slots.get(name);
		if (prior) {
			prior.until = until;
			return true;
		}
		const slot = { feed, until, live: new AbortController() };
		this.#slots.set(name, slot);
		let accepted = false;
		try {
			accepted =
				feed.bind((code) => {
					if (accepted) this.#record(slot, code);
				}, slot.live.signal) === true && this.#slots.get(name) === slot;
		} catch {}
		if (!accepted && this.#slots.get(name) === slot) this.#stop(name, false);
		return accepted;
	}
	#stop(name: string, erase: boolean) {
		const slot = this.#slots.get(name);
		this.#slots.delete(name);
		slot?.live.abort();
		if (erase) this.#events = this.#events.filter((e) => !e.code.startsWith(`${name}.`));
	}
	#tick() {
		const wall = this.#clock.wall(),
			mono = this.#clock.mono();
		if (wall < this.#last || mono < this.#mono) {
			this.clear();
			return;
		}
		this.#last = wall;
		this.#now = Math.max(this.#now, wall - this.#wall, mono - this.#mono);
		if (this.#global !== undefined && this.#now >= this.#global) {
			this.#global = undefined;
			this.#excluded.clear();
			this.#verified.clear();
		}
		for (const [name, slot] of this.#slots) if (this.#now >= slot.until) this.#stop(name, false);
		if (this.#sealed && this.#sealed.until <= this.#now) this.#sealed = undefined;
		const events = this.#sealed?.events ?? this.#events;
		while (events[0] && events[0].ms + TTL <= this.#now) events.shift();
	}
	#schedule() {
		const generation = ++this.#generation;
		this.#timer?.();
		this.#timer = undefined;
		const first = (this.#sealed?.events ?? this.#events)[0];
		const due = Math.min(
			this.#sealed?.until ?? Infinity,
			this.#global ?? Infinity,
			...Array.from(this.#slots.values(), (s) => s.until),
			first ? first.ms + TTL : Infinity,
		);
		if (!Number.isFinite(due)) return;
		this.#timer = this.#clock.later(
			() => {
				if (generation !== this.#generation) return;
				this.#tick();
				this.#schedule();
			},
			Math.min(TTL, Math.max(1, Math.ceil(due - this.#now))),
		);
	}
	#record(slot: Slot, code: string) {
		this.#tick();
		if (
			this.#slots.get(slot.feed.name) !== slot ||
			!slot.feed.codes.includes(code) ||
			!code.startsWith(`${slot.feed.name}.`)
		)
			return;
		const event = { seq: ++this.#seq, ms: Math.floor(this.#now), code };
		if (Number.isFinite(slot.until)) this.#timed.add(event);
		this.#events.push(event);
		if (this.#events.length > MAX_EVENTS) this.#events.shift();
		if (this.#events.length === 1) this.#schedule();
	}
	pause() {
		this.#tick();
		const global = this.#global === Infinity ? undefined : this.#global;
		const scoped = Array.from(this.#slots, ([name, slot]) => ({ name, until: slot.until })).filter(
			({ name, until }) => Number.isFinite(until) && (global === undefined || this.#excluded.has(name)),
		);
		const excluded = new Set(this.#excluded),
			verified = new Set(this.#verified);
		if (global === undefined && !scoped.length) {
			this.clear();
			return;
		}
		const identities = new Map(Array.from(this.#slots, ([name, slot]) => [name, slot.feed.identity]));
		const key = Symbol();
		this.#sealed = {
			key,
			events: this.#events.filter(
				(e) => this.#timed.has(e) && Number.isFinite(this.#slots.get(e.code.split(".")[0]!)?.until),
			),
			until: Math.min(this.#now + TTL, Math.max(global ?? 0, ...scoped.map((s) => s.until))),
		};
		const paused = this.#clock.mono(),
			last = this.#last;
		this.#global = undefined;
		this.#excluded.clear();
		this.#verified.clear();
		for (const name of this.#slots.keys()) this.#stop(name, false);
		this.#events = [];
		this.#schedule();
		return () => {
			this.#tick();
			if (this.#sealed?.key !== key) return false;
			const sealed = this.#sealed;
			this.#sealed = undefined;
			const current = this.#clock.mono();
			if (current < paused || Math.max(current - paused, this.#last - last) >= TTL) {
				this.clear();
				return false;
			}
			if (global !== undefined && global > this.#now) {
				this.#global = global;
				this.#excluded = excluded;
				this.#verified = verified;
				for (const feed of this.#feeds.values()) {
					if (verified.size >= MAX_FEEDS && !verified.has(feed.name)) {
						this.clear();
						return false;
					}
					verified.add(feed.name);
					if (!excluded.has(feed.name) && feed.ready !== false) this.#start(feed, global);
				}
			}
			for (const { name, until } of scoped) {
				const feed = this.#feeds.get(name);
				if (feed && feed.ready !== false && until > this.#now) this.#start(feed, until);
			}
			if (this.#global === undefined && !this.#slots.size) {
				this.clear();
				return false;
			}
			this.#events = sealed.events.filter((e) => {
				const name = e.code.split(".")[0]!;
				const feed = this.#slots.get(name)?.feed;
				return feed && feed.identity === identities.get(name) && feed.codes.includes(e.code);
			});
			for (const event of this.#events) event.gaps = (event.gaps ?? 0) + 1;
			this.#schedule();
			return true;
		};
	}
	clear() {
		++this.#generation;
		this.#timer?.();
		this.#timer = undefined;
		this.#global = undefined;
		this.#excluded.clear();
		this.#verified.clear();
		for (const name of this.#slots.keys()) this.#stop(name, false);
		this.#sealed = undefined;
		this.#events = [];
		this.#seq = 0;
		this.#now = 0;
		this.#mono = this.#clock.mono();
		this.#wall = this.#last = this.#clock.wall();
	}
	command(command: Command) {
		if (!valid(command)) return { error: "invalid" as const };
		this.#tick();
		if (this.#sealed && (command.cmd === "off" || command.cmd === "on")) this.clear();
		const names = command.plugins ?? [...this.#feeds.keys()].sort();
		if (command.cmd === "off" && !command.plugins) this.clear();
		const minutes = command.minutes ?? DEFAULT_MINUTES;
		const until = minutes === "indefinite" ? Infinity : this.#now + minutes * 60_000;
		if (command.cmd === "on" && !command.plugins) {
			this.#global = until;
			this.#excluded.clear();
			this.#verified = new Set(this.#feeds.keys());
		}
		if (command.plugins && this.#global !== undefined && command.cmd === "off") {
			const excluded = new Set([...this.#excluded, ...command.plugins.filter((name) => this.#verified.has(name))]);
			if (excluded.size > MAX_FEEDS) {
				this.clear();
				return { error: "unavailable" as const };
			}
			this.#excluded = excluded;
		}
		const mode = (until?: number) => ({
			mode:
				until === undefined ? ("off" as const) : until === Infinity ? ("indefinite" as const) : ("timed" as const),
			remainingMs: until === undefined ? 0 : until === Infinity ? null : Math.ceil(until - this.#now),
		});
		const plugins = names.map((name) => {
			const feed = this.#feeds.get(name);
			if (command.cmd === "off") this.#stop(name, true);
			if (
				command.cmd !== "on" &&
				(!feed || feed.ready === false) &&
				this.#excluded.has(name) &&
				this.#verified.has(name)
			)
				return { name, mode: "excluded" as const, remainingMs: null };
			if (!feed || feed.ready === false || (command.cmd === "on" && !this.#start(feed, until)))
				return { name, mode: "unavailable" as const, remainingMs: null };
			if (command.plugins && this.#global !== undefined && command.cmd === "on") this.#excluded.add(name);
			return { name, ...mode(this.#slots.get(name)?.until) };
		});
		const global = { ...mode(this.#global), excluded: [...this.#excluded].filter((n) => this.#feeds.has(n)).sort() };
		this.#schedule();
		if (command.cmd !== "read") return { plugins, global };
		const events = this.#events.filter((e) => names.includes(e.code.split(".")[0] ?? ""));
		return {
			plugins,
			global,
			events: events.slice(-MAX_READ).map((e) => ({ ...e, ms: Math.floor(this.#now) - e.ms })),
			retained: events.length,
		};
	}
}
