# Phoenix Sticky Notes

Phoenix Sticky Notes is an independent sticky-note plugin for Obsidian Desktop. It provides a note list in the right sidebar or a separate pop-out window, and can make that list return after it is closed. The plugin is intended for short notes stored as Markdown files in the selected folder.

[日本語](README.ja.md)

## Requirements

- Obsidian Desktop 1.7.2 or later
- Desktop only
- This release is intended to be used with a dedicated note folder rather than an entire vault

The plugin was verified on Windows 11 with Obsidian Desktop 1.15.1. The 0.4.0 test run completed with 84 unit tests and 57 Obsidian end-to-end tests passing. Settings are available through settings search on Obsidian 1.13 or later, while the fallback display path and multiple-location controls were separately verified on Obsidian 1.12.7. The stated minimum version, 1.7.2, remains supported through public APIs and compatibility guards, but that exact version was not separately verified. Physical monitor disconnection and remote-desktop disconnection are not covered by automated testing.

## Manual installation

1. Open https://github.com/kairototypes/phoenix-sticky-notes/releases/latest.
2. In **Assets**, download `main.js`, `manifest.json`, and `styles.css` individually. Do not use the Source code ZIP.
3. In the Obsidian vault folder, create `.obsidian/plugins/phoenix-sticky-notes`.
4. Place the three downloaded files in that folder.
5. Restart Obsidian if it is already running.
6. Open **Settings > Community plugins**, enable Phoenix Sticky Notes, and confirm Obsidian is allowed to load community plugins.

Build from source produces `main.js`; the source repository does not include generated release files.

## Use

- Select the flame ribbon icon to open the list in the right sidebar. The save-location dropdown immediately after Phoenix selects which folder the list and **Add** use.
- Add save locations with `+` in settings. Existing vault folders appear as filtered keyboard/click suggestions; a new vault-relative path can also be typed. `-` removes only the saved candidate, not its notes. An unfilled new input does not change the current location. The previous single `folder` value migrates automatically. Select or enter `/` for the vault root. Confirm with a suggestion or Enter. Blank inputs cannot be saved.
- Select **Add** to create and edit a note in the selected location. Existing YAML frontmatter is preserved but is not shown in the body editor.
- Click a card, or focus it with Tab and press Enter or Space, to edit its title and body. The body is auto-saved after the configured delay. Enter or leaving the title saves its new name; Escape, Ctrl+S, or leaving the editor saves and ends editing.
- Open a card in its own pop-out window or in the main workspace with the card actions. Delete follows Obsidian's deletion preference after confirmation; the dialog warns that the preference may permanently delete the file.
- **Detach** is the same visible label in every language and keeps the sidebar while opening another list window. Use the ribbon command to bring that list forward. The pin control requests always-on-top behavior for supported Obsidian/Electron environments.
- Choose **Sleep forever…** from the detached list menu or command palette to stop automatic revival. Detach manually to wake it again.
- Use the palette on a note card to assign a color. Colors use the Markdown `color` property and are compatible with the same values in Floating Sticky Notes. Disabling color display preserves existing values.
- With Phoenix Mode enabled, closing only the separate list window schedules it to return once after a uniformly random delay in the configured range. The minimum and maximum can be set to the same value for a fixed delay. Manually reopening or disabling Phoenix Mode cancels the pending return.

### Note coloring

Under **Windows and startup → Enable note colors**, choose **Off** (default), **Suggest a color**, or **Automatic**. Disabling note colors also disables this control and keeps your choice.

- Suggestions appear at the top of the palette. Nothing is written until you choose a color.
- Automatic coloring runs after two seconds of inactivity or at the end of an edit. It also reacts to external changes and renames of Markdown files directly in the selected folder, even at the vault root. Use a dedicated folder. Opening the list does not recolor existing notes.
- Automatic changes write the same value to `color` and `phoenix-auto-color` in frontmatter. Choosing a color manually removes the marker and protects the color. Clear the color to allow automatic changes after the next edit.
- Japanese and English rules run locally. Suggestions can be wrong. If no color is suggested, the existing color stays in place. No note text is sent to a service.

