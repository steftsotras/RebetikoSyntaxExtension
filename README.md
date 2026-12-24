# RebetikoSyntax for YouTube

A Chrome extension for musicians who learn from YouTube. On any video: change
key, tuning and speed, loop a part, and follow the lyrics when the song is one
[RebetikoSyntax](https://rempetiko-syntax.vercel.app) knows.

On RebetikoSyntax itself, the same tools work on the videos that play there.
**Add to RebetikoSyntax**, in the extension's menu, saves the video you are on
as a recording of a song.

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
