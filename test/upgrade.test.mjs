import assert from "node:assert/strict";
import test from "node:test";
import { createHost, BACKGROUND_CONTEXT as ctx, defineFacet } from "@earendil-works/pi-roam/v1";
import { debug } from "../contract.ts";
import facet from "../web.ts";

const markers = debug.registry("markers", { version: 1 });
const inbox = debug.registry("inbox-git-test", { version: 1 });
const contributor = (key) => ({
	name: "git-test",
	facet: defineFacet((host, self) => {
		self.contribute(markers, key);
		host.serve(inbox, { compose: (rows) => rows[0]?.value });
	}),
});

test("upgrading a contributor accepts its current marker, never the retired one", async () => {
	const host = createHost({ readyTimeout: 1500 });
	const plugin = { name: "git-test-debug", facet };
	const before = {},
		after = {};
	try {
		await host.load([plugin, contributor(before)], ctx);
		const first = host.usableRegistry(inbox).value;
		const release = first.publish(before, assert.fail);
		release();
		await host.reload([plugin], ctx);
		assert.equal(first.publish(before, assert.fail), undefined);
		assert.equal(first.publish(undefined, assert.fail), undefined);
		await host.reload([plugin, contributor(after)], ctx);
		const port = host.usableRegistry(inbox).value;
		assert.equal(port.publish(before, assert.fail), undefined);
		const detach = port.publish(after, assert.fail);
		assert.equal(typeof detach, "function");
		release();
		assert.equal(port.publish(after, assert.fail), undefined);
		detach();
	} finally {
		await host.close(ctx);
	}
});
