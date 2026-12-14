# Mise

Your kitchen, in order. Mise is a phone web app you install from the browser:

- Scan groceries in with your phone's camera. The barcode is read on the phone, and the product is looked up in [Open Food Facts](https://world.openfoodfacts.org).
- See what to use soon, by fridge, freezer and pantry.
- Get recipe ideas from what you have, and a grocery list for what's missing.

Your kitchen is saved on your own phone. Nothing is sent anywhere except barcode lookups.

## Install it

Open the site on your phone, then:

- **iPhone (Safari):** tap Share, then **Add to Home Screen**.
- **Android (Chrome):** tap the menu, then **Install app** or **Add to Home screen**.

## How it's built

A static site: `index.html` holds the whole app, run by `support.js` with React. Barcode reading uses the browser's built-in detector where there is one, and the bundled [ZXing](https://github.com/zxing-js/library) library otherwise. `sw.js` keeps it working offline. GitHub Pages serves it as is: there is no build step.
