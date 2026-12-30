import {
	allow,
	CallerKey,
	checkValue,
	constant,
	defineFacet,
	deny,
	forbidden,
	PersonId,
	PI_WORKSPACE,
	type RegistryTable,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	callerKey,
	RolePersons,
	ServerRuntime,
	SessionAccess,
	type SourcesListing,
} from "@earendil-works/pi-roam/v1/server";
import { type Catalog, Declaration, Descriptions, debug, Receiver, Sender } from "./contract.ts";
import { hub } from "./diag-hub.ts";
import { MAX_FEEDS, TTL } from "./diag-ring.ts";
export function compose(rows: RegistryTable<Declaration>): Catalog {
	const out: Catalog = [];
	for (const row of rows) {
		if (row.type !== undefined || row.version !== 1 || rows.filter((r) => r.plugin === row.plugin).length !== 1)
			continue;
		try {
			const x = structuredClone(row.value);
			if (
				checkValue(Declaration, x) ||
				!x.codes.every((c) => c.startsWith(`${x.name}.`)) ||
				new Set(x.codes).size !== x.codes.length
			)
				continue;
			out.push({ source: row.plugin, declaration: x });
		} catch {}
	}
	return out;
}
export function eligible(rows: Catalog, list: SourcesListing): Catalog {
	if (list.kind !== "ready") return [];
	return rows
		.filter(({ source, declaration: { name } }) => {
			const sources = list.sources.filter((r) => r.repository === source);
			const s = sources[0];
			return (
				sources.length === 1 &&
				s?.admitted &&
				s.pinned &&
				s.case === "current" &&
				s.state.kind === "ready" &&
				!s.pending &&
				!s.shadows.length &&
				s.running?.kind === "git" &&
				s.running.ref.kind === "commit" &&
				/^[a-f0-9]{40}$/.test(s.running.commit) &&
				s.running.url === `https://github.com/anulman/pi-roam-${name}` &&
				s.source === `git:${s.running.url.slice(8)}`
			);
		})
		.slice(0, MAX_FEEDS);
}
const Continuity = debug.local("continuity", {
	version: 1,
	params: {
		session: SessionId,
		conversation: ConversationKey,
		tab: str({ max: 36 }),
		caller: CallerKey,
		person: PersonId,
	},
	members: { guard: str() },
});
const destination = (session: string, conversation: string) => JSON.stringify([session, conversation]);
export default defineFacet((host) => {
	host.serve(Descriptions, { compose });
	const pages = hub();
	host.serve(
		Continuity,
		({ session, caller }, self) => {
			const people = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons;
			const access = self.get(SessionAccess, { session, callerKey: caller }).answer;
			const guard = crypto.randomUUID();
			const revoke = () => pages.forget(guard);
			self.on(people, revoke);
			self.on(access, revoke);
			self.open(async () => {}, revoke);
			return { guard: self.derive([], () => guard) };
		},
		{ linger: TTL },
	);
	host.serve(
		Receiver,
		({ session, conversation, tab }, who, _admission, self) => {
			if (who.kind !== "person") throw forbidden("Person required");
			const person = who.person;
			const continuity = self.get(Continuity, { session, conversation, tab, person, caller: callerKey(who) });
			const people = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons;
			const access = self.get(SessionAccess, { session, callerKey: callerKey(who) }).answer;
			const allowed = () =>
				people.value.length === 1 && people.value[0] === person && !!access.value?.ticks.includes("send");
			const runtime = self.registry(ServerRuntime);
			const sources = self.follow((o, c) => runtime.value.plugins.sources.listed(o, c));
			const catalog = self.derive([self.registry(Descriptions), sources], ([entries, list]) =>
				eligible(entries, list),
			);
			const pending = self.writable(""),
				permit = self.writable(""),
				previous = self.writable(""),
				label = self.writable("");
			let binding: ReturnType<typeof pages.connect> | undefined;
			function close() {
				binding?.close();
				binding = undefined;
				return true;
			}
			let disposed = false;
			self.open(
				async () => {},
				() => {
					disposed = true;
					close();
				},
			);
			self.on(people, () => {
				if (!allowed()) close();
			});
			self.on(access, () => {
				if (!allowed()) close();
			});
			return {
				catalog,
				label: self.derive([label], ([x]) => x),
				pending: self.derive([pending], ([x]) => x),
				previous: self.derive([previous], ([x]) => x),
				permit: self.derive([permit], ([x]) => x),
				open: async () => {
					if (!allowed()) return false;
					binding ??= pages.connect(destination(session, conversation), {
						person,
						guard: continuity.guard.value,
						previous: (token) => {
							if (!disposed) previous.set(token);
						},
						allowed,
						catalog: () => catalog.value,
						identify: (name) => {
							if (!disposed) label.set(name);
						},
						notify: (id) => {
							if (!disposed) pending.set(id);
						},
						permit: (id) => {
							if (!disposed) permit.set(id);
						},
					});
					return true;
				},
				close: async () => close(),
				take: async ({ id }) => binding?.take(id) ?? null,
				ack: async ({ id, reply }) => binding?.ack(id, reply) ?? false,
			};
		},
		{
			admit: ({ session }, who, self) => {
				if (who.kind !== "person") return constant(deny("Person required"));
				const access = self.get(SessionAccess, { session, callerKey: callerKey(who) }).answer;
				return self.derive([self.get(RolePersons, { workspace: PI_WORKSPACE }).persons, access], ([people, a]) =>
					people.length === 1 && people[0] === who.person && a?.ticks.includes("send")
						? allow({})
						: deny("Personal session required"),
				);
			},
		},
	);
	host.serve(
		Sender,
		({ conversation }, _who, { session }) => ({
			send: ({ author, action }, ctx) =>
				pages.send(destination(session, conversation), author, action, ctx.abortSignal),
		}),
		{
			admit: (_params, who) =>
				constant(who.kind === "worker" ? allow({ session: who.session }) : deny("Session only")),
		},
	);
});
