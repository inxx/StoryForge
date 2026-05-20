import test from "node:test";
import assert from "node:assert/strict";
import { buildStoryIframeUrl, normalizeStoryIndex } from "../src/index.js";

test("normalizes Storybook v4 entries and skips docs entries", () => {
  const stories = normalizeStoryIndex(
    {
      v: 4,
      entries: {
        "button--primary": {
          type: "story",
          title: "Components/Button",
          name: "Primary",
          importPath: "./Button.stories.tsx",
          tags: ["autodocs"],
          args: { variant: "primary", size: "md" },
          argTypes: { variant: { control: "select", options: ["primary", "secondary"] } }
        },
        "button--docs": {
          type: "docs",
          title: "Components/Button",
          name: "Docs"
        }
      }
    },
    { baseUrl: "http://localhost:6006" }
  );

  assert.equal(stories.length, 1);
  assert.equal(stories[0].componentName, "Button");
  assert.equal(stories[0].argTypes.variant.options[0], "primary");
});

test("normalizes Storybook v3 stories", () => {
  const stories = normalizeStoryIndex(
    {
      v: 3,
      stories: {
        "badge--success": {
          title: "Badge",
          name: "Success",
          parameters: { fileName: "./Badge.stories.tsx" }
        }
      }
    },
    { baseUrl: "http://localhost:6006" }
  );

  assert.equal(stories[0].id, "badge--success");
  assert.equal(stories[0].importPath, "./Badge.stories.tsx");
});

test("buildStoryIframeUrl creates single story iframe URL", () => {
  assert.equal(
    buildStoryIframeUrl("http://localhost:6006/", "button--primary"),
    "http://localhost:6006/iframe.html?id=button--primary&viewMode=story&shortcuts=false&singleStory=true"
  );
});
