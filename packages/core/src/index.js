import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export const ARTIFACT_NAMES = {
  manifest: "storyforge.manifest.json",
  snapshots: "storyforge.dom-snapshots.json",
  figmaIr: "storyforge.figma-ir.json",
  syncBundle: "storyforge.sync-bundle.json",
  releaseNote: "storyforge.release-note.md"
};

export function nowIso() {
  return new Date().toISOString();
}

export function normalizeBaseUrl(value) {
  if (!value) {
    throw new Error("A Storybook URL is required.");
  }
  const url = new URL(value);
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/$/, "");
}

export function stableStringify(value) {
  return JSON.stringify(sortRecursively(value));
}

export function hashObject(value) {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

export async function ensureDir(path) {
  await mkdir(path, { recursive: true });
}

export async function writeJsonArtifact(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export async function writeTextArtifact(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, value.endsWith("\n") ? value : `${value}\n`, "utf8");
}

export async function readJsonIfExists(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

export function buildStoryChanges(previousManifest, nextManifest) {
  const previousStories = mapById(previousManifest?.stories ?? []);
  const nextStories = mapById(nextManifest?.stories ?? []);

  const added = [];
  const removed = [];
  const changed = [];
  const unchanged = [];

  for (const story of nextStories.values()) {
    const previous = previousStories.get(story.id);
    if (!previous) {
      added.push(storySummary(story));
      continue;
    }
    if (hashComparableStory(previous) !== hashComparableStory(story)) {
      changed.push(storySummary(story));
      continue;
    }
    unchanged.push(storySummary(story));
  }

  for (const story of previousStories.values()) {
    if (!nextStories.has(story.id)) {
      removed.push(storySummary(story));
    }
  }

  return {
    added,
    removed,
    changed,
    unchangedCount: unchanged.length,
    hasChanges: added.length > 0 || removed.length > 0 || changed.length > 0
  };
}

export function buildSnapshotChanges(previousSnapshots, nextSnapshots) {
  const previous = mapSnapshots(previousSnapshots);
  const next = mapSnapshots(nextSnapshots);
  const changed = [];
  const failed = [];

  for (const snapshot of next.values()) {
    if (snapshot.status === "failed") {
      failed.push({ storyId: snapshot.storyId, reason: snapshot.reason });
      continue;
    }
    const old = previous.get(snapshot.storyId);
    if (!old || old.snapshotHash !== snapshot.snapshotHash) {
      changed.push({ storyId: snapshot.storyId, name: snapshot.name, title: snapshot.title });
    }
  }

  return {
    changed,
    failed,
    skipped: nextSnapshots?.status === "skipped",
    skipReason: nextSnapshots?.reason,
    hasChanges: changed.length > 0 || failed.length > 0
  };
}

export function hasMaterialChanges(storyChanges, snapshotChanges) {
  return Boolean(storyChanges?.hasChanges || snapshotChanges?.hasChanges);
}

export function storySummary(story) {
  return {
    id: story.id,
    title: story.title,
    name: story.name,
    componentName: story.componentName
  };
}

export function slugify(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/gi, "-")
    .replace(/^-+|-+$/g, "");
}

function mapById(stories) {
  return new Map(stories.map((story) => [story.id, story]));
}

function mapSnapshots(document) {
  return new Map((document?.snapshots ?? []).map((snapshot) => [snapshot.storyId, snapshot]));
}

function hashComparableStory(story) {
  return hashObject({
    id: story.id,
    title: story.title,
    name: story.name,
    hierarchy: story.hierarchy,
    tags: story.tags,
    importPath: story.importPath,
    args: story.args,
    argTypes: story.argTypes
  });
}

function sortRecursively(value) {
  if (Array.isArray(value)) {
    return value.map(sortRecursively);
  }
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortRecursively(value[key])])
    );
  }
  return value;
}
