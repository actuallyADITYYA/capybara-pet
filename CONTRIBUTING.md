# Contributing

Bug reports, fixes and ideas are welcome.

1. `npm install`, then `npm start`. A second, separate capybara: `CAPY_USER_DATA=/some/folder npm start`.
2. `npm test` runs everything (about ten minutes; the friends tests need `npm ci --prefix relay`). One test alone: `npx electron test/card.js`.
3. Friends without the real server: `cd relay && npx wrangler dev --port 8787`, then start the app with `CAPY_RELAY=http://127.0.0.1:8787`. `node tools/dev-friend.js` is a friend who answers.

A few things he cares about: the island never scrolls, there are no emojis, nothing you type is ever read (only that a key was pressed), and Allow is never one stray click away.

Found a security problem? Please report it privately under this repository's Security tab rather than in an issue.
