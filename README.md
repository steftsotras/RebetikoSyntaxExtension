# RebetikoSyntax for YouTube

A Chrome extension for musicians who learn from YouTube. On any video: change
key, tuning and speed, loop a part, and follow the lyrics when the song is one
[RebetikoSyntax](https://rempetiko-syntax.vercel.app) knows.

On RebetikoSyntax itself, the same tools work on the videos that play there.
**Add to RebetikoSyntax**, in the extension's menu, saves the video you are on
as a recording of a song.

![A 1940 recording on YouTube, with the extension beside it: the lyrics, and buttons for key, speed and tuning](docs/panel.jpg)

It opens beside the video, or as a small window from the toolbar:

<img src="docs/popup.png" width="380" alt="The small window: key, speed, tuning, and the lyrics under them">

## Shortcuts

In the extension's window they work on their own. On the YouTube page, hold
**Alt**.

| | |
| --- | --- |
| `↑` `↓` | key, a semitone at a time |
| `-` `=` | slower, faster |
| `[` `]` | tuning |
| `A` | start a loop, then end it |
| `L` | loop on, off |
| `1` … `9` | loop a section |
| `M` | marker here |
| `R` | back to the start of the loop |
| `N` | next in the queue |
| `0` | everything as recorded |

Only in its window: `space` plays and pauses, `←` `→` move 5 seconds.

These are the ones it comes with. In the menu, under **Shortcuts**, press `+`
next to a command and then the key you want.

## Settings

In the menu, under **Settings**:

- **Remember changes**: per video, the same sound for all of them, or not at all.
- **Key up to ±36** semitones instead of ±11.
- **Low latency**: the sound about 20 ms closer to the picture.
- **Snap to the beat**: under Practise, tap **Tap** along with the music. Loop
  ends and new markers then land on the beat. Hold `Alt` to drag freely.
- **Forward and back step**, from 1 to 30 seconds.
- **Listen while dragging**: a paused song plays a little from where you stop.
- **Mouse wheel** over key, speed and tuning.
- **MIDI**: a pedal or keyboard for the same commands, while the side panel is
  open. Chrome asks for it once. Then press `+` in **Shortcuts** and something on
  the device.

## Install

Needs Chrome 116 or newer, on a computer.

1. Download the zip from
   [Releases](https://github.com/steftsotras/RebetikoSyntaxExtension/releases/latest)
   and extract it to a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**, top right.
3. Press **Load unpacked** and choose the folder named `extension`.
4. Reload YouTube, play a song, and press **Alt+S**.

To update, replace the `extension` folder with the new one in the same place,
press the round arrow on the extension in `chrome://extensions`, and reload
YouTube. [INSTALL.txt](INSTALL.txt) has the same steps for the zip.

## The code

Plain JavaScript, no build step: `extension/` is what Chrome loads.

| | |
| --- | --- |
| `page/` | inside YouTube, and inside the player on RebetikoSyntax (`embed.js`) |
| `ui/` | the popup and the side panel |
| `core/` | finding the song, its lyrics and its details |
| `vendor/` | the pitch shifter; see `LICENSES.txt` |

The key in `core/sources.js` is the publishable one: it can only read what the
website shows to everyone.
