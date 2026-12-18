# OpenCode Work Indicator

An optional TUI companion for [OpenCode](https://opencode.ai) that shows how long
an agent has been working, adds activity to the terminal title, and can notify
you when a session finishes or fails.

```text
⠹ working · 1m 24s
⠹ OC | Migrate the deployment to Cloudflare
```

## Features

- Animated spinner and elapsed time in the prompt footer and the home screen.
- A **Status** section in the session sidebar: `working · 1m 24s` while it runs, then
  `✓ done in 3m 07s · 2m ago` or `✗ failed after 40s`, and `idle` before the first run.
- Terminal title activity indicator, including the number of busy sessions.
- Optional completion and failure notifications, with optional sounds. Notifications
  are sent only while the terminal is blurred.
- `/work-indicator` (also `/trabajo`) and the command palette toggle to hide or show
  the inline indicator.
- Optional experimental hiding of the session-tab close button.

OpenCode already provides session tabs and status indicators. This plugin adds
elapsed time and terminal-title visibility; it does not implement tab navigation.

## Install

### Local checkout

```sh
git clone https://github.com/AlexDBdevops/opencode-work-indicator.git \
  ~/.config/opencode/plugins/work-indicator
```

Add the plugin to `~/.config/opencode/cli.json`:

```json
{
  "$schema": "https://opencode.ai/v2/cli.json",
  "plugins": [
    {
      "package": "./plugins/work-indicator",
      "options": {
        "notifications": {
          "enabled": true,
          "onSuccess": true,
          "onFailure": true,
          "includeChildSessions": false,
          "sound": true,
          "volume": 0.5
        }
      }
    }
  ]
}
```

OpenCode watches `cli.json` and reloads valid changes automatically.

### npm

The npm package is not published yet. Once available, add its package name to
the `plugins` array in `~/.config/opencode/cli.json`:

```json
{
  "plugins": ["opencode-work-indicator"]
}
```

The next planned npm release is `0.3.1`. Publishing requires npm account
access; the repository's release workflow also requires the `NPM_TOKEN`
GitHub Actions secret.

## Configuration

All options are optional:

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `frames` | `string[]` | Braille spinner | Spinner frames, in order. |
| `seconds` | `boolean` | `true` | Show elapsed time. |
| `title` | `boolean` | `true` | Add the spinner to the terminal title while sessions are running. |
| `closeButton` | `boolean` | `true` | Set to `false` to hide the session-tab ✕. This relies on private renderer internals and may break in a future OpenCode release. |
| `notifications.enabled` | `boolean` | `false` | Enable completion/failure notifications. |
| `notifications.onSuccess` | `boolean` | `true` | Notify when a session completes successfully. |
| `notifications.onFailure` | `boolean` | `true` | Notify when a session fails. |
| `notifications.includeChildSessions` | `boolean` | `false` | Also notify for child/subagent sessions. |
| `notifications.sound` | `boolean` | `true` | Play the built-in `done` or `error` sound with the notification. |
| `notifications.volume` | `number` | `0.5` | Sound volume from `0` to `1`. |

Notifications use OpenCode's built-in attention API and are requested only
when the terminal is blurred. The OS or OpenCode attention settings can still
disable them.

To customize the spinner:

```json
{
  "package": "./plugins/work-indicator",
  "options": {
    "frames": ["·", "✢", "✳", "✶"],
    "seconds": true,
    "title": true
  }
}
```

## Experimental tab groups and colors

The plugin can keep related session tabs together and tint their titles:

- `/tab-group` (alias `/grupo`) assigns the active tab to a named group, lets you
  create groups, or removes it from a group. The plugin reorders open tabs so
  groups stay contiguous.
- `/tab-color` (alias `/color`) picks a preset or custom hex color for the active
  tab, or for its whole group.
- Assignments are stored in the plugin's local TUI storage, so they survive
  reloads.

This is experimental: OpenCode has no public tab group/color API yet, so the
plugin uses renderer internals to tint tab titles. There are no collapsible
group headers, and a future OpenCode update may break or ignore the tinting.

## Session tab indicators

OpenCode can show session status directly in its tab strip:

```json
{
  "tabs": {
    "mode": "on",
    "layout": "horizontal",
    "indicators": "status"
  }
}
```

Use OpenCode's own keybindings for tab navigation. Work Indicator does not
override them.

## Compatibility

- OpenCode 2.4 or newer.
- TUI-only plugin; it does not add server tools or send session data elsewhere.
- The close-button option is experimental because it uses private renderer internals.

## Development

```sh
npm ci
npx tsc --noEmit
```

MIT licensed.

## Related project

For model quota handling, provider failures, and automatic model fallback, see
[OpenCode Mission Control](https://github.com/AlexDBdevops/opencode-mission-control).
