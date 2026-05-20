import test from "node:test";
import assert from "node:assert/strict";
import { buildFigmaIr, inferVariantProperties } from "../src/index.js";

test("inferVariantProperties uses finite args and priority axes", () => {
  const properties = inferVariantProperties({
    args: { variant: "primary", size: "md", label: "Save" },
    argTypes: {
      variant: { options: ["primary", "secondary"] },
      size: { options: ["sm", "md", "lg"] }
    }
  });

  assert.deepEqual(properties, { variant: "primary", size: "md" });
});

test("buildFigmaIr creates a component set when variant axes exist", () => {
  const ir = buildFigmaIr({
    source: { storybookUrl: "http://localhost:6006" },
    stories: [
      {
        id: "button--primary",
        title: "Button",
        name: "Primary",
        componentName: "Button",
        args: { variant: "primary" },
        argTypes: { variant: { options: ["primary", "secondary"] } },
        source: { iframeUrl: "http://localhost:6006/iframe.html?id=button--primary" }
      },
      {
        id: "button--secondary",
        title: "Button",
        name: "Secondary",
        componentName: "Button",
        args: { variant: "secondary" },
        argTypes: { variant: { options: ["primary", "secondary"] } },
        source: { iframeUrl: "http://localhost:6006/iframe.html?id=button--secondary" }
      }
    ]
  });

  assert.equal(ir.componentGroups[0].mode, "componentSet");
  assert.deepEqual(ir.componentGroups[0].variantAxes[0], {
    name: "variant",
    values: ["primary", "secondary"]
  });
});
