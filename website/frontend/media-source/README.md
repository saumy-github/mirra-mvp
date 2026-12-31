# Landing page media

`photos/` holds the source images (generated with Canva and Figma image tools, December 2026). People, garments and places in them are fictional.

- `render_photos.py`: photo loops and posters. Needs the repo `.venv` and ffmpeg.
- `render_ui.mjs` + `ui.html`: product UI loops. Needs `playwright-core`, Chrome and ffmpeg.
- `drape/`: the T-shirt pattern (`panels.json`) and the cloth simulation that sews and drapes it. `node media-source/drape/bake.mjs` writes the data in `public/mirra/drape/`. The `.webp` stills there are renders of the same scene (`drape-scene.ts`, 96 by 112 cm crop): `tee-cobalt` is the loading picture (`tee-orange` and `tee-blue` are earlier versions), `size-s/m/l` the size comparison.
- Check the result with `python scripts/validate_mirra_videos.py`.

These replace `scripts/generate_mirra_videos.py`; running that script overwrites the current videos.
The stills are composites that illustrate the product, not output from the Mirra pipeline.

## read/

AI-generated photographs behind the homepage (street, bodies, jacket, blur), as delivered.
The pictures in `public/mirra/read/` are enlarged copies of these. Each `*-xray.webp` is made
from the pixels of its photo (person cut out, tones inverted, seams sharpened), so the two
always line up. If a photo changes, its X-ray must be made again.

### read/blue/

The pictures now on the site. `jacket`, `two`, `fold` and `shelf` are AI-generated photographs.
`bodies-day` is `read/bodies.jpg` with the jackets recoloured blue and the wall made pale.
The site uses `bodies-blue`, `jacket-blue` and, in `public/mirra/photos/`, `two-sizes`, `one-parcel`
and `returns`. Each `*-read.webp` draws its photo as white points on the blue of the site
(`#1a5fe0`), pixel for pixel in the same place. The older `*-xray`, `street` and `walk` pictures
are no longer used.

## Studio and dashboard pictures

- `public/mirra/avatar/` is cut from Mirra's own CLO recording (`Mirra-video.mp4`). `turn-*` and `shot` are
  untouched views of the dressed avatar from the front round to the back. The garment thumbnails,
  and `look-*` are stills from the same recording with the colour, stripes or print
  changed; those colours were not simulated separately.
- `public/mirra/screens/studio-phone.webp` is a capture of the homepage studio at phone width.
