# Void Wallet website

The one-page site for Void Wallet: a Vite + React project. It opens on a giant black hole; scrolling flies you into it
while the features come at you one by one, and past the event horizon the download, install steps and safety notes follow.

- `src/App.jsx`: the page: text, links, styles and the scroll choreography (`Warp`).
- `src/blackhole.js`: the black hole, ray-traced on the GPU with WebGL2. It's the wallet's own renderer (`src/blackhole.js`
  in the wallet) made full-screen, with zoom, tilt and spin driven by the scroll. It lowers its resolution on slow machines.
  Without WebGL2 a CSS hole stands in, and with the system's reduce-motion setting on, the hole stays still and the
  features are listed down the page instead of flying past.
- `src/assets/`: the logo and a screenshot of the wallet's demo mode (test coins), from `node preview/build.mjs`.

## Run it
```bash
npm install
npm run dev      # local preview at http://localhost:5173
npm run build    # static site in dist/, ready for any host
```

## Put it on Base44
Base44 imports a project from a GitHub repository. Give the site its own repository: copy everything in this `website/`
folder (except `node_modules/` and `dist/`) to the root of a new repo. Then in Base44, choose to import from GitHub
and either pick that repo from your connected GitHub account or paste its URL. Base44 builds it, shows a preview, and
publishes it on a Base44 address; a custom domain can be connected there too.

If you'd rather start inside Base44 instead: create a page, paste `src/App.jsx` into its code, and `src/blackhole.js` as a second file,
upload the three files from `src/assets/`, and fix the three `import … from './assets/…'` lines at the top to point at the uploaded files.

## Before you share it
- The **Download** buttons link to `github.com/ninetwoofives/void-wallet/releases/latest`. There's no release yet, so
  publish one with `void-wallet.zip` attached (`npm run zip` in the wallet's folder makes it), or change `DOWNLOAD` at the
  top of `src/App.jsx`.
- Bump `VERSION` in `src/App.jsx` when the wallet's version changes.
