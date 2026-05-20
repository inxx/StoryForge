figma.showUI(__html__, { width: 420, height: 520 });

figma.ui.onmessage = async (message) => {
  if (message.type === "cancel") {
    figma.closePlugin();
    return;
  }

  if (message.type !== "apply-bundle") {
    return;
  }

  try {
    const bundle = message.bundle;
    validateBundle(bundle);
    await applyBundle(bundle);
    figma.notify("StoryForge sync bundle applied.");
    figma.closePlugin();
  } catch (error) {
    figma.notify(error instanceof Error ? error.message : String(error), { error: true });
  }
};

async function applyBundle(bundle) {
  await figma.loadFontAsync({ family: "Inter", style: "Regular" });
  const page = figma.currentPage;
  let x = 0;
  let y = 0;

  for (const group of bundle.figmaIr.componentGroups) {
    const components = [];
    for (const componentPlan of group.components) {
      const component = figma.createComponent();
      component.name = componentName(group, componentPlan);
      component.x = x;
      component.y = y;
      component.fills = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }];
      component.strokes = [{ type: "SOLID", color: { r: 0.85, g: 0.85, b: 0.85 } }];
      component.cornerRadius = 8;
      const rendered = createNodeFromPlan(componentPlan.nodeTree);
      rendered.x = 16;
      rendered.y = 16;
      component.appendChild(rendered);
      component.resize(Math.max(240, rendered.width + 32), Math.max(96, rendered.height + 32));
      applyPluginMetadata(component, componentPlan);
      page.appendChild(component);
      components.push(component);
      y += 128;
    }

    if (group.mode === "componentSet" && components.length > 1) {
      const componentSet = figma.combineAsVariants(components, page);
      componentSet.name = group.componentName;
      componentSet.x = x;
      componentSet.y = 0;
      componentSet.setPluginData("storyforge.bundleVersion", bundle.generatedAt);
      x += componentSet.width + 120;
      y = 0;
    } else {
      x += 360;
      y = 0;
    }
  }
}

function createNodeFromPlan(plan) {
  if (!plan || plan.type === "TEXT") {
    return makeText(plan?.characters ?? "StoryForge layer", plan?.name ?? "Text", plan?.style);
  }

  const node = figma.createFrame();
  node.name = plan.name ?? plan.type ?? "Frame";
  node.resize(Math.max(1, plan.box?.width ?? 208), Math.max(1, plan.box?.height ?? 56));
  node.fills = toFigmaPaints(plan.style?.fills, { r: 1, g: 1, b: 1 });
  node.strokes = toFigmaPaints(plan.style?.strokes, null);
  node.strokeWeight = plan.style?.strokeWeight ?? 0;
  node.cornerRadius = plan.style?.cornerRadius ?? 0;

  if (plan.style?.layoutMode && plan.style.layoutMode !== "NONE") {
    node.layoutMode = plan.style.layoutMode;
    node.itemSpacing = plan.style.itemSpacing ?? 0;
    node.paddingTop = plan.style.padding?.top ?? 0;
    node.paddingRight = plan.style.padding?.right ?? 0;
    node.paddingBottom = plan.style.padding?.bottom ?? 0;
    node.paddingLeft = plan.style.padding?.left ?? 0;
  }

  for (const child of plan.children ?? []) {
    const childNode = createNodeFromPlan(child);
    node.appendChild(childNode);
  }

  if (plan.type === "IMAGE") {
    node.name = `${node.name} (image placeholder)`;
    node.fills = [{ type: "SOLID", color: { r: 0.94, g: 0.94, b: 0.94 } }];
  }

  return node;
}

function makeText(text, name = "Text", style = {}) {
  const node = figma.createText();
  node.name = name;
  node.characters = text;
  node.fontSize = style?.typography?.fontSize || 14;
  node.fills = toFigmaPaints([{ value: style?.typography?.color ?? "rgb(31, 35, 40)" }], { r: 0.12, g: 0.14, b: 0.16 });
  node.resize(Math.max(40, Math.min(280, text.length * 8 + 12)), Math.max(24, node.fontSize + 10));
  return node;
}

function componentName(group, componentPlan) {
  const variants = Object.entries(componentPlan.variantProperties ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join(", ");
  return variants ? `${group.componentName}, ${variants}` : `${group.componentName} / ${componentPlan.name}`;
}

function applyPluginMetadata(component, componentPlan) {
  component.setPluginData("storyforge.storyId", componentPlan.storyId);
  component.setPluginData("storyforge.iframeUrl", componentPlan.source?.iframeUrl ?? "");
  component.setPluginData("storyforge.variantProperties", JSON.stringify(componentPlan.variantProperties ?? {}));
}

function validateBundle(bundle) {
  if (!bundle || bundle.schemaVersion !== "storyforge.sync-bundle.v1") {
    throw new Error("Invalid StoryForge sync bundle.");
  }
  if (!bundle.figmaIr?.componentGroups) {
    throw new Error("Sync bundle does not contain Figma IR component groups.");
  }
}

function toFigmaPaints(paints, fallback) {
  const first = Array.isArray(paints) ? paints[0] : null;
  const color = parseCssColor(first?.value);
  if (color) {
    return [{ type: "SOLID", color }];
  }
  return fallback ? [{ type: "SOLID", color: fallback }] : [];
}

function parseCssColor(value) {
  if (!value) {
    return null;
  }
  const match = String(value).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) {
    return null;
  }
  return {
    r: Number(match[1]) / 255,
    g: Number(match[2]) / 255,
    b: Number(match[3]) / 255
  };
}
