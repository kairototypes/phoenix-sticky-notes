# Phoenix Sticky Notes

Phoenix Sticky Notes is an independent sticky-note plugin for Obsidian. Version 0.6.0 adds mobile support with the limitations described below. It provides a note list in the right sidebar or a separate pop-out window, and can make that list return after it is closed. The plugin is intended for short notes stored as Markdown files in the selected folder.

[日本語](README.ja.md)

## 0.6.1: license notice in release files

Both `main.js` and `styles.css` now include the full [MIT license](LICENSE), even when installed without the source repository. No plugin behavior, settings, data format or minimum app version changed.

## 0.6.0 mobile support

**Testing limitations:** The maintainer approved this GitHub release with physical Android, iPhone and iPad devices, a real synchronization service, and the exact minimum app versions not yet verified. Android emulator checks and desktop mobile emulation are not physical-device tests. Before using it with valuable notes, back up your vault and try it in a dedicated test vault. Version 0.5.2 and earlier releases are unchanged. Desktop supports Obsidian 1.7.2 or later, and mobile requires Obsidian 1.8.7 or later and both vault-scoped local storage APIs.

- The Show sticky notes command opens the right sidebar. Enable the optional Quick memo feature, then run Create quick memo to create one note in the current location without a hardware keyboard. If your Obsidian version supports adding a command to its mobile toolbar or pull-down action, see the [official mobile guide](https://obsidian.md/help/mobile). Setting labels vary by version and device.
- Tap the body to edit directly. Tap the heading to reveal or hide its actions without opening the keyboard; use the rename action to edit the name. Choose Done to save the body and title and end editing. Hiding the keyboard alone does not end editing. Desktop keyboard and window behavior is unchanged.
- Search, color filters, sorting, pinning, archive/restore and promotion use the shared note operations. Actions scroll horizontally on narrow screens. Separate windows, always-on-top and Phoenix return effects are desktop-only; optional features appear first on mobile. Existing desktop settings are retained.
- Synchronization of saved Markdown and settings is the user's responsibility. Unsaved drafts are device-local plain text. Mobile uses the documented vault-scoped local storage API (loadLocalStorage / saveLocalStorage) only on Obsidian 1.8.7 or later when both functions are available; desktop retains its existing localStorage key. On mobile versions before 1.8.7 or if either function is unavailable, Phoenix displays an update notice and does not initialize its features. The list, editing, quick memo, draft recovery, settings and automatic actions are unavailable; no notes, settings or draft backups are read or written. On supported versions, temporary backup failures preserve existing data; use Done to save, or copy important text if needed. Uncertain file identities retain unmatched drafts. Cross-device recovery of unsaved drafts, detecting all simultaneous edits before synchronization, and preserving input immediately before forced termination are not guaranteed. If storage fails or a warning appears, separately save important text.

## 0.5.2: write, return to work, keep what matters

The plus button and Quick memo now use the same creation path. A new note never changes another list’s search or color filters. When filters hide the new note, Phoenix clears them in the active list and offers an explicit return after the note is saved and editing ends. Draft conflicts show both versions clearly, with a separate confirmation before discarding a draft.

## Choose the tools you need

The Phoenix section controls the detached list's return. Optional features start off; your notes and existing settings are kept.

- **Copy text** writes only the note body to the clipboard after you click Copy. It uses the current editor text and excludes the title and frontmatter. No clipboard reading or background copying.
- **Search and color filters** combine a case-insensitive title/body search in the current location with any selected color. Click the search icon to expand the search field; click the icon again, the × button, or press Escape in the field to close it and clear only the text filter. Checked swatches show your choices. Open the filter icon, then select any number of swatches without closing the palette. This only changes the list, not the notes. No color finds notes without a color; All clears the color filter. A no-match message shows the active query and color count with a single Clear filters action.
- **Pin and sort** keep pinned notes first, using the order selected in the sort icon’s menu (updated, created or title) within each group. A check marks the current order. This is independent of keeping a window on top.
- **Archive** moves the note file after saving edits. Set the destination beside each save location (default: its `Archive` folder); select an existing folder from suggestions or enter a new path. Confirm a new path with Enter or by leaving the field; pressing Enter on an empty field restores the default. Open the **Archived notes** icon above the list and choose **Restore** to move a note back. Successful archiving also offers **Undo** in the notification. Failed saves and name conflicts never overwrite another note. Turning archiving off keeps the archive and its restore records.
- **Color strategy** applies to both palette suggestions and automatic coloring. Bulk coloring is available only in Automatic mode.
- **Layout** puts the save location and enabled toolbar icons in one compact row when space permits. The search field adds a row only while open. Card action buttons remain on one line using a 2 px gap and the same hit areas. The detached window adapts its minimum width to visible actions; a narrow sidebar can scroll the card header horizontally. A soft edge indicates more actions, and Tab brings each focused action fully into view.


## Requirements

- Obsidian Desktop 1.7.2 or later
- Obsidian Mobile 1.8.7 or later with both vault-scoped local APIs (loadLocalStorage / saveLocalStorage)
- Version 0.6.0 enables mobile use under the requirements above; 0.5.2 and earlier are desktop-only.
- This release is intended to be used with a dedicated note folder rather than an entire vault

Version 0.6.0 passed 135 unit tests, 81 Obsidian Desktop 1.15.1 tests, 3 legacy Desktop 1.12.7 tests, and 16 tests in Obsidian Desktop’s mobile emulation. The final released build also passed targeted actual Android 16 emulator / Obsidian Android 1.16.2 startup, note creation, filtered Quick memo with the keyboard open and Done visible, exact save/filter restoration, and draft recovery while preserving another same-name vault. The exact 1.8.7 version threshold was unit tested. Targeted missing-API startup refusal and supported-storage-failure tests passed on desktop mobile emulation in 1.15.1 and 1.12.7 (2 each). The earlier 0.6.0 Android 16 emulator build in Obsidian Android 1.16.2 verified CRUD, organization, settings, draft conflicts and isolation between two same-name vaults, keyboard/rotation/lock recovery, and three themes. The emulator does not count as physical-device coverage; actual Japanese Android IME/UI, iOS/iPadOS, real sync and the exact minimum supported mobile version 1.8.7 on a real device remain unverified. Version 0.5.2 passed 120 unit tests, 81 Obsidian Desktop 1.15.1 end-to-end tests, and 3 Obsidian 1.12.7 end-to-end tests on Windows 11, including retained 0.5.1 settings, note bytes, hotkey and dormant window state. Version 0.5.1 was verified on Windows 11: 117 unit tests, 72 Obsidian 1.15.1 end-to-end tests, and 2 Obsidian 1.12.7 end-to-end tests passed, including migration from representative 0.5.0 settings with note bytes unchanged.  The 0.5.0 test run passed 114 unit tests, 64 Obsidian 1.15.1 end-to-end tests and 2 Obsidian 1.12.7 end-to-end tests, including migration from representative 0.4.2 settings without changing note bytes. Settings are available through settings search on Obsidian 1.13 or later, while the fallback display path and multiple-location controls were separately verified on Obsidian 1.12.7. The desktop minimum version 1.7.2 is retained through public APIs and compatibility guards, but that exact desktop version was not separately verified; the mobile runtime explicitly requires 1.8.7 or later. Physical monitor disconnection and remote-desktop disconnection are not covered by automated testing.

## Manual installation (published releases)

For mobile use, check the requirements above and try the three release assets in a dedicated test vault before using valuable notes.

1. Open https://github.com/kairototypes/phoenix-sticky-notes/releases/latest.
2. In **Assets**, download `main.js`, `manifest.json`, and `styles.css` individually. Do not use the Source code ZIP.
3. In the Obsidian vault folder, create `.obsidian/plugins/phoenix-sticky-notes`.
4. Place the three downloaded files in that folder.
5. Restart Obsidian if it is already running.
6. Open **Settings > Community plugins**, enable Phoenix Sticky Notes, and confirm Obsidian is allowed to load community plugins.

Build from source produces `main.js`; the source repository does not include generated release files.

## Use

- Select the flame ribbon icon to open the list in the right sidebar. The save-location dropdown selects which folder the list and the plus icon use.
- Add save locations with `+` in settings. Existing vault folders appear as filtered keyboard/click suggestions; a new vault-relative path can also be typed. `-` removes only the saved candidate, not its notes. An unfilled new input does not change the current location. The previous single `folder` value migrates automatically. Select or enter `/` for the vault root. Confirm with a suggestion or Enter. Blank inputs cannot be saved.
- Select the **plus icon** to create and edit a note in the selected location. Existing YAML frontmatter is preserved but is not shown in the body editor.
- **Quick memo:** enable it under Optional features and assign a key to Create quick memo in Obsidian's Hotkeys settings (no default key), or use the command palette. It uses the list in your current window or opens the main sidebar. Both creation routes focus the body. Only when filters would hide the new note do they clear the active list's search and colors. After successfully saving and ending editing, **Restore previous filters** returns to the previous conditions. Changing the location or manually editing the conditions cancels this action. Pins, sort order and scheduled Phoenix returns stay unchanged.
- Click a card, or focus it with Tab and press Enter or Space, to edit its title and body. The body is auto-saved after the configured delay. Enter or leaving the title saves its new name; **Escape also saves and ends editing**, as do Ctrl+S and leaving the editor. If saving stops because the file changed elsewhere, compare Your draft (editable) with Current file (read-only); you can retain the draft, save your edited text, or open a separate discard confirmation. Cancel or Escape in that confirmation keeps the draft.
- **Move to a regular note:** enable it under Optional features. On a card, use Move to a regular note to search and select an existing vault folder, optionally edit the filename, preview the resulting path and confirm. Registered sticky-note folders themselves, and archive destinations and their descendants, are excluded. The folder input uses the same Obsidian suggestions as the save-location settings. The file itself moves through Obsidian's file manager; body and YAML are retained and link updates follow Obsidian settings. Failed saves, conflicting changes and name collisions stop the move. A successful move removes the card and its sticky-note pin, without creating archive history. It does not appear in the archive list. To return it to the sticky-note list, move it back using Obsidian.
- Both Quick memo and Move to a regular note default to off independently. Turning them off preserves existing notes, settings and key assignments.
- Open a card in its own pop-out window or in the main workspace with the card actions. Deleting a sticky note deletes the original Markdown note, not just its display. The confirmation explains that a trashed note can be restored from the configured trash, while permanent deletion cannot be undone by Phoenix. Unsaved edits present when deletion starts are discarded if it succeeds; text entered during deletion is retained in Draft recovery.
- The **open in separate window icon** keeps the sidebar while opening another list window. Use the ribbon command to bring that list forward. The pin control requests always-on-top behavior for supported Obsidian/Electron environments.
- Choose **Sleep forever…** from the detached list menu or command palette to stop automatic revival. Open the separate list manually to wake it again.
- Use the palette on a note card to assign a color. Colors use the Markdown `color` property and are compatible with the same values in Floating Sticky Notes. Disabling color display preserves existing values.
- With Phoenix Mode enabled, closing only the separate list window schedules it to return once after a uniformly random delay in the configured range. The minimum and maximum can be set to the same value for a fixed delay. Manually reopening or disabling Phoenix Mode cancels the pending return.

### Note coloring

Under **Optional features → Enable note colors**, choose **Off** (default), **Suggest a color**, or **Automatic**. Disabling note colors hides these controls, stops automatic work, and preserves saved settings and colors.

- Suggestions appear at the top of the palette using the selected color strategy. Nothing is written until you choose a color.
- Automatic coloring runs after two seconds of inactivity or at the end of an edit. It also reacts to external changes and renames of Markdown files directly in the selected folder, even at the vault root. Use a dedicated folder. Opening the list does not recolor existing notes.
- In Suggest a color and Automatic modes, the **Color strategy** selector offers four options:
  - **Content (classifier v0.4.0)** (default): the existing local Japanese/English classification rules.
  - **Impression:** six continuous scores derived from illustrative text cues, not a sentiment model or universally correct colors. Weak evidence or ties leave the previous color untouched.
  - **Similarity:** fixed character n-gram projection; similar text forms tend toward similar colors, without translation or semantic understanding.
  - **Random per note:** a stable color derived from the vault-relative note path, independent of its text. Renaming can change the color.
- Automatic changes write the same value to `color` and `phoenix-auto-color` in frontmatter. Choosing a color manually removes the marker and protects the color. Clearing the color suppresses the clear's own write notification; the next actual edit enables automatic coloring again.
- All strategies run locally and offline, use existing theme-backed colors, and send no note text to a service. No new model, dependency installation, telemetry, or vault-wide recalculation is involved. Third-party theme contrast and semantic accuracy are not guaranteed.

- To recolor existing notes, in Automatic mode click **Color existing notes too** on the strategy row. The confirmation lists the strategy, registered save locations, and note count. It includes direct Markdown files in every registered save location, not just the currently selected one; if Vault root is registered, its direct Markdown files are included. Files in nested folders are excluded unless that folder itself is registered. Manual colors are overwritten and become automatic colors. Cancel or Escape writes nothing. Indeterminate colors are unchanged, and unsaved drafts or conflicting changes are skipped. Invalid YAML and failed writes are counted separately. Note bodies and other frontmatter values are preserved, but Obsidian may reformat the settings block at the top of a note (between --- lines). Quotes, whitespace or ordering may change, and comments such as "# For the meeting" may disappear. Text in the note body, including # headings, is not changed. This also applies to regular automatic coloring, changing colors manually, and clearing a color. Phoenix does not provide a bulk undo.
## Settings

- **Phoenix:** enable Phoenix Mode, set the shortest and longest return delay in one row and see an example of the delay, show a closing message, and choose the return effect.
- **Windows and startup:** choose whether to open the sidebar or a separate window on startup, then select always-on-top behavior, the initial list size, individual-window size, theme behavior, and preview line counts.
- **Folders and naming:** add, remove, and search candidate save locations, then use the list dropdown to select one. `{prefix}` and `{date}` in the template are replaced. Before Obsidian 1.16, an empty template starts with `Untitled` (Japanese: `無題のファイル`) and numbers collisions. From 1.16 onward, it uses Obsidian's standard new-note name. The settings page displays the actual initial-name behavior.
- **Editing:** configure the auto-save delay and number of body lines in the editor.
- **Draft recovery:** review drafts whose original note cannot be located. Phoenix settings, commands, and startup notices expose this view.

When Phoenix Mode is off, its return-dependent controls are hidden and disabled in the settings UI and retain their values for the next time it is enabled.

## Draft storage, privacy, and limits

The card and the recovery dialog write text to the clipboard only when you choose **Copy text**. Phoenix does not read your clipboard.

Unsaved draft data is stored in the Obsidian profile's `localStorage` on the current device. It is **plain text, not encrypted**, and on desktop is separated by the vault's absolute base path; mobile uses the host's documented vault-scoped local API when available on Obsidian 1.8.7 or later. The key starts with `phoenix-sticky-notes:drafts:`. Stored data can include the relative note path, draft body, comparison body, and backup timestamp; unmatched drafts are retained separately. Unreadable entries may be kept under the corresponding `:invalid` key.

This is a convenience recovery mechanism, not secure storage:

- Anyone with access to the same desktop account, Obsidian profile, localStorage, or copied profile data may be able to read it.
- Draft recovery is local to the same device and Obsidian profile. It does not synchronize through the vault or another device.
- Storage may fail because of quota, profile restrictions, or profile cleanup. Copy important unsaved text elsewhere if a backup warning appears.
- Moving the vault, deleting or resetting the Obsidian profile, changing profiles, or moving the vault to another device can prevent recovery.
- Recovery never automatically recreates a deleted or moved note or overwrites another file. It requires an explicit user action.
- Restoring an unmatched draft as a new note saves its body only; YAML frontmatter is not backed up.
- Mobile versions before 1.8.7 or without both documented vault-scoped APIs cannot initialize Phoenix. It leaves notes, settings and draft backups untouched and asks you to update. On supported versions, backup read/write failures do not replace unreadable data.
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

`npm run test:all` runs type checking, the official `eslint-plugin-obsidianmd` recommended rules, a production build, unit tests with V8 coverage, and desktop end-to-end tests in this order. `npm run dev` watches the TypeScript source. `npm run test:coverage`, `npm run test:failure`, `npm run obsidian:open`, and `npm run clean` provide coverage, an intentional failure check, manual inspection, and generated-file cleanup.

Test output is generated under `artifacts/` and is not part of the source release. Never run the suite against a real vault; the WebdriverIO configuration uses `tests/fixtures/vault` copied into a temporary test environment.

## Feedback and support

Report bugs or suggest features through [GitHub Issues](https://github.com/kairototypes/phoenix-sticky-notes/issues). Do not post personal information or private Vault contents.

## AI use

AI assistance was used for implementation, review, automated test development, and documentation. The maintainer confirmed rights and disclosures and approved release with the stated testing limitations. An independent human review of every code change has not been verified.

## License

MIT License. Copyright (c) 2026 kairototypes.
