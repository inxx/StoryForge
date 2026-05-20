# StoryForge

StoryForge turns Storybook into a local DesignOps runtime.

The first implementation focuses on the safe local path:

```text
Storybook index
-> story manifest
-> optional DOM snapshots
-> Figma-ready IR
-> sync bundle
-> Slack payload
-> AI-ready release note
```

GitHub Actions are intentionally out of scope for v1. Figma canvas writes are handled by a user-run Figma plugin, because the Plugin API can create and modify components in the open file while the public REST API is not a general headless canvas writer.

## Quick Start

```bash
npm test
npm run storyforge -- scan --url http://localhost:6006 --out .storyforge
npm run storyforge -- inspect --input .storyforge/storyforge.sync-bundle.json
npm run storyforge -- serve --out .storyforge --port 7349
```

DOM snapshots use Playwright when it is installed in the project. Without Playwright, StoryForge still emits a manifest, Figma IR placeholders, a sync bundle, and a release note with a clear snapshot skip reason.

## Commands

- `storyforge scan --url <storybook-url> --out .storyforge`
- `storyforge watch --url <storybook-url> --out .storyforge --interval 5000`
- `storyforge inspect --input .storyforge/storyforge.sync-bundle.json`
- `storyforge serve --out .storyforge --port 7349`

Slack notifications are optional:

```bash
STORYFORGE_SLACK_WEBHOOK_URL=https://hooks.slack.com/services/... \
  npm run storyforge -- watch --url http://localhost:6006
```

## Outputs

- `.storyforge/storyforge.manifest.json`
- `.storyforge/storyforge.dom-snapshots.json`
- `.storyforge/storyforge.figma-ir.json`
- `.storyforge/storyforge.sync-bundle.json`
- `.storyforge/storyforge.release-note.md`

## Fixture

A dependency-free static Storybook-like fixture lives in `fixtures/static-storybook`.

```bash
node fixtures/static-storybook/server.js
npm run storyforge -- scan --url http://127.0.0.1:6006 --out .storyforge --no-snapshots
```
