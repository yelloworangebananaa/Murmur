# Overprint launch film: source

49 seconds, 1920x1080, 60 fps, 120 BPM (one beat is exactly 30 frames).

| File | What it is |
|---|---|
| `film.js` | The scenes and the cut list (`CUTS`, in beats) |
| `press.js` | The renderer: one plate per ink, real multiply, halftone, paper texture, motion blur |
| `render.mjs` | Drives headless Chrome, pipes frames to ffmpeg |
| `score.py` | The soundtrack and sound design, synthesized in numpy. No samples |

Every frame is a pure function of its frame number, so a re-render gives the same film.

## Re-render

You need Node 20.11 or later, Google Chrome (set `CHROME` if it is not in the usual place), ffmpeg, and Python with `numpy` and `scipy`.

```sh
cd media/source
python score.py /tmp/score.wav
node render.mjs film --out /tmp/film.mkv --samples 16 --workers 3   # about 3 to 5 minutes on an M5 Pro

# Two passes, to stay under 25 MB
V="-c:v libx264 -preset slower -b:v 3700k -maxrate 12M -bufsize 16M -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv"
ffmpeg -y -i /tmp/film.mkv $V -pass 1 -passlogfile /tmp/film -an -f null /dev/null
ffmpeg -y -i /tmp/film.mkv -i /tmp/score.wav $V -pass 2 -passlogfile /tmp/film -c:a aac -b:a 192k -movflags +faststart ../overprint-launch.mp4
```

(In zsh, write `${=V}` instead of `$V`.)

Poster:

```sh
node render.mjs still --from 2664 --samples 32 --out /tmp/poster.png
ffmpeg -y -i /tmp/poster.png -vf palettegen=max_colors=256 /tmp/pal.png
ffmpeg -y -i /tmp/poster.png -i /tmp/pal.png -lavfi paletteuse=dither=none /tmp/launch-poster.png
```

README preview, three shots cut together (needs `img2webp` from the `webp` package):

```sh
mkdir /tmp/preview
ffmpeg -i /tmp/film.mkv -vf "select='(between(n,1320,1439)+between(n,1560,1649)+between(n,2520,2673))*not(mod(n,2))',scale=960:540:flags=lanczos" -fps_mode passthrough /tmp/preview/%03d.png
img2webp -loop 0 -lossy -q 62 -m 4 -d 33 /tmp/preview/*.png -o ../launch-preview.webp
```

## Change something

- Quick look at any part: `node render.mjs sheet --from 1200 --to 1440 --step 6 --out /tmp/sheet.png`
- If you move a cut in `film.js`, move the same beat in `score.py`.
- The fonts load from `../fonts` (Atkinson Hyperlegible Next, SIL Open Font License).
