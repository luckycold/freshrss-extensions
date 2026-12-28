# Compact Media Cards

Image-first FreshRSS cards with compact metadata overlays and FeedMe-style swipe actions.

## Features

- Natural, uncropped media that keeps the source aspect ratio
- Masonry packing that preserves source order
- Switchable Grid/List toolbar control with a persistent single-column linear view
- Title, favorite, feed, and date layered over a bottom gradient
- Mobile swipe actions for read, favorite, and Karakeep
- Swipe indicators stay horizontally fixed and only fade upward into place
- Desktop fine-pointer controls: a persistent bottom-left favorite button, plus hover-only top-right Mark as read, reader, and Karakeep buttons
- Input-mode detection via `(any-hover: hover) and (any-pointer: fine)` rather than viewport width

## Requirements

FreshRSS 1.29+ with Youlag. Designed to sit under the OLED Black Overlay extension.

## Tests

From the repository root, after `npm ci --ignore-scripts`:

```sh
node --test xExtension-CompactMediaCards/tests/swipe-return.test.js
```

`tests/banner-layout.cjs` checks the same banner against a live reader. Point `FRESHRSS_URL` at an already authorized reader and run it with Playwright's `chromium` on `NODE_PATH`. It changes layout through the page context instead of clicking the toolbar, so it does not persist that preference.
