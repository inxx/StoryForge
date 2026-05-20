---
date: 2026-05-20
project: storyforge
status: implemented-mvp
tags: [storybook, figma, designops, design-system, slack, ai-release-note]
---

# StoryForge — Storybook to DesignOps Runtime

StoryForge treats Storybook as the local source for design-system runtime metadata. The MVP implements the local scanner path first and leaves GitHub Actions out of scope.

## Runtime Flow

```text
Storybook 변경 감지
↓
StoryForge local scanner / watcher
↓
Story metadata + optional DOM snapshot 추출
↓
Figma-ready IR / sync bundle 생성
↓
Figma Plugin으로 컴포넌트/variant 적용
↓
Slack 알림
↓
AI release note 생성
```

## Current MVP

- `/index.json` first, `/stories.json` fallback.
- Story entries normalize into `storyforge.manifest.json`.
- iframe URLs are generated as `iframe.html?id={storyId}&viewMode=story&shortcuts=false&singleStory=true`.
- DOM snapshots are optional and use Playwright when installed.
- Figma IR supports component grouping, variant-axis candidates, and placeholder node trees when snapshots are unavailable.
- Slack payload generation and webhook delivery are implemented as optional notification utilities.
- Release notes are generated from manifest and snapshot diffs.

## Automation Boundary

GitHub Actions are not part of this MVP.

Figma updates follow the stable local path:

```text
StoryForge local daemon
↓
sync bundle 생성
↓
Figma Plugin 실행
↓
현재 Figma 파일에 적용
```

The plugin imports `storyforge.sync-bundle.json` or fetches it from a local StoryForge server and applies the Figma IR to the current file.

## Follow-ups

- Add Playwright as a project dependency once network/dependency installation is available.
- Expand DOM-to-Figma node fidelity for real component libraries.
- Add a Storybook addon/decorator for reliable args and argTypes runtime extraction.
- Define existing-component update policy before modifying already-published Figma libraries.
