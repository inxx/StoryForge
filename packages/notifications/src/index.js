export function buildSlackPayload({ manifest, storyChanges, snapshotChanges, releaseSummary, artifacts }) {
  const changedCount =
    storyChanges.added.length +
    storyChanges.removed.length +
    storyChanges.changed.length +
    snapshotChanges.changed.length;

  return {
    text: `StoryForge Sync ${changedCount > 0 ? "Ready" : "Checked"}`,
    blocks: [
      {
        type: "header",
        text: {
          type: "plain_text",
          text: `StoryForge Sync ${changedCount > 0 ? "Ready" : "Checked"}`
        }
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: [
            `*Storybook:* ${manifest.source.storybookUrl}`,
            `*Stories:* ${manifest.stories.length}`,
            `*Added:* ${storyChanges.added.length}`,
            `*Removed:* ${storyChanges.removed.length}`,
            `*Changed:* ${storyChanges.changed.length}`,
            `*Snapshot changes:* ${snapshotChanges.changed.length}`
          ].join("\n")
        }
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: releaseSummary || "No material changes detected."
        }
      },
      {
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: `Bundle: ${artifacts.syncBundle} | Release note: ${artifacts.releaseNote}`
          }
        ]
      }
    ]
  };
}

export async function sendSlackNotification(webhookUrl, payload, fetchImpl = globalThis.fetch) {
  if (!webhookUrl) {
    return { sent: false, reason: "No Slack webhook URL configured." };
  }
  if (typeof fetchImpl !== "function") {
    return { sent: false, reason: "No fetch implementation is available." };
  }

  const response = await fetchImpl(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });

  return {
    sent: response.ok,
    status: response.status,
    reason: response.ok ? undefined : await response.text().catch(() => "Slack webhook request failed.")
  };
}
