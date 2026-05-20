import { normalizeBaseUrl, nowIso } from "../../core/src/index.js";

const INDEX_CANDIDATES = ["index.json", "stories.json"];

export async function discoverStoryIndex(storybookUrl, fetchImpl = globalThis.fetch) {
  const baseUrl = normalizeBaseUrl(storybookUrl);
  const errors = [];

  for (const candidate of INDEX_CANDIDATES) {
    const indexUrl = `${baseUrl}/${candidate}`;
    try {
      const raw = await fetchJson(indexUrl, fetchImpl);
      const stories = normalizeStoryIndex(raw, { baseUrl, indexUrl });
      return {
        schemaVersion: "storyforge.story-index.v1",
        generatedAt: nowIso(),
        baseUrl,
        indexUrl,
        indexVersion: raw.v ?? raw.version ?? "unknown",
        rawShape: raw.entries ? "entries" : "stories",
        stories
      };
    } catch (error) {
      errors.push(`${indexUrl}: ${error.message}`);
    }
  }

  throw new Error(`Could not load Storybook index. Tried ${INDEX_CANDIDATES.join(", ")}.\n${errors.join("\n")}`);
}

export function normalizeStoryIndex(raw, { baseUrl = "http://localhost:6006", indexUrl = "" } = {}) {
  const entries = raw?.entries ?? raw?.stories;
  if (!entries || typeof entries !== "object") {
    throw new Error("Storybook index must contain an entries or stories object.");
  }

  return Object.entries(entries)
    .map(([id, entry]) => normalizeStoryEntry(id, entry, baseUrl, indexUrl))
    .filter(Boolean)
    .sort((a, b) => `${a.title}/${a.name}/${a.id}`.localeCompare(`${b.title}/${b.name}/${b.id}`));
}

export function buildManifest(storyIndex) {
  return {
    schemaVersion: "storyforge.manifest.v1",
    generatedAt: nowIso(),
    source: {
      storybookUrl: storyIndex.baseUrl,
      indexUrl: storyIndex.indexUrl,
      indexVersion: storyIndex.indexVersion,
      rawShape: storyIndex.rawShape,
      storiesCount: storyIndex.stories.length
    },
    stories: storyIndex.stories
  };
}

export function buildStoryIframeUrl(baseUrl, storyId) {
  const url = new URL("iframe.html", `${normalizeBaseUrl(baseUrl)}/`);
  url.searchParams.set("id", storyId);
  url.searchParams.set("viewMode", "story");
  url.searchParams.set("shortcuts", "false");
  url.searchParams.set("singleStory", "true");
  return url.toString();
}

function normalizeStoryEntry(id, entry, baseUrl, indexUrl) {
  const type = entry?.type ?? "story";
  if (type !== "story") {
    return null;
  }

  const title = entry.title ?? entry.kind ?? inferTitleFromId(id);
  const name = entry.name ?? entry.story ?? inferStoryNameFromId(id);
  const hierarchy = title.split("/").filter(Boolean);
  const componentName = hierarchy[hierarchy.length - 1] ?? title;
  const tags = Array.isArray(entry.tags) ? [...entry.tags].sort() : [];

  return {
    id,
    title,
    name,
    componentName,
    hierarchy,
    tags,
    importPath: entry.importPath ?? entry.fileName ?? entry.parameters?.fileName ?? null,
    args: sanitizeRecord(entry.args),
    argTypes: sanitizeArgTypes(entry.argTypes),
    source: {
      indexUrl,
      iframeUrl: buildStoryIframeUrl(baseUrl, id)
    }
  };
}

async function fetchJson(url, fetchImpl) {
  if (typeof fetchImpl !== "function") {
    throw new Error("No fetch implementation is available.");
  }
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

function sanitizeRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return JSON.parse(JSON.stringify(value));
}

function sanitizeArgTypes(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const result = {};
  for (const [key, argType] of Object.entries(value)) {
    if (!argType || typeof argType !== "object") {
      continue;
    }
    result[key] = {
      name: argType.name ?? key,
      control: normalizeControl(argType.control),
      options: Array.isArray(argType.options) ? argType.options.map(String) : undefined,
      table: argType.table ? { category: argType.table.category, type: argType.table.type } : undefined
    };
  }
  return result;
}

function normalizeControl(control) {
  if (!control) {
    return undefined;
  }
  if (typeof control === "string") {
    return control;
  }
  return control.type;
}

function inferTitleFromId(id) {
  const [title] = String(id).split("--");
  return title
    .split("-")
    .map(capitalize)
    .join("/");
}

function inferStoryNameFromId(id) {
  const [, name = id] = String(id).split("--");
  return name.split("-").map(capitalize).join(" ");
}

function capitalize(value) {
  return value ? `${value[0].toUpperCase()}${value.slice(1)}` : value;
}
