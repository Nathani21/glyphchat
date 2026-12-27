<img src="public/logo.svg" alt="" width="72" />

# glyphchat

[![Tests](https://github.com/Nathani21/glyphchat/actions/workflows/tests.yml/badge.svg)](https://github.com/Nathani21/glyphchat/actions/workflows/tests.yml)

An end-to-end encrypted messenger where you can only send emoji.

**Live: [glyphchat-nathani.vercel.app](https://glyphchat-nathani.vercel.app)**

To try it on your own: open the link, click **New invite**, and open the invite in a private window. Then send emoji both ways.

> The relay runs on free hosting and sleeps when nobody is using it. The first connection can take about a minute.

![A glyphchat conversation on a green pager-style screen](docs/screenshot.png)

## Features

- **Emoji only:** up to 30 per message, with a built-in picker. Letters, numbers and punctuation are refused.
- **Encrypted in the browser:** the server that passes messages along can't read them.
- **One-person invites:** each invite link works once. Up to 10 connections per chat.
- **History:** the last 100 saved messages are kept, encrypted, so you can normally close the tab and find them again.
- **Endings:** anyone in a chat can end it for everyone, which deletes its messages. A chat also ends after 7 days without messages.
- **Unread count and desktop alerts** while the page is open. Alerts never show the message.

## Privacy

What the relay **can't** see: your messages, or the key that unlocks them. The key is in the part of the link after `#`, which browsers don't send to servers.

What it **can** see: a hashed chat id, how many people are connected, when messages are sent and roughly how long they are, and which messages came from the same browser. Like any website, the hosting providers also see IP addresses.

Good to know:

- **Your chat's link contains its key.** Treat it like a password, and use **New invite** to bring people in.
- **People invited later can read the saved messages.**
- Each chat uses one key from start to finish, so there is no [forward secrecy](https://en.wikipedia.org/wiki/Forward_secrecy): someone who gets the key can read any of that chat's encrypted messages they get hold of.
- This is a personal project and hasn't had a professional security audit. Don't rely on it where being wrong is dangerous.

## How it works

```mermaid
flowchart LR
  A[Your browser<br/>has the key] <-->|encrypted messages| R[Relay<br/>no key]
  R <-->|encrypted messages| B[Their browser<br/>has the key]
  R <-->|encrypted history,<br/>hashed tokens| S[(Redis)]
```

- **Encryption:** AES-256-GCM through the browser's own Web Crypto, with a fresh random IV for every message. The chat id is a hash of the key, so the relay can route messages without knowing it.
- **Invites and seats:** an invite is a one-time token. Using it swaps it for a "seat" saved in that browser, in one atomic Redis step, so two people can't share an invite and a dropped connection doesn't waste one. Only hashes of tokens are stored.
- **History:** each message is saved in the same step that checks the chat is still open, then relayed. If storage doesn't answer, the message is still delivered to everyone connected, but it may be missing from the history.
- **Untrusted input:** both sides check everything they receive. Decrypted messages must pass the same emoji rules as ones you type.
- **Security headers:** a strict Content-Security-Policy lets the page run only its own scripts and connect only to the relay.

| Part | Built with | Hosted on |
|---|---|---|
| App (`src/`) | TypeScript, Vite | Vercel |
| Relay (`server/`) | Node.js, `ws` | Render |
| Storage | Redis | Upstash |

## Run it locally

You need [Node.js 26](https://nodejs.org).

Start the relay:

```sh
cd server
npm ci
npm start
```

In a second terminal, from the project's root, start the app:

```sh
npm ci
npm run dev
```

Open http://localhost:5173. Without Redis settings the relay keeps everything in memory, so chats are lost when it restarts.

### Settings

None are needed locally.

| Where | Variable | Purpose |
|---|---|---|
| App | `VITE_RELAY_URL` | The relay's `wss://` address. Update `connect-src` in `vercel.json` to match |
| Relay | `ALLOWED_ORIGINS` | Sites allowed to connect, separated by commas |
| Relay | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Redis storage. The token is a secret |

## Tests

286 tests: 180 for the app and 106 for the relay.

```sh
npm test
cd server
npm test
```

GitHub Actions runs them, with type checks and a build, on every pull request.

## Roadmap

- Alerts on phones when the site is closed (web push)
- Forward secrecy

## Credits

- Inspired by *Pantheon* (AMC, 2022), the animated series in which Maddie receives messages made only of emoji, and by [Signal](https://signal.org)'s approach to privacy. glyphchat doesn't use Signal's code or protocol, and isn't affiliated with Signal or AMC.
- Font: [VT323](https://fonts.google.com/specimen/VT323) by Peter Hull, under the SIL Open Font License.

## License

[MIT](LICENSE)
