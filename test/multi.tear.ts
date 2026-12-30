import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { fixture } from "./connection.ts";

const events = [
	"a-on",
	"b-on",
	"a-off",
	"b-off",
	"all-off",
	"emit",
	"a-toggle",
	"b-toggle",
	"implicit",
	"stale",
	"expire",
	"leave",
] as const;
const model = host({
	async open() {
		const { send, connect, advance } = fixture();
		const open = (code: string) => ({ code, page: connect(code), target: "", active: false, events: 0 });
		const slots: {
			code: string;
			page?: ReturnType<typeof connect>;
			target: string;
			active: boolean;
			events: number;
		}[] = [open("audio.first"), open("audio.second")];
		let stale = "";
		const step = async (event: (typeof events)[number]) => {
			const index = event.startsWith("b-") ? 1 : 0;
			const row = slots[index];
			if (!row) return;
			if (event.endsWith("-toggle") || event === "leave") {
				if (row.page) {
					stale = row.target;
					row.page.binding.close();
					row.page = undefined;
					row.active = false;
					row.events = 0;
				} else if (event !== "leave") slots[index] = open(row.code);
			} else if (event === "expire") {
				advance(200000);
				for (const r of slots) {
					r.active = false;
					r.events = 0;
				}
			} else if (event === "emit") {
				for (const r of slots) {
					r.page?.emit();
					if (r.active) r.events++;
				}
			} else if (event === "all-off") {
				const stop = await send({ cmd: "off" });
				if (slots.every((r) => r.page))
					assert("stops" in stop && stop.confirmed && stop.stops.length === 2, "all receivers acknowledged");
				for (const r of slots) {
					r.active = false;
					r.events = 0;
				}
			} else if (event === "implicit" && slots.every((r) => r.page)) {
				const ambiguity = await send({ cmd: "on" });
				assert(
					"error" in ambiguity && ambiguity.error === "ambiguous" && "pages" in ambiguity,
					"require explicit target",
				);
			} else if (event === "stale" && stale) {
				const old = await send({ cmd: "on", target: stale });
				assert("error" in old && old.error === "stale", "no silent fallback");
			} else if (row.page && (event.endsWith("-on") || event.endsWith("-off"))) {
				row.active = event.endsWith("-on");
				if (!row.active) row.events = 0;
				const result = await send({ cmd: row.active ? "on" : "off", target: row.target });
				assert("global" in result, "targeted response");
			}
			await check();
		};
		async function check() {
			const listing = await send({ cmd: "pages" });
			const connected = slots.filter((row) => row.page);
			if (!connected.length) {
				assert("error" in listing && listing.error === "offline", "offline");
				return;
			}
			assert("pages" in listing && listing.pages.length === connected.length, "exact discovery");
			for (const row of connected) {
				const named = listing.pages.filter((p) => p.label === row.page?.state.label);
				assert(named.length === 1, "one unique name per page");
				const target = named[0].target;
				assert(!row.target || row.target === target, "stable handle");
				row.target = target;
				const read = await send({ cmd: "read", target });
				assert(
					"global" in read && read.global.mode === (row.active ? "timed" : "off"),
					"independent capture state",
				);
				assert(
					read.retained === row.events && read.events?.every((e) => e.code === row.code),
					"page-local history",
				);
			}
		}
		await check();
		let queue = Promise.resolve();
		return (e: (typeof events)[number]) => {
			queue = queue.then(() => step(e));
			return queue;
		};
	},
	async act(step, e: (typeof events)[number]) {
		await step(e);
	},
	observe: () => ({}),
	close() {},
});
export default test({
	id: "isolated-page-captures",
	hosts: { model },
	maxSteps: 30,
	concurrency: 2,
	choices: () => events.map((e) => choice(e)),
	act(w, op) {
		w.hosts.model.send(op);
	},
});
