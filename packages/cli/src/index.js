import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  ARTIFACT_NAMES,
  buildSnapshotChanges,
  buildStoryChanges,
  ensureDir,
  hasMaterialChanges,
  readJsonIfExists,
  writeJsonArtifact,
  writeTextArtifact
} from "../../core/src/index.js";
import { captureStorySnapshots } from "../../dom-snapshot/src/index.js";
import { buildFigmaIr } from "../../figma-ir/src/index.js";
import { buildSlackPayload, sendSlackNotification } from "../../notifications/src/index.js";
import { buildReleaseNote, summarizeReleaseNote } from "../../release-notes/src/index.js";
import { buildManifest, discoverStoryIndex } from "../../storybook-client/src/index.js";

export async function main(argv) {
  const [command, ...rest] = argv;

  switch (command) {
    case "scan":
      await commandScan(parseArgs(rest));
      break;
    case "watch":
      await commandWatch(parseArgs(rest));
      break;
    case "inspect":
      await commandInspect(parseArgs(rest));
      break;
    case "serve":
      await commandServe(parseArgs(rest));
      break;
    case undefined:
    case "-h":
    case "--help":
      printHelp();
      break;
    default:
      throw new Error(`Unknown command: ${command}\nRun storyforge --help for usage.`);
  }
}

export async function runScan(options) {
  if (!options.url) {
    throw new Error("scan requires --url <storybook-url>.");
  }

  const outDir = resolve(String(options.out ?? ".storyforge"));
  const paths = artifactPaths(outDir);
  await ensureDir(outDir);

  const previousManifest = await readJsonIfExists(paths.manifest);
  const previousSnapshots = await readJsonIfExists(paths.snapshots);

  const storyIndex = await discoverStoryIndex(String(options.url));
  const manifest = buildManifest(storyIndex);
  const storyChanges = buildStoryChanges(previousManifest, manifest);
  const snapshots = await captureStorySnapshots(manifest, {
    enabled: !options.noSnapshots,
    timeoutMs: options.timeout ? Number(options.timeout) : undefined
  });
  const snapshotChanges = buildSnapshotChanges(previousSnapshots, snapshots);
  const figmaIr = buildFigmaIr(manifest, snapshots);
  const releaseNote = buildReleaseNote({ manifest, storyChanges, snapshotChanges, figmaIr });
  const syncBundle = buildSyncBundle({
    manifest,
    snapshots,
    figmaIr,
    storyChanges,
    snapshotChanges,
    artifacts: paths
  });

  await writeJsonArtifact(paths.manifest, manifest);
  await writeJsonArtifact(paths.snapshots, snapshots);
  await writeJsonArtifact(paths.figmaIr, figmaIr);
  await writeJsonArtifact(paths.syncBundle, syncBundle);
  await writeTextArtifact(paths.releaseNote, releaseNote);

  let slack = { sent: false, reason: "No Slack webhook URL configured." };
  const webhookUrl = options.slackWebhookUrl ?? process.env.STORYFORGE_SLACK_WEBHOOK_URL;
  if (webhookUrl && (syncBundle.needsFigmaSync || options.notifyUnchanged)) {
    slack = await sendSlackNotification(
      webhookUrl,
      buildSlackPayload({
        manifest,
        storyChanges,
        snapshotChanges,
        releaseSummary: summarizeReleaseNote(releaseNote),
        artifacts: paths
      })
    );
  }

  return {
    outDir,
    paths,
    manifest,
    snapshots,
    figmaIr,
    syncBundle,
    releaseNote,
    slack
  };
}

async function commandScan(options) {
  const result = await runScan(options);
  printScanSummary(result);
}

async function commandWatch(options) {
  const intervalMs = Number(options.interval ?? 5000);
  if (!options.url) {
    throw new Error("watch requires --url <storybook-url>.");
  }

  console.log(`StoryForge watch started (${options.url}, every ${intervalMs}ms).`);
  let running = false;
  let stopped = false;
  process.on("SIGINT", () => {
    stopped = true;
    console.log("\nStoryForge watch stopped.");
  });

  while (!stopped) {
    if (!running) {
      running = true;
      try {
        const result = await runScan(options);
        printScanSummary(result);
      } catch (error) {
        console.error(error instanceof Error ? error.message : error);
      } finally {
        running = false;
      }
    }
    await sleep(intervalMs);
  }
}

async function commandInspect(options) {
  const input = resolve(String(options.input ?? join(".storyforge", ARTIFACT_NAMES.syncBundle)));
  const document = await readJsonIfExists(input);
  if (!document) {
    throw new Error(`No artifact found at ${input}`);
  }

  if (document.schemaVersion === "storyforge.sync-bundle.v1") {
    console.log(`StoryForge sync bundle`);
    console.log(`Source: ${document.source.storybookUrl}`);
    console.log(`Needs Figma sync: ${document.needsFigmaSync ? "yes" : "no"}`);
    console.log(`Added: ${document.changes.stories.added.length}`);
    console.log(`Removed: ${document.changes.stories.removed.length}`);
    console.log(`Changed: ${document.changes.stories.changed.length}`);
    console.log(`Component groups: ${document.figmaIr.componentGroups.length}`);
    return;
  }

  if (document.schemaVersion === "storyforge.manifest.v1") {
    console.log(`StoryForge manifest`);
    console.log(`Source: ${document.source.storybookUrl}`);
    console.log(`Stories: ${document.stories.length}`);
    for (const story of document.stories.slice(0, 20)) {
      console.log(`- ${story.title} / ${story.name} (${story.id})`);
    }
    if (document.stories.length > 20) {
      console.log(`... ${document.stories.length - 20} more`);
    }
    return;
  }

  console.log(JSON.stringify(document, null, 2));
}

