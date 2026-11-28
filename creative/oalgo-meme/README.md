# OALGO meme GIF

OALGO angrily points at the camera while caption text slams in chunk by chunk.

    python3 make_gif.py        # writes oalgo-meme.gif

Edit the settings block at the top of `make_gif.py`. `TEXT` sets the caption.
`WORDS_PER_FLASH` sets how many words appear per hit. The block also sets timing,
colours, position, shake, size and FPS. The script needs Pillow and uses
ffmpeg for the GIF palette when ffmpeg is available.

`src/point.png` was drawn from `images/oalgo.png` with a gpt-image edit:

    node gen.mjs ../../images/oalgo.png src/point.png "<prompt>"
