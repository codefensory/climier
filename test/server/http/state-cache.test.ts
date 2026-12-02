import assert from "node:assert/strict";
  import { test } from "node:test";
  
  import { authHeaders, operation, withApi } from "./fixtures.ts";
  import { readState, writeCanonicalState } from "../../helpers.ts";
  
  type Json = { ok?: boolean; result: any };
  async function json(url: string): Promise<Json> {
    return await (await fetch(url, { headers: authHeaders() })).json() as Json;
  }
  
  function state() {
    return {
      revision: 5,
      initiatives: { alpha: { desc: "Alpha", created_at: "2026-01-01T00:00:00.000Z" } },
      nodes: {
        task: { id: "task", kind: "resolvable", subkind: "task", title: "Ship", status: "open", initiative: "alpha" },
      },
      edges: [],
      log: [
        { ts: "2026-01-01T00:00:00.000Z", agent: "alice", action: "take", node: "task" },
        { ts: "2026-01-01T00:05:00.000Z", agent: "bob", action: "add-note", node: "task", note: "second" },
      ],
    };
  }
  
  // The server caches the materialized state per project and revision. Entries
  // loaded for /read/status skip the audit log, so a status-warmed entry must
  // never satisfy a /read/log or /read/history read: without an explicit
  // "has the log" flag the cache served an empty log instead.
  test("state cache never serves a log-less entry to a log read", async () => {
    await withApi(async ({ baseUrl, projectDirs }) => {
      await writeCanonicalState(projectDirs[0], state());
      const route = (suffix: string) => `${baseUrl}/v1/projects/project-a/${suffix}`;
  
      const status = await json(route("read/status"));
      assert.equal(status.ok, true);
  
      const log = await json(route("read/log"));
      assert.equal(Array.isArray(log.result), true);
      assert.equal(log.result.length, 2, "log must not be served from a log-less cache entry");
  
      const history = await json(route("read/history/task"));
      assert.equal(history.result.entries.length, 2);
  
      const show = await json(route("read/show/task"));
      assert.equal(show.result.node.id, "task");
    });
  });
  
  test("a cached state is refreshed after a mutation bumps the revision", async () => {
    await withApi(async ({ baseUrl, projectDirs }) => {
      await writeCanonicalState(projectDirs[0], state());
      const route = (suffix: string) => `${baseUrl}/v1/projects/project-a/${suffix}`;
  
      const before = await json(route("read/state"));
      const created = await operation(baseUrl, "project-a", "task.create", {
        id: "fresh",
        initiative: "alpha",
        title: "Fresh",
        body: "body",
        acceptance: "ok",
      });
      assert.equal(created.status, 200);
      const after = await json(route("read/state"));
      assert.ok(after.result.revision > before.result.revision);
      assert.equal(after.result.nodes.fresh.id, "fresh");
      assert.equal((await readState(projectDirs[0])).nodes.fresh.id, "fresh");
    });
  });
  
  test("two projects do not evict each other's cached snapshot", async () => {
    await withApi(async ({ baseUrl, projectDirs }) => {
      await writeCanonicalState(projectDirs[0], state());
      await writeCanonicalState(projectDirs[1], state());
      const ids = ["project-a", "project-b"];
      const bodies: Json[] = [];
      for (const id of ids) {
        for (let i = 0; i < 3; i += 1) {
          const response = await fetch(`${baseUrl}/v1/projects/${id}/ui/snapshot`, { headers: authHeaders() });
          assert.equal(response.status, 200);
          bodies.push(await response.json() as Json);
        }
      }
      for (let index = 0; index < bodies.length; index += 1) {
        assert.equal(bodies[index].result.project.id, ids[Math.floor(index / 3)]);
      }
    });
  });
  