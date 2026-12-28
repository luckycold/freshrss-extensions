# Feeds Before Back

On phones, the first back gesture opens the left feed list before leaving the page.

An installed PWA cannot cancel Android or Chrome's system back gesture, and it cannot turn that gesture into a drag of the feed list. The extension inserts a same-document history entry instead: the first back stays on this page and opens the feeds, and the next back is the real previous page. A same-page hash change, such as the settings dropdown, is not that gesture.

## Tests

`tests/feeds-before-back.test.cjs` covers the history trap, including that a settings hash is left alone.