async function commandServe(options) {
  const outDir = resolve(String(options.out ?? ".storyforge"));
  const port = Number(options.port ?? 7349);
  const server = createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
      const filePath = resolveRequestPath(outDir, requestUrl.pathname);
      if (!filePath.startsWith(outDir)) {
        response.writeHead(403);
        response.end("Forbidden");
        return;
      }
      const body = await readFile(filePath);
      response.writeHead(200, { "content-type": contentType(filePath), "access-control-allow-origin": "*" });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end("Not found");
    }
  });

  server.listen(port, () => {
    console.log(`StoryForge artifact server: http://127.0.0.1:${port}`);
    console.log(`Sync bundle: http://127.0.0.1:${port}/bundle`);
  });
}

function buildSyncBundle({ manifest, snapshots, figmaIr, storyChanges, snapshotChanges, artifacts }) {
  return {
    schemaVersion: "storyforge.sync-bundle.v1",
    generatedAt: new Date().toISOString(),
    source: manifest.source,
    needsFigmaSync: hasMaterialChanges(storyChanges, snapshotChanges),
    artifacts: {
      manifest: artifacts.manifest,
      snapshots: artifacts.snapshots,
      figmaIr: artifacts.figmaIr,
      releaseNote: artifacts.releaseNote
    },
    changes: {
      stories: storyChanges,
      snapshots: snapshotChanges
    },
    figmaIr,
    snapshotStatus: snapshots.status,
    snapshotReason: snapshots.reason
  };
}

function artifactPaths(outDir) {
  return {
    manifest: join(outDir, ARTIFACT_NAMES.manifest),
    snapshots: join(outDir, ARTIFACT_NAMES.snapshots),
    figmaIr: join(outDir, ARTIFACT_NAMES.figmaIr),
    syncBundle: join(outDir, ARTIFACT_NAMES.syncBundle),
    releaseNote: join(outDir, ARTIFACT_NAMES.releaseNote)
  };
}

function parseArgs(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (!value.startsWith("--")) {
      if (!options._) {
        options._ = [];
      }
      options._.push(value);
      continue;
    }

    if (value.startsWith("--no-")) {
      const key = value
        .slice(5)
        .replace(/-([a-z])/g, (_, char) => char.toUpperCase());
      options[`no${key[0].toUpperCase()}${key.slice(1)}`] = true;
      continue;
    }

    const key = value.slice(2).replace(/-([a-z])/g, (_, char) => char.toUpperCase());
    if (key.startsWith("no") && key.length > 2) {
      options[key] = true;
      continue;
    }
    const next = args[index + 1];
    if (!next || next.startsWith("--")) {
      options[key] = true;
      continue;
    }
    options[key] = next;
    index += 1;
  }
  return options;
}

function printScanSummary(result) {
  const { syncBundle } = result;
  console.log(`StoryForge scan complete: ${result.outDir}`);
  console.log(`Stories: ${syncBundle.source.storiesCount}`);
  console.log(`Added: ${syncBundle.changes.stories.added.length}`);
  console.log(`Removed: ${syncBundle.changes.stories.removed.length}`);
  console.log(`Changed: ${syncBundle.changes.stories.changed.length}`);
  console.log(`Snapshot status: ${syncBundle.snapshotStatus}${syncBundle.snapshotReason ? ` (${syncBundle.snapshotReason})` : ""}`);
  console.log(`Needs Figma sync: ${syncBundle.needsFigmaSync ? "yes" : "no"}`);
}

function printHelp() {
  console.log(`StoryForge

Usage:
  storyforge scan --url <storybook-url> [--out .storyforge] [--no-snapshots]
  storyforge watch --url <storybook-url> [--interval 5000]
  storyforge inspect [--input .storyforge/storyforge.sync-bundle.json]
  storyforge serve [--out .storyforge] [--port 7349]
`);
}

function resolveRequestPath(outDir, pathname) {
  if (pathname === "/" || pathname === "/bundle") {
    return resolve(outDir, ARTIFACT_NAMES.syncBundle);
  }
  if (pathname === "/health") {
    return resolve(outDir, ARTIFACT_NAMES.syncBundle);
  }
  return resolve(outDir, pathname.replace(/^\/+/, ""));
}

function contentType(path) {
  if (path.endsWith(".json")) {
    return "application/json; charset=utf-8";
  }
  if (path.endsWith(".md")) {
    return "text/markdown; charset=utf-8";
  }
  return "text/plain; charset=utf-8";
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}
