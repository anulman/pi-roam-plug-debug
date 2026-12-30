import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { chord, defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { debug, Request, Sender } from "./contract.ts";
export default defineFacet((host) =>
	contribute(host, debug.id("tools"), (self) => {
		const tool = defineTool({
			name: "debug_mode",
			parameters: Request,
			direct: true,
			scope: "main",
			callers: ["model"],
			replay: "unsafe",
			executionMode: "sequential",
			description:
				'Only on the current person’s explicit typed or spoken request. Turn debug mode on, off, status, list or read. Omit plugins for global mode (also future registered sources), or specify one or more names from list. On defaults to 3 minutes; positive integer minutes or "indefinite" until off or disconnection. Timed capture can resume on a verified brief page reconnect until its original deadline, with eligible recent timed events preserved. The gaps field counts recording interruptions since that event (omitted for zero); nothing collected offline. Check page and recovery; reset means ask before starting again. Off immediately erases selected local buffers. Mode excluded means disconnected, excluded on return; unavailable is not a confirmed stop. Read only when explicitly asked to inspect; returns recent safe event codes to this conversation, where tool results can persist. Events use age in milliseconds, ordered by sequence. Pages lists temporary page targets for this conversation. For multiple pages, ask which visible Page label to use and pass its target only on explicit selection. Never guess, use a stale target, or retry automatically. Untargeted Off applies to all connected pages here; check each result.',
			execute: async (action, api, context) => {
				const result = (value: unknown) => ({ output: [{ type: "text" as const, text: JSON.stringify(value) }] });
				try {
					const conversationId = api.conversationId;
					const author = await api.commit(async (tx) => {
						for (const row of (await tx.scanEntries({ conversationId }, 32)).items) {
							const sender = inputAuthor(row);
							if (sender) return sender.kind === "person" ? sender.person : undefined;
						}
						return undefined;
					}, context);
					if (!author) return result({ error: "forbidden" });
					const conversation = conversationKey(conversationId);
					const reply = await chord(
						async (ctx) => (await ctx.get(Sender, { conversation })).send({ author, action }, ctx),
						context,
					);
					return result(reply);
				} catch {
					return result({ error: "unconfirmed" });
				}
			},
		});
		self.contribute(HarnessPlugins, [defineExtension({ name: debug.id("commands"), tools: [tool] })]);
	}),
);
