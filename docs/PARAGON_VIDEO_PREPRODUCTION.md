# PARAGON product film — pre-production review draft

**For the publication’s presentation · 75 seconds · Planning only**

## The story

The publication primarily shares full articles with images on Facebook. Returning to a specific story can mean scrolling through posts again. PARAGON gives the publication a dedicated website where readers can browse stories and open each one on its own page. The film shows the reading experience first, then how the newsroom publishes the same story, and ends with a special issue.

**Audience and takeaway.** The publication team is the audience. The final message is **“A dedicated place to read campus news.”** The film follows an interface-only scenario with no student character. The demo gives the public reading experience and newsroom workflow 19 seconds each.

**Featured story.** Use the CICS internship article and its full square NEWS graphic throughout. The publication supplied the original Facebook reference and artwork. The live PARAGON article was checked and displays **“CICS gears up 112 4th-year studes for IT industry with 500-hour internship”** as its heading. Preserve the published spelling in the interface and use the existing 1,600 × 1,600 full NEWS graphic. The public homepage HTML linked to the story when checked. Its visible card crop and placement still need a browser check. [Facebook post](https://www.facebook.com/paragon.csug/posts/pfbid06G2gzfXae87GeQBbwfHKvpG5Q77SypphiKpy8PdjdmAFwooL3Y1ArccKPUpTnjWXl) · [PARAGON article](https://paragon-system-gvlg.vercel.app/article/cics-gears-up-112-4th-year-studes-for-it-industry-with-500-hour-internship)

**Factual basis for the opening.** The full-text-post workflow and repeated scrolling are the publication’s account of its experience. The opening illustrates that experience with generic post cards, the supplied artwork and a spoken reference to Facebook. The exact expanded caption remains unverified. Use the line **“Feed order can vary by reader.”** The spoken fact refers to Facebook’s personalized main Feed. [Meta’s explanation of Feed ranking](https://about.fb.com/news/2021/01/how-does-news-feed-predict-what-you-want-to-see/)

## Product discovery and feature priority

| Priority | Evidence and value |
| --- | --- |
| **Lead with reader discovery and reading** | The public homepage, article detail and top-story routes give campus news a dedicated public destination. The CICS article provides a verified real result. Desktop establishes the publication and mobile shows the same reading experience in a narrower layout. [Public routes](../frontend/ParagonWebApp/src/app/app.routes.ts#L38) |
| **Show the newsroom action behind it** | The editor exposes the headline, cover picker and article status. The model uses Draft, Published and Archived. The save flow warns that a published article will be publicly visible, and backend settings can block direct publishing or require a cover. Capture selection and completed publication on an isolated copy of the same article, followed by the existing public result. [Editor](../frontend/ParagonWebApp/src/app/features/admin/content-management/articles/create-article/create-article.ts#L1489) · [Publishing policy](../backend/src/modules/articles/article.service.ts#L679) |
| **Give special issues a full beat** | The public archive opens a PDF reader with page navigation. Desktop spreads and narrow single-page rendering are supported in the implementation and test cases. Feature the latest available issue and one native page turn. The exact edition and intro spread need a capture preflight. [Reader](../frontend/ParagonWebApp/src/app/features/special-issues/reader/special-issues-reader.ts) · [Reader tests](../frontend/ParagonWebApp/src/app/features/special-issues/reader/special-issues-reader.spec.ts) |
| **Keep remaining capability out of this cut** | Dashboard, applications, editorial board and stand-alone media management serve other audience goals. The cover picker already demonstrates media in the context of publishing. [Admin routes](../frontend/ParagonWebApp/src/app/app.routes.ts#L90) |

The source reviewed uses Angular 21 standalone with Tailwind and SSR support, and a Node/Express backend with PostgreSQL and a Supabase client. The distinguishing strength for this presentation is the connection between the newsroom, the public reading pages and the edition reader. The film makes no comparative performance or audience-growth claims. [Frontend manifest](../frontend/ParagonWebApp/package.json) · [Backend manifest](../backend/package.json)

## Creative brief and art direction

**Selected direction.** Bright editorial. White space, navy headlines, one restrained honey accent, and the actual publication UI at the center. The full CICS artwork is the visual thread between discovery, reading and publishing. The opening’s neutral cards let the repeated gesture and recurring image do the work. The PARAGON scene has more visual breathing room when the homepage and masthead are revealed.

**Other directions considered.** A dark cinematic frame would emphasize the light interface and artwork but change the publication’s bright character. A more dramatic switch from a crowded feed to an open layout would underline the contrast but put more emphasis on the treatment. The bright editorial direction has been selected.

**Proposed motion values for review.** Use the app’s Georgia-first serif and Segoe UI-first sans stack outside the captures. Use navy `#000035` and honey `#F4B400` with white and light neutral surfaces. Set film headings around 76–96 px and supporting text at 32–40 px. Enlarge critical UI text through framing to at least 28 px at 1080p. Keep copy within the central 80% and action within the central 90%. Align UI front-on, with subtle soft contact shadows under isolated panels and little depth elsewhere. Plan 24–36-frame camera moves, 16–24-frame arrivals and 4–7-frame staggers where related components need to appear in order. Hold type still once readable. [Global typography](../frontend/ParagonWebApp/src/styles.css) · [Publication palette](../frontend/ParagonWebApp/src/app/features/public-information/public-information.css#L2)

## Script and storyboard

The wording, detailed beats and motion values below are a review draft. The selected structure, assets and creative choices come from the planning discussion. Times are end-exclusive. Frame ranges are zero-based and inclusive.

| Time and frames | Objective, shots and motion | Proposed narration and on-screen copy | Sound, capture and handoff |
| --- | --- | --- | --- |
| **0:00–0:04 · 4 s · 0–239** | Start with a recognizable story. Frame the full CICS NEWS graphic front-on in a neutral post card and settle on the artwork. | “The publication shares full articles on Facebook.” The original graphic supplies the visible headline. | Start the quiet pulse. Use supplied artwork as reference and approved full-resolution cover for the match. Build generic cards locally during production. Jump ahead to the second visit. |
| **0:04–0:09 · 5 s · 240–539** | Make the return effort visible. Scroll through several generic cards before the same square graphic comes back into view. Keep the camera fixed while the cards travel. | “Coming back to one can mean scrolling through the feed again.” Proposed overlay: “Find the story. Then find it again.” | Keep the pulse restrained and use optional soft scroll texture. Slow the scroll into a readable hold. |
| **0:09–0:13 · 4 s · 540–779** | Add the Feed fact. Hold the article graphic in placement for the reveal. | “Facebook personalizes what appears in each reader’s Feed.” On screen: **“Feed order can vary by reader.”** | Leave space for the fact. Align the edges of the full square artwork before the cut. |
| **0:13–0:20 · 7 s · 780–1199** | Introduce PARAGON. Match cut with the full NEWS graphic held in the same position, then pull back to reveal the real desktop homepage, masthead and adjacent stories. If the actual card crops the image, review the proposed move from the full square to the card’s real crop. | “PARAGON gives the publication a dedicated home for campus news.” The masthead identifies the site. | Widen the music at 0:13. Capture the real homepage and story card at desktop size. End at the framing from which browsing begins. |
| **0:20–0:39 · 19 s · 1200–2339** | Prove the reading experience. At 0:20, browse the desktop homepage and settle on the article. At 0:27, open it and hold on the real headline and byline. At 0:33, narrow the device framing to reveal the real mobile layout and scroll to the opening paragraph. Match the title into the editor. | “From the homepage, readers can browse the publication’s stories and open each one on its own page. Here’s the same article on a phone.” Show actual article text and labels. | Use a quiet cue on the visible open action. Capture real home and article states on desktop and mobile, with independent viewport captures aligned on the headline. |
| **0:39–0:58 · 19 s · 2340–3479** | Show how the story goes live. At 0:39, match its headline into the editor and pull back. At 0:44, push into the real cover picker, select the full graphic and show it in the form. At 0:50, punch in on the publish confirmation, show the test action completing and cut to the existing public article. | “Here’s how that story reaches the site. An editor prepares the article, chooses its cover, and confirms publication. Then it’s ready to read.” Preserve actual confirmation wording and button labels. | Use discrete click cues on visible actions and a small lift on the public result. Capture a permitted isolated copy, with appropriate account and policy. Use real before, confirmation and after states. Keep the live article out of the test action. |
| **0:58–1:10 · 12 s · 3480–4199** | Show another way to read. Open the archive, select the latest available issue, navigate one native page turn and show the resulting spread. Use the page edge as a wipe into the closing card after the audience sees the result. | “The publication also has a place for its special issues. Open an edition and turn the pages right on the site.” Use the real cover and reader UI. | Record a clean native flip and settled spread. Spot one paper-turn sound. Carry the turn into the wipe without obscuring the reader action. |
| **1:10–1:15 · 5 s · 4200–4499** | Close on the publication identity. Hold the mark, line and address against the bright editorial stage. | **“A dedicated place to read campus news.”** Display the same line and the proposed address `paragon-system-gvlg.vercel.app`. | Let the music resolve with a natural tail. Use the approved publication mark. Confirm the address text before lock. |

## Asset and audio inventory

| Asset | Source and production check |
| --- | --- |
| CICS NEWS graphic | Publication-supplied reference and matching publicly served full-resolution cover. Keep the image, headline and credit area together across the cut. |
| Neutral feed | Locally built editorial cards and the real CICS artwork. Supporting cards should carry only the detail necessary to communicate the scroll. |
| PARAGON reader captures | Clean desktop homepage, article, and mobile article at roughly 390 CSS px. Confirm fonts, card crop, normal link navigation, and final mobile scroll position. |
| Editor captures | Authorized isolated environment with a test copy of the same article. Export picker closed, open and selected states, publish dialog and completion. Keep account identifiers out of frame. |
| Issue and lockup | Latest available special issue with approved display assets, archive state, PDF cover, first readable spread, native turn and publication mark. Confirm the edition before capture lock. |
| Narration | Warm, conversational, locally generated voice throughout. Audition free local voices and obtain the user’s approval before selecting a take. Read the draft against the frame timings. |
| Music and effects | Quiet opening pulse, wider instrumentation on the 0:13 reveal, sparse clicks, one page turn and a natural closing tail. Use user-cleared or appropriately licensed free music and locally recorded or cleared effects. Track attribution and permissions in the asset ledger. |

Use local audio tools such as Audacity or FFmpeg for mixing. A proposed master target is around −16 LUFS integrated with a −1 dBTP ceiling. Review narration intelligibility on presentation speakers and check that the on-screen Feed fact and closing line are understandable muted.

## HyperFrames production strategy

1. **Preflight after plan approval.** Use a dedicated video folder outside application source. Check the installed HyperFrames launcher, pinned Node and Chromium, local FFmpeg and ffprobe, and workspace disk. Node 22 was available during discovery. FFmpeg and ffprobe were absent from command lookup. A separate Remotion directory has public capture helpers that can inform the Playwright pass.
2. **Capture before composing.** Playwright should use explicit desktop and mobile viewports in separate authorized contexts. Wait for fonts, images, article hydration, and issue PDF canvases. Save high-density PNGs and brief genuine interaction clips where motion adds proof. Record crop, viewport, URL, state and rights. Confirm publishing policy and role in the isolated demo. Verify the exact homepage match and special-issue edition before locking framing.
3. **Compose a deterministic frame sequence.** Use a 75-second HTML root, timed sub-compositions and paused, registered GSAP timelines. Use local assets and controlled typography. Decompose verified UI into full context plus active crops. Animate wrappers with transforms and masks, leaving the real labels and controls intact. Use one active element at a time in the split desktop/mobile framing. Query the local HyperFrames registry for cursor, mask and device primitives during production. Use the native page-turn recording to motivate the separate closing wipe.
4. **Check and preview.** Run HyperFrames lint and `check --json`. Verify snapshots on both sides of every cut and between key poses. A short proof at 60 fps should test the full-artwork reveal, the cover and publish proof, and the real PDF flip. Low or uneven browser-recording cadence and large PDF assets are the main render risks. Benchmark before the full pass. Review the full local preview before delivery rendering.
5. **Master and verify.** Render locally at 1920 × 1080 and 60 fps with H.264 MP4 delivery. If a local FFmpeg mastering pass is needed, target constant frame rate, yuv420p, AAC stereo at 48 kHz and fast start. Use ffprobe to count the decoded frames and FFmpeg to decode the full file. No additional paid subscriptions or APIs are part of the plan.

## Milestones and acceptance criteria

| Milestone | Exit condition |
| --- | --- |
| **Plan review · Current stage** | Approve or revise the draft timeline, narration and closing address. |
| **Reference and capture lock** | Confirm homepage crop, edition availability, isolated editor access, authentic controls and cleared assets. |
| **60 fps proof** | Approve the reveal, editor actions, page-turn wipe and voice sample in a short local preview. |
| **Full preview** | Watch the complete cut for product accuracy, readability, cadence and sound. Approve it before final rendering. |
| **Verified delivery** | 1920 × 1080, 16:9, H.264 MP4, constant 60 fps, 75 seconds, exactly 4,500 video frames and a clean full decode. |

The final film must make the repeated search clear, reveal PARAGON at 0:13, give equal time to reader and editor demos, and keep the CICS headline and artwork consistent across the real states. The publish action must complete in the isolated environment and be followed by the verified public result. The audience must see the special issue’s resulting spread before the wipe. Review motion and alignment at frames 240, 540, 780, 1200, 2340, 3480 and 4200, and readability at frame 4499. All visible asset permissions and the soundtrack must be cleared for the presentation.

No application, API, schema or deployment changes are planned. Browser capture, isolated publishing, voice auditions, animation and rendering are production work and begin only after explicit approval.
