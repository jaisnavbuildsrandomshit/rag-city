# RAG City — a 3D presentation about Retrieval-Augmented Generation

**A real-time 3D presentation that explains Retrieval-Augmented Generation (RAG) and agentic RAG by flying a camera through a little toy city.** The whole thing runs in the browser — no plugins, no video, just WebGL — and it is driven slide-by-slide like a deck.

### ▶️ Live: https://jaisnavbuildsrandomshit.github.io/rag-city/

![RAG City highlight reel](media/demo.gif)

---

## What it is

Most slide decks about RAG are bullet points. This one is a city. The camera glides over a hand-built miniature town — traffic moving on the streets, a tram on its track, a day-to-night cycle overhead — and at each stop a **frosted "liquid glass" panel** carries the slide text while a small 3D diagram beside it illustrates the idea.

It covers the full story in 30 slides:

1. **The Case** — what RAG is and why a frozen model needs outside evidence.
2. **The Archive → Search → File** — how knowledge is stored, embedded, searched, and folded into the prompt.
3. **Why it helps** — fresh information without retraining, and answers you can trace to a source.
4. **Agentic RAG** — how an *agent* decides what to retrieve instead of following a fixed script.
5. **A worked example in the city** — a little guide robot is asked for directions, answers from a city "guide" (RAG), then checks a route with a map tool before replying (agentic RAG).
6. **Sources** — every claim links back to the article it came from.

| Daytime slide | Night + pipeline | Agentic city example |
|---|---|---|
| ![](media/03-vector.jpg) | ![](media/04-night-pipeline.jpg) | ![](media/07-robot-parkside.jpg) |

## Highlights

- 🏙️ **An original low-poly city**, generated from a single Python script — streets, crossings, a tram line, parks, a fountain, named districts, and landmark buildings.
- 🧊 **Apple-inspired "liquid glass" text panels** that stay crisp and readable in daylight *and* at night.
- 🎥 **A directed camera tour** — a slow aerial reveal of the whole city at the open, calm linear moves between chapters, and steady holds while you talk.
- 🌅 **A day-to-night cycle tied to progress** — as you advance, the sun sets, street lamps and window lights come on, car headlights switch on, and stars and drifting clouds fill the sky.
- 🚗 **A city that stays alive** — looping traffic and buses, a race car that drifts around the ring road, and (occasionally) a police car that chases it, lights flashing.
- 🤖 **A guide-robot walkthrough** that turns the two abstract demos into one concrete story you can watch happen on the streets.
- ♿ **Real presentation controls** — keyboard and touch navigation, a slide index, speaker notes, a sources dialog, fullscreen, and a hideable control bar.

### The robot demo in motion

The presentation's robot chapter now has a super-slow, smooth 30-fps GIF: the robot receives the question, retrieves the city guide, follows the grounded route, and reaches Parkside while the city continues moving around it.

![The robot demo in RAG City](media/robot-demo-super-slow.gif)

## How it works

- **Rendering:** [three.js](https://threejs.org) (vendored, no build step) with real-time shadows, an HDRI-lit sky, a custom day/night sky shader, and adaptive quality so it holds frame rate on modest hardware.
- **The city:** `tools/build_miniature_city.py` writes a single optimized `.glb` — buildings, roads, trees and props are batched by material to keep draw calls low.
- **The deck:** plain ES modules. Slide copy, speaker notes, sources and the camera route live in `/content`; the glass panels, 3D diagrams, traffic, robot, and lighting are each their own small module in `/city3d`.
- **No backend:** it is a fully static site. Everything you see is computed in the browser.

## Running it locally

It is static, so any static file server works. From the project root:

```powershell
# Windows (PowerShell)
powershell -NoProfile -ExecutionPolicy Bypass -File serve.ps1 -Port 8931
# then open http://localhost:8931/city3d/?city=miniature
```

```bash
# or anything that serves the folder, e.g.
npx serve .
```

**Controls:** `→` / `Space` next · `←` previous · `Home` / `End` jump · `Index` to leap to any slide · `Notes` for the speaker script · `H` to hide the control bar · `F` for fullscreen.

## How I learned about 3D presentations

I started this wanting a RAG explainer that people would actually *watch*, and I had never built anything in 3D for the web before. A few things I picked up along the way:

- **A 3D scene is a camera problem, not a modeling problem.** The hardest part wasn't making the city — it was moving the camera so each idea lands. Fast, swoopy moves look impressive for five seconds and make an audience seasick. Slow, mostly-linear moves with gentle starts and stops, and a *high* vantage so you can read the streets, turned out to be far better for a talk.
- **Text on top of a busy 3D scene is brutal.** Early versions drowned the words. The fix was treating the text like a UI material: a frosted "liquid glass" panel that calms whatever is behind it, with crisp high-contrast type and *no* soft glow — glowing text reads as blurry text.
- **Keep the scene alive, but keep the controls in the presenter's hands.** Moving traffic, a day/night cycle and a drifting race car make the city feel real; tying the lighting to slide progress instead of a timer means it never gets ahead of the speaker.
- **Make the abstract concrete.** The agentic-RAG idea finally clicked when it stopped being boxes-and-arrows and became a robot asking for directions, then checking a route before it answered.
- **Cite everything.** Every slide maps to a specific source, and the last slide links them all — a 3D toy is still only as trustworthy as the material behind it.

> *(This is the project's backstory in my own words — feel free to rewrite it to match your experience.)*

## Credits & license

- **Miniature city model:** original, generated for this project (`tools/build_miniature_city.py`) — free to reuse.
- **Sky:** *Kloppenheim 05 Pure Sky*, [Poly Haven](https://polyhaven.com) (CC0), downscaled.
- **Downtown Toronto model** (the optional "Downtown Toronto" view, reachable from the Index): *Downtown Toronto (Yonge and Dundas)* by **Daniel Boxer** — [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/); textures resized and re-encoded. Used here for non-commercial, educational purposes with attribution.
- **Fonts:** Public Sans and IBM Plex Mono (SIL Open Font License).
- **Content sources:** AWS, GeeksforGeeks and DataCamp articles on RAG, Agentic AI and Agentic RAG (linked on the final slide).

The presentation code is free to use and adapt for non-commercial and educational purposes. The Downtown Toronto model keeps its own CC BY-NC license.
