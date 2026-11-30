# PARAGON product film — pre-production plan

**For review · 75 seconds · Proposed direction: From Draft to Reader**

## Creative brief

Follow one campus story from the newsroom to a reader’s phone. The opening shows the finished headline for a moment, then takes us back to the draft. We watch a cover get chosen, see the story go live, and return to that same headline on the public site. A page turn in the special-issue reader gives the film a second, distinctly editorial payoff.

**What the audience should remember** — PARAGON brings the tools a campus newsroom uses and the publication its readers see into one product.

**Audience** — Student editors and publication staff are the primary audience. Campus readers and prospective contributors are secondary. A campus publication presentation or the product’s own website is an assumed viewing context. The picture and copy carry the full story with the sound muted.

**Tone** — Focused in the newsroom, open and generous on the reader side. The film should feel like a campus publication with a point of view. Lead with the work students make and end with the experience of reading it.

**Final invitation** — “Read The Paragon.” Use the approved wordmark and retain the application’s naming. A public URL is optional and subject to approval and verification.

## Product discovery

Source reviewed on `release/paragon-readiness-candidate` at `7af9d84`. “Verified” below means supported by the checked-out implementation. Live behavior, permissions in a capture environment, visual fidelity in a browser and asset clearance remain production checks.

| Finding | What the repository supports | Storytelling value |
| --- | --- | --- |
| Public publication | The Angular router connects the homepage, article detail, top stories, special-issue archive and reader, editorial board and Join page. Homepage styles use a serif masthead and navy ink. [Public routes](../frontend/ParagonWebApp/src/app/app.routes.ts#L38) · [Publication styles](../frontend/ParagonWebApp/src/app/features/home/publication.css) | The audience gets to see the result of the editorial work. |
| Editorial workspace | The article form has title, cover picker, category, credits and status controls. The article model uses Draft, Published and Archived. Saving with Published triggers a public-visibility confirmation. Backend publishing settings can restrict direct publishing or require a featured image. [Article form](../frontend/ParagonWebApp/src/app/features/admin/content-management/articles/create-article/create-article.html) · [Save confirmation](../frontend/ParagonWebApp/src/app/features/admin/content-management/articles/create-article/create-article.ts#L1489) · [Publishing policy](../backend/src/modules/articles/article.service.ts#L679) | Draft to Published gives the film a visible change with a consequence. The cover image carries continuity through the edit. |
| Special issues | An archive leads to a PDF reader with page navigation and a text-view implementation. Reader tests describe desktop spreads, narrow single-page behavior, page jumps and keyboard navigation. [Reader](../frontend/ParagonWebApp/src/app/features/special-issues/reader/special-issues-reader.ts#L255) · [Reader test cases](../frontend/ParagonWebApp/src/app/features/special-issues/reader/special-issues-reader.spec.ts#L31) | The spread and page turn give the film a motion beat specific to a publication. |
| Newsroom operations | Admin routes include dashboard, media library, special-issue management, applications, staff directory and public-board preview. [Admin routes](../frontend/ParagonWebApp/src/app/app.routes.ts#L90) | Show the cover picker in context. Reserve the dashboard, recruitment and board workflows for separate demos. |
| Architecture and brand | Angular 21 standalone frontend with Tailwind styling and SSR support. The Node backend uses Express 5, PostgreSQL and the Supabase client. The repo identifies Vercel and Render as deployment targets. Global typography uses a Georgia-first serif and Segoe UI-first sans stack. Navy `#000035` and honey `#F4B400` appear in the public styles. [Frontend manifest](../frontend/ParagonWebApp/package.json) · [Backend manifest](../backend/package.json) · [Global styles](../frontend/ParagonWebApp/src/styles.css) · [Brand colors in source](../frontend/ParagonWebApp/src/app/features/public-information/public-information.css#L2) | The film can borrow a masthead, a rule and a page turn directly from the product’s visual vocabulary. |

**Positioning** — PARAGON serves both sides of campus publishing: assembling stories in a newsroom and giving readers a public place to find articles and browse issues. Its strongest distinction in the film is the combination of article publishing, credit and media handling, and a dedicated issue reader. This is product positioning inferred from the repository. Comparative performance, adoption and market exclusivity are outside the film’s claims.

**Priority** — The draft-to-reader journey owns 53 seconds, including the opening. The special-issue experience earns 13 seconds because it adds a genuinely different way to read. The close gets nine seconds, including a four-second end-card hold. A dashboard tour or recruitment detour would introduce another goal and interrupt the article’s continuity.

**Proposed demo material** — “After the Last Bell” is a working headline for a fictional campus feature. Use one cleared campus image and one sample issue with separate artwork. The article, credited contributors and issue contents need approval or provision. Capture may use an isolated environment with permitted test accounts and synthetic records, or approved clean states supplied by the publication team. The film shows a publication outcome, never a guarantee of instant homepage placement or permission to publish.

## Three creative directions

| Direction | Opening two seconds | Structure and treatment | Trade-off |
| --- | --- | --- | --- |
| **From Draft to Reader** · Recommended | A finished headline fills the frame. A narrow mask retracts to reveal the same words in the editor. | Outcome flash → draft → cover → publish → public story → issue → mark. Warm white and navy, publication rules, a felt-key pulse that opens at the public reveal. | Clearest cause and effect. Requires faithful, matched admin and public states. |
| **A Publication in Motion** | A full-bleed issue cover opens just far enough for the next page to catch the light. | Cover → issue spread → public homepage → article → phone → mark. A library-table composition and sound built from paper and quiet percussion. | Strongest reader-first version and a viable public-capture fallback. It gives up the newsroom-to-public payoff. |
| **One Campus, Two Viewpoints** | One campus photograph is bisected by a honey rule. The editor opens on one side and the public page on the other. | Two synchronized viewpoints → image and headline converge → publication → responsive views → mark. Navy split field, alternating percussive motifs that resolve together. | Boldest option. Simultaneous interfaces increase cognitive load and shrink the available space for labels. |

The recommended direction borrows Linear’s interaction clarity, Stripe’s compositional precision, Vercel’s restraint, Framer’s responsive staging and Apple’s disciplined reveals. Its recurring device is PARAGON’s own editorial rule: it starts as a crop boundary, becomes a match point between draft and page, then anchors the end card.

## Art direction and motion system

- **Color and material** — Warm white `#FAF9F6` for the stage, navy `#000035` for ink and selected full fields, white for the actual publication surface, honey `#F4B400` for a single accent action per frame. Preserve the source UI’s state colors. Use crisp paper edges and a left-to-right reading rhythm. Keep the largest image or UI surface at least 60% of the frame width in interface-led shots.
- **Typography** — Film headlines in Georgia at 76–96 px with roughly −0.03 em tracking. Utility copy and CTA in the existing sans family at 32–40 px, medium to semibold. Preserve the letterforms and spacing of captured UI. Bring the important control or state label to at least 28 px at 1080p through crop scale. Keep overlay copy inside the central 80% and action inside the central 90%. Hold each settled line for at least 0.5 s plus 0.3 s per word.
- **Composition and light** — Use an asymmetric 12-column grid and 96 px action margins. Context screens are straight-on. Separate the active crop with a restrained upper-left key, a 1 px edge and a soft 8 px vertical shadow with 24–36 px blur at 12–18% opacity. The issue spread supplies the deepest visual plane through its existing page turn. Use no decorative particles, glass, splashy gradients or artificial browser chrome.
- **UI decomposition** — Keep a clean full-state capture and extract the active fields, cover tile or status area from matching pixels. Promote one crop to roughly 1.6×–1.8× only when attention shifts. Preserve its label, adjacent context and location on return. Where opening a panel changes layout, use captured before-and-after states and repeat the actual interaction. The foreground crop moves in the film’s composition. The interface itself stays faithful to the browser.
- **Choreography** — One primary action at a time. Camera moves run 24–36 frames with `power2.inOut`. Component arrivals run 16–24 frames with `power4.out`, with 4–7 frame offsets for related elements. Short exits run 10–14 frames with `power3.in`. Use transform and mask animation on wrappers. Land titles completely still and place UI focus, pointer response and audio on the verified interaction.
- **Depth and responsive motion** — Keep panels aligned to the front plane. A foreground crop can travel a few pixels independently of its context to signal depth. Transform the device frame around the same headline and image, then swap independent desktop and mobile captures under a mask at a shared alignment point. Any phone frame is editorial framing. The responsive layout comes from the actual app.

## Script, storyboard and shot list

The quoted lines are the complete proposed on-screen script, aside from real UI text, the demo headline and the approved brand lockup. Use music and tactile effects. Timecodes are end-exclusive and frame ranges are zero-based and inclusive.

### 01 · The finished headline · 00:00–00:05 · 5 s · Frames 0–299

- **Objective and interface** — Hook immediately with the payoff. Show the headline and cover from the public article, then reveal the corresponding editor field.
- **Composition and shot list** — 00:00 full-width headline and image crop. 00:02 the crop boundary retracts through the headline baseline. The title field underneath inherits the focus. Use a straight-on, short reverse push, then hold.
- **Copy and transition** — “Every story starts with a draft.” Reveal the words as one masked line and hold after it lands. The title field expands into the workspace at the cut.
- **Audio and capture** — A short paper stroke introduces the pulse. Capture the same headline from the public article and editor at high pixel density and record their alignment points.

### 02 · Enter the newsroom · 00:05–00:12 · 7 s · Frames 300–719

- **Objective and interface** — Introduce the product and establish where an editor works. Feature the real article editor and enough surrounding navigation to orient the viewer.
- **Composition and shot list** — 00:05 pull out to a nearly full-width editor frame. 00:08 make one shallow push toward title and article fields. Shift surrounding depth with a delayed shadow change and keep the text plane level.
- **Copy and transition** — “PARAGON” / “A campus newsroom and publication.” Hang copy in the left gutter, with product detail on the right. Use the title baseline as a match point into the form.
- **Audio and capture** — Add a low, felt-key rhythm under the bed. Capture the populated editor and authenticated shell from an approved test session. Choose safe utility navigation and remove fixtures with identifying account details at the source.

### 03 · Give the story a cover · 00:12–00:23 · 11 s · Frames 720–1379

- **Objective and interface** — Show how an editor gives the story a recognizable visual identity through the real cover picker.
- **Composition and shot list** — 00:12 settle on the existing title and one relevant metadata field. 00:15 select the cover control and allow its actual picker to settle. 00:19 select the cleared image and hold on the resulting cover state. Make one front-on push to the picker, with stagger restricted to the editorial crops.
- **Copy and transition** — “Give the story a cover.” Hold it outside the active field. Return the selected image to the form and carry its right edge through a match cut.
- **Audio and capture** — Two quiet click cues follow the visible actions. Record the real interaction and take pixel-aligned PNGs for picker closed, picker open and image selected.

### 04 · Publish the story · 00:23–00:32 · 9 s · Frames 1380–1919

- **Objective and interface** — Make the move from draft to public explicit. Use the status field and actual save confirmation on a prepared, valid article.
- **Composition and shot list** — 00:23 reconnect the cover to the full editor. 00:26 move to the actual status selector and choose Published. 00:29 select the visible confirmation action, show the real completion state, then hold a beat. Keep camera movement off the modal while its text is read.
- **Copy and transition** — “Make it public.” Frame the actual confirmation wording and button. A honey rule tracks along the matching image edge into the public page. Preserve enough time for the viewer to register the confirmation and result.
- **Audio and capture** — A restrained click and short musical lift. Capture permitted, isolated before/confirm/after states. For an existing draft, validate the actual “Update Article?” and “Update” labels in the browser. If a safe write is unavailable, use team-supplied captures of the completed flow. If neither exists, use the reader-first direction with approval.

### 05 · Deliver the payoff · 00:32–00:41 · 9 s · Frames 1920–2459

- **Objective and interface** — Prove the result. Open the matching public article and show its real headline, cover and visible metadata.
- **Composition and shot list** — 00:32 the cover opens into the public article at near-full width. 00:36 a short vertical move reveals the start of the reading experience. Hold the new composition through the end of the beat.
- **Copy and transition** — “Ready for campus to read.” Set it in a quiet margin adjacent to the verified headline. Match the headline and image edge into a narrower frame.
- **Audio and capture** — The score opens its register on the first public frame. Capture the published URL independently and confirm that its headline and cover match the editor. A direct article URL gives this proof without assuming homepage promotion.

### 06 · Read on a phone · 00:41–00:53 · 12 s · Frames 2460–3179

- **Objective and interface** — Show the same story on a smaller screen, with one readable section of the actual mobile layout.
- **Composition and shot list** — 00:41 center the desktop headline anchor. 00:45 narrow the framing mask over roughly 36 frames and reveal the independent mobile capture. 00:49 demonstrate a short scroll to the first paragraph and hold. Keep the phone front-on and large enough to read.
- **Copy and transition** — “Read it on your phone.” Hold in the adjacent title-safe column. Advance via a cut from the mobile cover edge to the issue cover. Treat that cut as an editorial shift to a different part of the publication.
- **Audio and capture** — Let the bed carry the reading moment, with a soft paper cue at the cut. Capture the identical article at a desktop viewport and about 390 CSS px mobile width, with real mobile breakpoints and a stable scroll position.

### 07 · Open a special issue · 00:53–01:06 · 13 s · Frames 3180–3959

- **Objective and interface** — Introduce the archive and show the PDF reader in action. Use a separate cleared issue so the audience sees a second publishing format.
- **Composition and shot list** — 00:53 archive view with one dominant cover. 00:57 select it and hold briefly in the real reader. 01:01 advance one page and settle on the desktop spread. Observe the native flip front-on, with a shallow push only after the spread settles.
- **Copy and transition** — “Browse a special issue.” Hold the line before the flip. Use the spread’s gutter as the geometric match into the brand stage.
- **Audio and capture** — One archive click, then a single recorded page turn against the music. Capture archive, cover, settled spread and a clean native flip recording. Wait for the visible PDF canvases to finish rendering. If the flip is unreliable, keep the real navigation action and cut between settled states.

### 08 · Close on the publication · 01:06–01:15 · 9 s · Frames 3960–4499

- **Objective and interface** — Leave the brand and the invitation in memory. The issue spread resolves into the publication’s real identity.
- **Composition and shot list** — 01:06 carry the gutter into a horizontal rule. 01:09 reveal the approved lockup from that rule on a navy field. At 01:11 the camera and type are locked for the last four seconds. Target a mark width of about 22% of the frame.
- **Copy and transition** — “Read The Paragon.” Hold to the final frame. The brand card serves as the final image.
- **Audio and capture** — Resolve the musical phrase at the mark, leaving a short natural tail. Use the official lockup or a team-approved clean masthead crop. Set title and mark independently so both pass contrast and safe-area checks.

## Assets and audio

| Asset | Source and handling |
| --- | --- |
| Brand mark and typography | Approved existing lockup or source masthead crop. Use the application’s system fonts on a pinned capture/render machine. If another machine requires font files, confirm redistribution rights and render-test any substitutions. |
| Demo article, cover and credits | One approved sample article and cleared campus photograph with documented credit. Script the same title, crop and slug across admin and public captures. Keep admin identifiers and applicant information out of all assets. |
| Issue and native UI motion | Approved cover and PDF with a verified opening spread. Store clean PNG states plus a short real interaction clip if needed. Record each asset’s route, viewport, scale, state, capture time and rights. |
| Music and effects | Warm, restrained instrumental near 96 BPM, with felt keys or muted plucks, a simple kick or brushed pulse and an airy register at the article reveal. Use user-cleared music or a free track whose license permits the intended publication. Record original click and paper effects locally or use documented compatible freesound assets. Keep cue and attribution information in the asset ledger. |

Use the beat grid as a starting point and allow editorial pauses for UI comprehension. Favor a few precise interactions over a sound on every cut. Spot effect peaks within one frame after the visible action. Mix in Audacity or FFmpeg, targeting about −16 LUFS integrated and no higher than −1 dBTP. Check stereo and phone-speaker playback. Proposed soundtrack is music and effects only. The full story remains legible without audio.

## Technical production strategy

1. **After approval, establish the environment.** Work in a dedicated HyperFrames production folder outside application source. The untracked `website-video-studio` already contains a separate Remotion effort with Playwright helpers for public desktop and mobile capture. Its selectors and capture manifest can inform a new Playwright capture pass. Check the rights and provenance of any existing media before reuse. Node 22.13.0 was found. FFmpeg and ffprobe were absent from command lookup. Confirm suitable local binaries, browser availability, disk space and the installed HyperFrames CLI’s supported flags before building.
2. **Capture states first.** Use Playwright with pinned Chromium, explicit desktop and mobile viewports, and isolated browser contexts. Wait for fonts, images, authorized article response and PDF render completion using concrete page signals. Take 1.5×–2× density PNGs for large crops and use brief browser footage for truly native interactions when it adds proof. Try HyperFrames `capture` for a public route if it produces faithful assets. Handle protected views through an authorized local or staging session or team-supplied assets. Strip environment identifiers from the film’s surfaces and keep captured assets local. Treat an admin write as an isolated test action only.
3. **Build a deterministic timeline.** The proposed root is 1920 × 1080 with a 75-second duration and a 60 fps delivery timebase. Use eight editable HTML sub-compositions, one registered paused GSAP timeline each, stable IDs, explicit timing and local assets. Animate CSS transforms, opacity and clipping through the seekable timeline. Query the registry locally for cursor, device stage and mask primitives before building effects. Use matching captured states for labels and interactions. Avoid runtime requests or wall-clock events in the render.
4. **Review at the target frame rate.** Use HyperFrames CLI through the installed launcher. Run lint and `check --json`, inspect snapshots of every midpoint and important transition, then open a local preview. Check the reveal, publish result and flip at 60 fps early. Browser recordings may have a coarser cadence. Preserve the recorded interaction or use deterministic movement between real states when the native clip stutters. Limit full-frame blur and large textures, and benchmark a representative section to size the render budget.
5. **Master locally once the preview is approved.** Use the local HyperFrames renderer with explicit 60 fps and delivery settings confirmed by CLI help. If mastering requires a separate encode, use local FFmpeg with H.264, constant 60 fps, yuv420p, BT.709 color tagging verified against the source, AAC stereo at 48 kHz and fast-start MP4. Prefer one lossy encode. Verify with ffprobe frame counting and a full FFmpeg decode. No paid services are required by this plan.

| Production risk | Planned response |
| --- | --- |
| Admin access or publishing policy blocks the hero shot | Arrange approved isolated capture or team-supplied states. Escalate to the reader-first concept for approval if neither is available. |
| Demo story placement varies by environment | Prove publication with the direct public URL and matching title and cover. Add homepage placement only if observed and intended. |
| PDF assets load late or recording cadence judders | Preflight the first spread, capture a short observed flip and compare the motion at 60 fps. Use a clean action-to-state cut if the animation is unreadable. |
| Source rights, font parity or capture privacy are unresolved | Log approvals and licenses before capture lock. Keep personal data out of the fixture and compare all cropped states with the original surface. |
| Local render is slow or memory constrained | Time the hardest 8–12 seconds, optimize masks and decoded asset dimensions, and use frame-accurate local range rendering if needed. Confirm output continuity at each boundary. |

## Milestones and quality gates

| Milestone | Reviewable exit condition |
| --- | --- |
| 1 · Plan approval | Direction, script, story and issue choice, capture access and closing invitation approved. **Current gate.** |
| 2 · Capture lock | Real UI states match the storyboard, source permissions are recorded and sensitive data is absent. Confirm article and issue states using the product’s normal entry points. |
| 3 · Motion proof | A short publish-to-public sequence demonstrates causality, type legibility and one match cut at 60 fps. Resolve capture and render risks before assembling the full cut. |
| 4 · Full preview | Eight scenes play in 75 seconds. Review frame snapshots, copy, composition and mix. Obtain approval before delivery render. |
| 5 · Master and verify | Validate stream metadata and decoded frames, review the complete master and deliver the MP4 with the editable source and asset ledger. |

- **Technical** — 1920 × 1080, 16:9, H.264 MP4, constant 60 fps, exactly 4,500 decoded video frames and 75.000 seconds of video. Decode the whole export without errors and confirm audio presence, peak and loudness.
- **Product fidelity** — A viewer can connect the draft, confirmation and resulting public article through one consistent title and cover. The action precedes the change. The archive links to the issue shown, and narrow and wide article states match real browser captures. All visible labels and status colors are accurate.
- **Picture and typography** — Check every scene midpoint and both sides of the transitions at frames 300, 720, 1380, 1920, 2460, 3180 and 3960, plus the final frame at 4499. Check intermediate mask frames, click alignment, PDF texture, baseline continuity and title-safe placement. The critical UI and copy are readable at full size and understood in a half-size muted pass.
- **Sound and editorial** — Effects have visible causes, publication gets a distinct musical lift and the final card stays still and readable for four seconds. No audible clipping, abrupt tails or overbearing click track. Every featured asset has a recorded source and clearance.

Discovery used the existing Graphify index and targeted source and test-case reads. Application tests, authenticated browser flows and render performance have yet to be exercised. There is no planned application, API, schema or deployment change. Implementation and capture begin only after explicit approval of the production plan.
