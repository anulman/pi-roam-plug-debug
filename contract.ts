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
import { MAX_EVENTS, MAX_MINUTES, MAX_READ } from "./diag-ring.ts";

export { debugPlugin as debug } from "./plugin.ts";

import { debugPlugin as debug } from "./plugin.ts";

const name = str({ pattern: "^[a-z][a-z0-9-]{0,30}$", max: 31 });
const code = str({ pattern: "^[a-z][a-z0-9-]*(?:[.][a-zA-Z][a-zA-Z0-9-]*)+$", max: 72 });
const names = arr(name, { min: 1, max: 32 });
export const Action = obj({
	cmd: oneOf("on", "status", "read", "list", "off"),
	plugins: opt(names),
	minutes: opt(union([lit("indefinite"), int({ min: 1, max: MAX_MINUTES })])),
});
export type Action = Static<typeof Action>;
const id = str({ max: 36, pattern: "^[a-f0-9-]{36}$" });
const ms = int({ min: 0, max: Number.MAX_SAFE_INTEGER });
const duration = union([ms, nul()]);
export const Report = obj({
	global: obj({ mode: oneOf("off", "timed", "indefinite"), remainingMs: duration, excluded: arr(name, { max: 32 }) }),
	plugins: arr(
		obj({ name, mode: oneOf("off", "timed", "indefinite", "unavailable", "excluded"), remainingMs: duration }),
		{ max: 32 },
	),
	events: opt(arr(obj({ seq: ms, ms: int({ min: 0, max: 180000 }), code }), { max: MAX_READ })),
	retained: opt(int({ min: 0, max: MAX_EVENTS })),
});
export type Report = Static<typeof Report>;
export const Reply = union([
	Report,
	obj({ error: oneOf("offline", "unconfirmed", "ambiguous", "busy", "invalid", "unavailable", "forbidden") }),
]);
export type Reply = Static<typeof Reply>;
export const Declaration = obj({ name, codes: arr(code, { min: 1, max: 256 }), scoped: bool() });
export type Declaration = Static<typeof Declaration>;
export const Catalog = arr(obj({ source: str({ max: 128 }), declaration: Declaration }), { max: 32 });
export type Catalog = Static<typeof Catalog>;
export const Descriptions = debug.registry<Declaration, Catalog>("catalog", { version: 1 });
export const Receiver = debug.remote(
	"receiver",
	{
		version: 1,
		params: { session: SessionId, conversation: ConversationKey, tab: id },
		hostAddress: () => Server(),
		admission: obj({}),
		state: { catalog: Catalog, pending: str({ max: 36 }), permit: str({ max: 36 }) },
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
	version: 1,
	params: { conversation: ConversationKey },
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: { send: method(obj({ author: PersonId, action: Action }), Reply) },
});
