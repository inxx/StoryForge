export function buildReleaseNote({ manifest, storyChanges, snapshotChanges, figmaIr }) {
  const changedGroups = findChangedComponentGroups(figmaIr, storyChanges, snapshotChanges);
  const lines = [];

  lines.push("# StoryForge Release Note");
  lines.push("");
  lines.push(`Generated from: ${manifest.source.storybookUrl}`);
  lines.push(`Stories scanned: ${manifest.stories.length}`);
  lines.push("");
  lines.push("## What Changed");
  lines.push("");
  appendChangeList(lines, "Added stories", storyChanges.added);
  appendChangeList(lines, "Removed stories", storyChanges.removed);
  appendChangeList(lines, "Changed stories", storyChanges.changed);
  appendChangeList(lines, "Visual snapshot changes", snapshotChanges.changed);
  if (snapshotChanges.skipped) {
    lines.push(`- DOM snapshot: skipped (${snapshotChanges.skipReason})`);
  }
  if (snapshotChanges.failed?.length) {
    for (const failure of snapshotChanges.failed) {
      lines.push(`- Snapshot failed: ${failure.storyId} (${failure.reason})`);
    }
  }
  if (!storyChanges.hasChanges && !snapshotChanges.hasChanges) {
    lines.push("- No material Storybook metadata or snapshot changes detected.");
  }

  lines.push("");
  lines.push("## Design System Impact");
  lines.push("");
  if (changedGroups.length === 0) {
    lines.push("- No component group changes require design-system review.");
  } else {
    for (const group of changedGroups) {
      lines.push(`- ${group.componentName}: ${group.mode}, ${group.variantAxes.length} variant axis candidate(s).`);
    }
  }

  lines.push("");
  lines.push("## Variant / Property Notes");
  lines.push("");
  for (const group of figmaIr.componentGroups) {
    if (group.variantAxes.length === 0) {
      lines.push(`- ${group.componentName}: no stable variant axis detected; keep as individual components for now.`);
      continue;
    }
    const axisText = group.variantAxes.map((axis) => `${axis.name}=${axis.values.join("|")}`).join(", ");
    lines.push(`- ${group.componentName}: ${axisText}`);
  }

  lines.push("");
  lines.push("## Review Checklist");
  lines.push("");
  lines.push("- Confirm whether Figma sync bundle should be applied.");
  lines.push("- Check generated variants for naming and axis accuracy.");
  lines.push("- Update component usage/admin docs if args or controls changed.");
  lines.push("- Treat removed stories or removed variant values as breaking-change candidates.");

  return `${lines.join("\n")}\n`;
}

export function summarizeReleaseNote(markdown, maxLines = 8) {
  return markdown
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .slice(0, maxLines)
    .join("\n");
}

function appendChangeList(lines, title, changes) {
  if (!changes?.length) {
    lines.push(`- ${title}: none`);
    return;
  }
  for (const change of changes) {
    lines.push(`- ${title}: ${change.title ?? ""} / ${change.name ?? change.storyId ?? change.id}`);
  }
}

function findChangedComponentGroups(figmaIr, storyChanges, snapshotChanges) {
  const changedStoryIds = new Set([
    ...storyChanges.added.map((story) => story.id),
    ...storyChanges.changed.map((story) => story.id),
    ...snapshotChanges.changed.map((story) => story.storyId)
  ]);

  return figmaIr.componentGroups.filter((group) =>
    group.components.some((component) => changedStoryIds.has(component.storyId))
  );
}
