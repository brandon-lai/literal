# literal

Three short text-art demos made for screen-recorded Instagram Reels. In each one every character is literal: it is the thing it draws, or it names what it depicts. None of them is an image-to-ASCII filter.

| Demo | What it is | Status |
| --- | --- | --- |
| [The Code Is the Tree](code-is-the-tree/) | A Python file shaped like a Christmas tree. Run it and it draws its own source as a lit, twinkling tree in falling snow. `python3 code-is-the-tree/tree.py` | Done |
| [Ink and Characters](ink-and-characters/) | A shan shui ink landscape painted in Chinese characters that name what they show: mountains of 山, water of 水, pines of 松, mist of 霧. Zoom in to read every mark, and hover or tap one for its meaning. [literalart.vercel.app/ink](https://literalart.vercel.app/ink/) | Done |
| [ASCII Abyss](ascii-abyss/) | A black void where fifty thousand letters drift in 3D and line up into a picture from one exact viewpoint: an original watch dial, a Christmas tree, or any image you drop on the page. Step a few degrees aside and it shears into streaks. [literalart.vercel.app/abyss](https://literalart.vercel.app/abyss/) | Done |

Every demo has a record mode (`--record` for Python, `?record=1` for the web demos) with a fixed random seed, so each take of a Reel is the same.

The web demos share one site, [literalart.vercel.app](https://literalart.vercel.app/), and each stays its own Vite app (`npm run dev` in its folder). `npm run build` in the repo root builds each one and assembles them, with the index page and the 404 from `site/`, into `dist/`. Vercel deploys it from `main`.
