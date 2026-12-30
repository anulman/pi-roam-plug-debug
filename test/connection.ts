import type { Request } from "../contract.ts";
import { hub } from "../diag-hub.ts";
import { Capture } from "../diag-ring.ts";

export function fixture() {
	const route = hub();
	let now = 0;
	function connect(code: string, person = "owner", key = "conversation", guard: string = crypto.randomUUID()) {
		const state = { previous: "", permit: "", label: "", pending: "", allowed: true, manual: false, deliveries: 0 };
		const capture = new Capture({ wall: () => now, mono: () => now, later: () => () => {} });
		let emit = () => {};
		capture.register({
			name: "audio",
			codes: [code],
			bind(sink, signal) {
				emit = () => {
					if (!signal.aborted) sink(code);
				};
				return true;
			},
		});
		const binding = route.connect(key, {
			person,
			guard,
			previous(token) {
				state.previous = token;
			},
			allowed: () => state.allowed,
			catalog: () => [{ source: "audio", declaration: { name: "audio", scoped: false, codes: [code] } }],
			permit(id) {
				state.permit = id;
				capture.clear();
			},
			identify(label) {
				state.label = label;
			},
			notify(id) {
				state.pending = id;
				if (!id) return;
				state.deliveries++;
				if (!state.manual) queueMicrotask(() => respond(id));
			},
		});
		function respond(id = state.pending) {
			const action = binding.take(id);
			if (!action) return false;
			return binding.ack(id, capture.command(action));
		}
		return { state, capture, respond, binding, emit: () => emit() };
	}
	return {
		connect,
		forget: route.forget,
		advance: (ms: number) => {
			now += ms;
		},
		send: (request: Request, signal?: AbortSignal, person = "owner", key = "conversation") =>
			route.send(key, person, request, signal),
	};
}
