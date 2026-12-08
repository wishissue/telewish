<p align="center">
  <img src="telewish.svg" alt="Telewish logo" width="120">
</p>

# Telewish

A private, serverless chat that runs in your browser. Pair two phones with a QR code and talk directly, device to device. No accounts, no chat server, no message history on anyone's cloud.

![Platform](https://img.shields.io/badge/platform-any%20modern%20browser-3b6cf6)
![Transport](https://img.shields.io/badge/transport-WebRTC-f0567f)
![Build](https://img.shields.io/badge/build-none%20(HTML%20%2B%20CSS%20%2B%20JS)-2ec4b6)
![License](https://img.shields.io/badge/license-GPLv3-orange)
![Encryption](https://img.shields.io/badge/passphrase-AES--GCM-7c5cfc)

## Screenshots

### Home and chats
<p align="center">
  <img src="main.png" alt="Telewish home screen" width="260">
  <img src="chats.png" alt="A conversation" width="260">
</p>

### Pair with a QR
<p align="center">
  <img src="qr.png" alt="QR pairing" width="260">
</p>

### Nearby
<p align="center">
  <img src="detecting.png" alt="Detecting nearby devices" width="260">
</p>

### Listen together
<p align="center">
  <img src="music.png" alt="Listen together with lyrics" width="260">
</p>

## Why Telewish?

- **Direct by default.** Messages, files and calls travel peer to peer over a WebRTC data channel. There is no server in the middle that stores or reads them.
- **Pairing is a QR code.** Show yours, scan theirs. No sign-up, no phone number, no email.
- **Zero build.** Plain HTML, CSS and JS. Serve the folder and it works.
- **Installs like an app.** A web manifest and service worker let you add it to your home screen and use it offline.

## Features

### Privacy and security

| Feature | Details |
|---|---|
| Direct connection | WebRTC data channel between the two devices |
| Optional passphrase | AES-GCM with a PBKDF2-derived key (100,000 iterations). Both sides must enter the same one |
| One-time codes | Pairing codes and the passphrase field are wiped once connected |
| Strict receive path | Every incoming packet is schema-checked, size-limited and rate-limited. A peer that floods you is disconnected |
| File consent | The other person must accept a file before any data is sent. Per-friend "Always accept" is available |
| Local storage only | Chats and settings live in your browser. Nothing is uploaded to an account |

### Chatting

- Text with replies, edits and deletes
- Swipe a bubble right to reply
- Reactions, including custom emoji
- Polls (single or multiple choice, close when done)
- Voice notes with a real waveform and 1x / 1.5x / 2x speed
- Voice calls over the same link
- Files of any size or type, with a progress ring
- Shared whiteboard with live cursors, undo, paper styles and image annotation
- Search inside a chat

### Pairing options

- **QR code**: Start, Join, scan back. Camera scanning with flash and camera flip, or scan from a photo
- **Nearby**: finds friends on the same Wi-Fi and asks both sides to accept

### Together

- **Listen together**: pick a song and play it in sync with everyone connected, with a shared queue
- Cover art and lyrics are read from the song file's own tags (no internet lookups); sing-along mode when lyrics are embedded
- Song cards in chat with their own player

### Make it yours

- One clean design (Dinoy) in light or dark, following your system or your choice
- Six accent colours: blue, sky, teal, purple, orange and terracotta
- Emoji and sticker packs
- Optional haptics and a soft CC0 sound set
- Profile name and photo, edited from a small blurred sheet in Settings

## Getting started

No build step and no dependencies to install.

1. Keep the files together in one folder:

   ```
   index.html  style.css  main.js
   manifest.webmanifest  sw.js  telewish.svg
   fonts/  icons/  sounds/
   ```

2. Serve the folder over HTTPS or localhost. The camera, microphone and clipboard need a secure page:

   ```bash
   python3 -m http.server 8000
   # then open http://localhost:8000
   ```

3. Open it on two devices and tap **Connect** or **Nearby**.

> Opening `index.html` straight from disk works for most things, but camera scanning needs a secure page.

### Pairing in 30 seconds

1. On phone A: **Connect → Start → Create QR code**.
2. On phone B: **Connect → Join → Scan their QR**. A reply code appears.
3. On phone A: **Scan their reply**. You are connected.

Add the same passphrase on both phones first if you want encrypted messages.

## Project layout

| File | What it does |
|---|---|
| `index.html` | Page markup, PWA tags and CDN script tags |
| `style.css` | All styling: Dinoy design, light and dark, accent colours |
| `main.js` | App logic: pairing, chat, calls, whiteboard, music, sound |
| `manifest.webmanifest`, `sw.js` | Install as an app and work offline |
| `fonts/`, `icons/`, `sounds/` | Bundled fonts, app icons and the sound set |
| `telewish.svg`, `main.png`, `chats.png`, `qr.png`, `detecting.png`, `music.png` | Logo and screenshots used by this README |
| `LICENSE` | GPL-3.0 |

## Under the hood

| Part | How it works |
|---|---|
| Transport | `RTCPeerConnection` and a `RTCDataChannel`. Calls add an audio track |
| Pairing | Offer and answer are compacted into a short code and shown as a QR |
| Encryption | Web Crypto AES-GCM, key from your passphrase |
| Storage | `localStorage` for chats and settings |
| Nearby discovery | Public WebTorrent trackers are used only to meet devices on the same network, then a direct link takes over |

### What leaves your device

Chats stay between you and your friend, but some features call outside services:

- **STUN** (`stun.l.google.com`) to work out how to reach you
- **Nearby** uses public tracker servers for discovery

## Credits and licenses

App by [@wishismachine](https://github.com/wishissue).

- [Material Symbols Rounded](https://fonts.google.com/icons) (Apache 2.0)
- [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) and [Bagel Fat One](https://fonts.google.com/specimen/Bagel+Fat+One) (SIL OFL)
- [UI SFX](https://github.com/romainsimon/uisfx) by Romain Simon, the "soft" sound set (CC0)
- [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) and [jsQR](https://github.com/cozmo/jsQR)

Telewish is licensed under the GNU GPL v3. See [LICENSE](LICENSE) for the full text.

Made for good conversations.

## v20 notes

- **File transfer** (`transfer.js`): binary frames over the data channel, event-driven backpressure, cancel from both ends, deleting a message stops its transfer. Rules R1–R8 are listed at the top of the file.
- **Listen together** (`sync.js`): one shared, versioned play state plus a measured clock between devices; the button is drawn from that state, not from the audio element.
- **Material 3 Expressive** (`m3.js`, `m3.css`): shapes, morphing loader, wavy progress, blurred scrims, empty states, and the "squeeze" effect for a few special buttons. Shape and progress code is ported from [dinoy-raj/material-3-expressive-skill](https://github.com/dinoy-raj/material-3-expressive-skill) (MIT).

## v21

- Sync (`sync.js`): shared state with a clock offset and scheduled starts; the play button is icon-only and "ready" no longer waits for full buffering.
- Video calls (`video.js`): either person can ask to switch to video; cameras start only if both accept and both grant permission.
- Whiteboard (`board.js`): frame-synced drawing, cached layer, smoothly played-out remote strokes, rainbow and glow pens.
- One top transfer pill (only when the transfer isn't visible in the open chat); ghost "Friend 0" chats are no longer created.


## Privacy and safety (v22)

- **First-run agreement**: a short pop-up explains that you connect directly, should trust who you connect to, that nobody moderates or hears the chat, and that your IP address is exposed. It is shown until you accept, then never again. You can reopen it in Settings, Privacy notice.
- **Saved chats are optional and off by default.** Choose before you start (agreement, Connect and Nearby screens, Settings), or per chat from its menu. Files are never stored, only their names. Settings, Delete saved chats wipes everything.
- **No third-party lookups.** YouTube, link previews, lyric and cover lookups, URL imports, the confetti and JSZip CDN scripts and the Relay mode were removed. A Content-Security-Policy limits the page to itself and the three Nearby tracker servers.
- **What the network sees:** the person you connect to sees your IP. Google's STUN server sees it while a link is set up. Nearby also sends WebRTC offers (which contain your addresses) to public WebTorrent trackers, under a room name that is a hash of your public IP.
- Nearby connects only after the other device accepts; the chat then opens on both devices.