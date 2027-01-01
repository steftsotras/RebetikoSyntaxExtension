# RebetikoSyntaxExtension
![A 1940 recording on YouTube, with the extension beside it: the lyrics, and buttons for key, speed and tuning](docs/panel.jpg)

The free Chrome extension of [RebetikoSyntax](https://www.rebetikosyntax.com).

- **On RebetikoSyntax**, you need it to change the **key**, **tuning** and **EQ**
  of the songs that play from YouTube. Without it, the key changes only the chords.
- **On YouTube**, it gives you the same tools on any video. You can also loop a
  part and find the lyrics.

## Download and install

You need a computer with **Google Chrome**. It takes about two minutes, and you
only do it once.

### 1. Download it

**[⬇ Download the extension (zip)](https://github.com/steftsotras/RebetikoSyntaxExtension/releases/latest/download/RebetikoSyntaxExtension.zip)**

### 2. Unzip it

You get a normal folder. Move it somewhere you will keep it, like **Documents**:
if you delete it, the extension stops working.

### 3. Add it to Chrome

1. In Chrome, click the address bar at the top, type `chrome://extensions` and
   press **Enter**.
2. Turn on **Developer mode**, the switch at the top right. Three buttons appear
   at the top left.
3. Click **Load unpacked**.
4. Open the folder you unzipped, click once on the folder inside it named
   **extension**, and press **Select Folder**.

You should now see **RebetikoSyntaxExtension** in the list.

### 4. Try it

**On RebetikoSyntax:** open [the site](https://www.rebetikosyntax.com), or reload
it, and play a song. Key and tuning are in the player, under **Practice**, and EQ
under **Sound**.

**On YouTube:**

1. Open [YouTube](https://www.youtube.com). If it was already open, reload the
   page.
2. Play a song.
3. Press **Alt+S** (on a Mac, **Option+S**). The tools open beside the video.
4. Press **Start**. You only do this the first time.

To have its button always at hand, click the puzzle piece at the top right of
Chrome, then the pin next to **RebetikoSyntaxExtension**.

### If something goes wrong

| | |
| --- | --- |
| “Manifest file is missing” | You chose the outer folder. Choose the one inside it named `extension`. |
| Only the zip shows, no folder | It isn't unzipped yet: do step 2 first. |
| Nothing happens on RebetikoSyntax or YouTube | Reload the page. |
| It stopped working one day | The folder was moved or deleted. Do step 3 again. |
| Chrome asks about developer mode extensions | That is normal for an extension from outside the Chrome Web Store. Keep it on. |

### Update to a new version

Download and unzip it again, and put the new `extension` folder in place of the
old one. Then open `chrome://extensions`, press the round arrow on
**RebetikoSyntaxExtension**, and reload RebetikoSyntax and YouTube.

## Compact Mode

On YouTube it opens beside the video, or as a small window from the toolbar:

<img src="docs/popup.png" width="380" alt="The small window: key, speed, tuning, and the lyrics under them">

**Add to RebetikoSyntax**, in the extension's menu, saves the video you are on
as a recording of a song.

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
