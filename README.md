# ✏️ Line Out

**One-line drawing puzzler — cover every square without lifting your finger.**

**▶️ [Play it live in your browser](https://zfryrgnci.github.io/-Line-Out/)** — a fully playable one-line drawing puzzler built with pure HTML5 Canvas. Works on desktop and mobile.

---

## About

The input problem specific to this game: a finger moving quickly skips squares, and the engine only accepts single steps between neighbours.

So rather than snapping the line to wherever the finger landed — which would let a fast swipe teleport across the board and break the whole rule — the renderer walks the line towards the finger **one legal square at a time** and stops the moment it cannot go further. Fast drawing works, cheating does not.

---

## Tech

| | |
|---|---|
| Language | `Kotlin` |
| Rendering | `HTML5 Canvas` — one canvas, nothing layered over it |
| Shell | Native Android `WebView` |
| Ads | Google Mobile Ads SDK (interstitial + rewarded) |
| Package | `com.refaz.lineout` |
| Min / Target SDK | 24 / 36 |

**One canvas, nothing on top of it** — that is deliberate across this whole
portfolio. A sibling game once shipped completely unplayable because an invisible
positioned element sat over the canvas and swallowed every tap, while its entire
test suite passed. If the only thing the player can touch is the canvas, that
failure cannot happen.
