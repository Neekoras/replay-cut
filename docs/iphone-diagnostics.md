# Replay Cut: diagnose a rejected clip locally

Keep the working Safari tab open. If an edit or its history could not save, don't reload or clear site data. Save any available MP4 in Files first. A saved edit remembers the originals, not the recordings. A converted or renamed copy may start a different project. Cancel any prompt to discard a working edit.

Read the bracketed code beside the affected angle. It identifies where preparation stopped, not a diagnosis of the phone or codec. No report is uploaded. If two codes appear, note which one appeared first and which followed a retry.

| Code | What happened | Next local check |
| --- | --- | --- |
| `INSPECT` | The file inspection or load setup failed. | Confirm the entire original is available offline in Files. |
| `TRACK-GAP` | The start of a track exceeded the safe preview limit. | For a **new** project, use a separate H.264 MP4 with sound and video starting at zero. Keep the original for its existing edit. |
| `METADATA` | No usable duration or picture dimensions. | Check whether Files plays the clip all the way to the end. |
| `DECODE` | The browser reported a media error while opening or seeking. | Check local playback and whether the file was still downloading. This does not prove an unsupported codec. |
| `TIMEOUT` | The clip did not finish checking in 20 seconds. | Keep Safari in the foreground and confirm the original is fully local. |
| `SEEK` | A seek settled at a different time than requested. | Try the unchanged local original once with Safari in the foreground. Don't overwrite it. |
| `PLAYBACK` | A previously opened angle stopped decoding. | For a local pair, choose that angle's same original. Verify the picture, offset, trim and Undo before proceeding. |

For a transient failure, make at most one controlled retry. If it fails again, stop and preserve the tab. A successful retry does not explain the original failure. For a repeatable synthetic check, follow the [physical Safari procedure](iphone-soccer-check.md). Linux WebKit emulation cannot establish iPhone picker, lock or hardware-decoder behavior.

## Optional offline note

Copy only the fields below into a local note. Leave unknowns blank. No need to copy the page, browser logs, file details, save data, screenshots, URLs or recordings.

```text
iOS major version / Safari or emulation:
Action: first load / replace / resume / reconnect / playback
Angle: 1 / 2       Code(s):
Picker: Files / Photos       Fully local: yes / no / unknown
Orientation: landscape / portrait    Sound: present / absent / unknown
Before failure: foreground / app switch / lock
One unchanged retry: passed / failed / not tried
Earlier edit, alignment and Undo preserved: yes / no / unknown
```
