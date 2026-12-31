# Phoenix Sticky Notes

Phoenix Sticky Notes is an independent sticky-note plugin for Obsidian Desktop. It provides a note list in the right sidebar or a separate pop-out window, and can make that list return after it is closed. The plugin is intended for short notes stored as Markdown files in the selected folder.

[日本語](README.ja.md)

## Requirements

- Obsidian Desktop 1.7.2 or later
- Desktop only
- This release is intended to be used with a dedicated note folder rather than an entire vault

The plugin was verified on Windows 11 with Obsidian Desktop 1.15.1. The 0.4.2 test run completed with 110 unit tests and 61 Obsidian end-to-end tests passing. Settings are available through settings search on Obsidian 1.13 or later, while the fallback display path and multiple-location controls were separately verified on Obsidian 1.12.7. The stated minimum version, 1.7.2, remains supported through public APIs and compatibility guards, but that exact version was not separately verified. Physical monitor disconnection and remote-desktop disconnection are not covered by automated testing.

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
- Open a card in its own pop-out window or in the main workspace with the card actions. Deleting a sticky note deletes the original Markdown note, not just its display. The confirmation explains that a trashed note can be restored from the configured trash, while permanent deletion cannot be undone by Phoenix. Unsaved edits present when deletion starts are discarded if it succeeds; text entered during deletion is retained in Draft recovery.
- **Detach** is the same visible label in every language and keeps the sidebar while opening another list window. Use the ribbon command to bring that list forward. The pin control requests always-on-top behavior for supported Obsidian/Electron environments.
- Choose **Sleep forever…** from the detached list menu or command palette to stop automatic revival. Detach manually to wake it again.
- Use the palette on a note card to assign a color. Colors use the Markdown `color` property and are compatible with the same values in Floating Sticky Notes. Disabling color display preserves existing values.
- With Phoenix Mode enabled, closing only the separate list window schedules it to return once after a uniformly random delay in the configured range. The minimum and maximum can be set to the same value for a fixed delay. Manually reopening or disabling Phoenix Mode cancels the pending return.

### Note coloring

Under **Windows and startup → Enable note colors**, choose **Off** (default), **Suggest a color**, or **Automatic**. Disabling note colors hides these controls, stops automatic work, and preserves saved settings and colors.

- Suggestions appear at the top of the palette using the original content classifier. Nothing is written until you choose a color.
- Automatic coloring runs after two seconds of inactivity or at the end of an edit. It also reacts to external changes and renames of Markdown files directly in the selected folder, even at the vault root. Use a dedicated folder. Opening the list does not recolor existing notes.
- In Automatic mode, the **Automatic coloring strategy** selector offers four options:
  - **Content (classifier v0.4.0)** (default): the existing local Japanese/English classification rules.
  - **Impression:** six continuous scores derived from illustrative text cues, not a sentiment model or universally correct colors. Weak evidence or ties leave the previous color untouched.
  - **Similarity:** fixed character n-gram projection; similar text forms tend toward similar colors, without translation or semantic understanding.
  - **Random per note:** a stable color derived from the vault-relative note path, independent of its text. Renaming can change the color.
- Automatic changes write the same value to `color` and `phoenix-auto-color` in frontmatter. Choosing a color manually removes the marker and protects the color. Clearing the color suppresses the clear's own write notification; the next actual edit enables automatic coloring again.
- All strategies run locally and offline, use existing theme-backed colors, and send no note text to a service. No new model, dependency installation, telemetry, or vault-wide recalculation is involved. Third-party theme contrast and semantic accuracy are not guaranteed.

- To recolor existing notes, in Automatic mode click **Color existing notes too** on the strategy row. The confirmation lists the strategy, registered save locations, and note count. It includes direct Markdown files in every registered save location, not just the currently selected one; if Vault root is registered, its direct Markdown files are included. Files in nested folders are excluded unless that folder itself is registered. Manual colors are overwritten and become automatic colors. Cancel or Escape writes nothing. Indeterminate colors are unchanged, and unsaved drafts or conflicting changes are skipped. Invalid YAML and failed writes are counted separately. Note bodies and other frontmatter values are preserved, but Obsidian may reformat the settings block at the top of a note (between --- lines). Quotes, whitespace or ordering may change, and comments such as "# For the meeting" may disappear. Text in the note body, including # headings, is not changed. This also applies to regular automatic coloring, changing colors manually, and clearing a color. Phoenix does not provide a bulk undo.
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

`npm run test:all` runs type checking, the official `eslint-plugin-obsidianmd` recommended rules, a production build, 110 unit tests with V8 coverage, and 61 desktop end-to-end tests in this order. `npm run dev` watches the TypeScript source. `npm run test:coverage`, `npm run test:failure`, `npm run obsidian:open`, and `npm run clean` provide coverage, an intentional failure check, manual inspection, and generated-file cleanup.

Test output is generated under `artifacts/` and is not part of the source release. Never run the suite against a real vault; the WebdriverIO configuration uses `tests/fixtures/vault` copied into a temporary test environment.

## Feedback and support

Report bugs or suggest features through [GitHub Issues](https://github.com/kairototypes/phoenix-sticky-notes/issues). Do not post personal information or private Vault contents.

## AI use

AI assistance was used for implementation, review, automated test development, and documentation. Human review has not been confirmed.

## License

MIT License. Copyright (c) 2026 kairototypes.
