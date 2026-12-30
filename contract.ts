import {
	arr,
	bool,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { MAX_EVENTS, MAX_FEEDS, MAX_MINUTES, MAX_READ, TTL } from "./diag-ring.ts";
import { debugPlugin as debug } from "./plugin.ts";

export { debug };

const name = str({ pattern: "^[a-z][a-z0-9-]{0,30}$", max: 31 });
const code = str({ pattern: "^[a-z][a-z0-9-]*(?:[.][a-zA-Z][a-zA-Z0-9-]*)+$", max: 72 });
const names = arr(name, { min: 1, max: MAX_FEEDS });
const command = {
	cmd: oneOf("on", "status", "read", "list", "off"),
	plugins: opt(names),
	minutes: opt(union([lit("indefinite"), int({ min: 1, max: MAX_MINUTES })])),
};
export const Action = obj(command);
export type Action = Static<typeof Action>;
const id = str({ max: 36, pattern: "^[a-f0-9-]{36}$" });
const ms = int({ min: 0, max: Number.MAX_SAFE_INTEGER });
const duration = union([ms, nul()]);
const report = {
	global: obj({
		mode: oneOf("off", "timed", "indefinite"),
		remainingMs: duration,
		excluded: arr(name, { max: MAX_FEEDS }),
	}),
	plugins: arr(
		obj({ name, mode: oneOf("off", "timed", "indefinite", "unavailable", "excluded"), remainingMs: duration }),
		{ max: MAX_FEEDS },
	),
	events: opt(
		arr(
			obj({
				seq: ms,
				ms: int({ min: 0, max: TTL }),
				gaps: opt(int({ min: 1, max: Number.MAX_SAFE_INTEGER })),
				code,
			}),
			{ max: MAX_READ },
		),
	),
	retained: opt(int({ min: 0, max: MAX_EVENTS })),
	recovery: opt(oneOf("fresh", "resumed", "reset")),
};
export const Report = obj(report);
export type Report = Static<typeof Report>;
export const Reply = union([
	Report,
	obj({ error: oneOf("offline", "unconfirmed", "ambiguous", "busy", "invalid", "unavailable", "forbidden") }),
]);
export type Reply = Static<typeof Reply>;
const target = str({ max: 36, pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" });
export const Request = obj({
	...command,
	cmd: oneOf("pages", "on", "status", "read", "list", "off"),
	target: opt(target),
});
export type Request = Static<typeof Request>;
const page = { label: str({ max: 40 }), target };
const Dispatch = union([
	obj({ ...report, page: obj(page) }),
	Reply,
	obj({ error: lit("stale") }),
	obj({ error: opt(lit("ambiguous")), pages: arr(obj(page)), instruction: str({ max: 200 }) }),
	obj({ stops: arr(obj({ ...page, reply: Reply })), confirmed: bool() }),
]);
export type Dispatch = Static<typeof Dispatch>;
export const Declaration = obj({ name, codes: arr(code, { min: 1, max: 256 }), scoped: bool() });
export type Declaration = Static<typeof Declaration>;
export const Catalog = arr(obj({ source: str({ max: 128 }), declaration: Declaration }), { max: MAX_FEEDS });
export type Catalog = Static<typeof Catalog>;
export const Descriptions = debug.registry<Declaration, Catalog>("catalog", { version: 1 });
export const Receiver = debug.remote(
	"receiver",
	{
		version: 3,
		params: { session: SessionId, conversation: ConversationKey, tab: id },
		hostAddress: () => Server(),
		admission: obj({}),
		state: {
			catalog: Catalog,
			label: str({ max: 40 }),
			pending: str({ max: 36 }),
			permit: str({ max: 36 }),
			previous: str({ max: 36 }),
		},
		methods: {
			open: method(obj({}), bool()),
			take: method(obj({ id }), union([Action, nul()])),
			ack: method(obj({ id, reply: Reply }), bool()),
			close: method(obj({}), bool()),
		},
	},
	{ linger: false },
);
export const Sender = debug.remote("sender", {
	version: 3,
	params: { conversation: ConversationKey },
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: { send: method(obj({ author: PersonId, action: Request }), Dispatch) },
});
