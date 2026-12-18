# Mise

Your kitchen, in order. Mise is a phone web app you install from the browser:

- Scan groceries in with your phone's camera. The barcode is read on the phone, and the product is looked up for free in [Open Food Facts](https://world.openfoodfacts.org) and its sister lists for household, beauty and pet products. Anything not listed is named once and remembered.
- See what to use soon, by fridge, freezer and pantry.
- Snap a receipt to put a whole shop away at once. It's read on the phone.
- Add things with no barcode by hand, and set exact best-before dates.
- Get recipe ideas from what you have, and a grocery list for what's missing. The Curator learns what you buy regularly.

Your kitchen is saved on your own phone. Nothing is sent anywhere except barcode lookups. Use **Settings → Save a backup** now and then to keep a copy, and **Restore** to bring it back on another phone.

## Install it

Open the site on your phone, then:

- **iPhone (Safari):** tap Share, then **Add to Home Screen**.
- **Android (Chrome):** tap the menu, then **Install app** or **Add to Home screen**.

## How it's built

A static site: `index.html` holds the whole app, run by `support.js` with React. Barcode reading uses the browser's built-in detector where there is one, and the bundled [ZXing](https://github.com/zxing-js/library) library otherwise. `sw.js` keeps it working offline. GitHub Pages serves it as is: there is no build step.
