# Void Wallet website

The one-page site for Void Wallet: a Vite + React project. All of the page lives in `src/App.jsx`: text, links and styles.
The pictures are in `src/assets/`. The two screenshots come from the wallet's own preview build (`node preview/build.mjs`), using its demo wallet with test coins.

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

If you'd rather start inside Base44 instead: create a page, paste `src/App.jsx` into its code, and upload the four
files from `src/assets/`, fixing the four `import … from './assets/…'` lines at the top to point at the uploaded files.

## Before you share it
- The **Download** buttons link to `github.com/ninetwoofives/void-wallet/releases/latest`. There's no release yet, so
  publish one with `void-wallet.zip` attached (`npm run zip` in the wallet's folder makes it), or change `DOWNLOAD` at the
  top of `src/App.jsx`.
- Bump `VERSION` in `src/App.jsx` when the wallet's version changes.