## Settings

- **Phoenix behavior:** enable Phoenix Mode, set the minimum and maximum return delay, show a closing message, select the return effect, open the list on startup, and open it in a separate window on startup.
- **Display and windows:** select always-on-top behavior, the initial list size, individual-window size, theme behavior, and preview line counts.
- **Folders and naming:** add, remove, and search candidate save locations, then use the list dropdown to select one. `{prefix}` and `{date}` in the template are replaced. Before Obsidian 1.16, an empty template starts with `Untitled` (Japanese: `無題のファイル`) and numbers collisions. From 1.16 onward, it uses Obsidian's standard new-note name. The settings page displays the actual initial-name behavior.
- **Editing:** configure the auto-save delay and number of body lines in the editor.
- **Draft recovery:** review drafts whose original note cannot be located. Phoenix settings, commands, and startup notices expose this view.

When Phoenix Mode is off, its return-dependent controls are disabled in the actual settings UI and retain their values for the next time it is enabled.

## Draft storage, privacy, and limits

The recovery dialog writes draft text to the clipboard only when you choose **Copy text**. Phoenix does not read your clipboard.

Unsaved draft data is stored in the Obsidian profile's `localStorage` on the current device. It is **plain text, not encrypted**, and is separated by the vault's absolute base path. The key starts with `phoenix-sticky-notes:drafts:`. Stored data can include the relative note path, draft body, comparison body, and backup timestamp; unmatched drafts are retained separately. Unreadable entries may be kept under the corresponding `:invalid` key.

This is a convenience recovery mechanism, not secure storage:

- Anyone with access to the same desktop account, Obsidian profile, localStorage, or copied profile data may be able to read it.
- Draft recovery is local to the same device and Obsidian profile. It does not synchronize through the vault or another device.
- Storage may fail because of quota, profile restrictions, or profile cleanup. Copy important unsaved text elsewhere if a backup warning appears.
- Moving the vault, deleting or resetting the Obsidian profile, changing profiles, or moving the vault to another device can prevent recovery.
- Recovery never automatically recreates a deleted or moved note or overwrites another file. It requires an explicit user action.
- Restoring an unmatched draft as a new note saves its body only; YAML frontmatter is not backed up.
- Backup reads and writes can fail. Phoenix reports the failure and does not replace unreadable backup data, but loss is still possible if the local profile is removed.
- The plugin cannot detect unsaved text held in another editor or another application.

For normal draft recovery, open the marked card and choose whether to keep the draft or the file version. For an unmatched draft, use **Review unmatched drafts** and copy the text, save it as a new note, keep it, or discard it after confirmation.

## Build and test

Requirements for development are Node.js, npm, and Windows PowerShell. The end-to-end suite launches Obsidian Desktop in a temporary profile and temporary copied fixture vault; its first run may need network access to install dependencies and the pinned Obsidian version.

```powershell
npm ci
npm run lint
npm run build
npm run test:unit
npm run test:all
```

Before release, run `npm run preflight` and review [the release checklist](PREFLIGHT.md).

`npm run test:all` runs type checking, the official `eslint-plugin-obsidianmd` recommended rules, a production build, 84 unit tests with V8 coverage, and 57 desktop end-to-end tests in this order. `npm run dev` watches the TypeScript source. `npm run test:coverage`, `npm run test:failure`, `npm run obsidian:open`, and `npm run clean` provide coverage, an intentional failure check, manual inspection, and generated-file cleanup.

Test output is generated under `artifacts/` and is not part of the source release. Never run the suite against a real vault; the WebdriverIO configuration uses `tests/fixtures/vault` copied into a temporary test environment.

## AI use

AI assistance was used for implementation, review, automated test development, and documentation. Human review has not been confirmed.

## License

MIT License. Copyright (c) 2026 kairototypes.
