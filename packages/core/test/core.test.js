import test from "node:test";
import assert from "node:assert/strict";
import { buildStoryChanges, hashObject } from "../src/index.js";

test("hashObject is stable for object key order", () => {
  assert.equal(hashObject({ b: 1, a: 2 }), hashObject({ a: 2, b: 1 }));
});

test("buildStoryChanges detects added, removed, and changed stories", () => {
  const previous = {
    stories: [
      { id: "button--primary", title: "Button", name: "Primary" },
      { id: "badge--success", title: "Badge", name: "Success" }
    ]
  };
  const next = {
    stories: [
      { id: "button--primary", title: "Button", name: "Primary Large" },
      { id: "input--default", title: "Input", name: "Default" }
    ]
  };

  const changes = buildStoryChanges(previous, next);

  assert.equal(changes.added.length, 1);
  assert.equal(changes.removed.length, 1);
  assert.equal(changes.changed.length, 1);
  assert.equal(changes.hasChanges, true);
});
