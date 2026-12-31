# Last Light Rescue | Claude Code implementation prompt

Work in the existing Last Light Rescue project as a senior web game developer, mathematics learning designer, UI/UX designer, animation director and QA engineer. **Implement the changes in the playable project, run it, test the actual learner journey and fix the issues you find.** Continue beyond the audit and plan.

Use the attached **Last-Light-Rescue-Full-Game-Script (1).pdf** as the primary script. It has 19 pages covering eight parts of the experience. Each page may contain several playable states. The learning objective is for a student to trace the full outside boundary from Base back to Base, infer missing lengths from known relationships, exclude internal joins and use the perimeter to load exactly enough rope. Every animation should help the learner follow that reasoning.

## 1. Start with the actual project

1. Read project instructions and check the working tree. Identify the entry point used by START, the active learning flow, scene and camera code, mission data, geometry, audio manifest, input handlers, scoring, persistence and responsive layout. Preserve unrelated edits. Use the existing stack, models, effects, local assets and build conventions. Avoid a parallel demo or an unused replacement route.
2. Read all 19 PDF pages. Inspect the pictures at readable size, especially pages 6, 8, 11, 14 and 16. Compare the current running game with those targets. Use the sketches for staging and mathematical relationships. Render the game’s actual Sagar, plane, islands, lighthouse, friends, boat and rope. Never paste a PDF page into the game. If the PDF cannot be opened, use the detailed specification below, continue feasible work and identify the unverified references.
3. Maintain a short checklist with one row per distinct requirement. Record PDF page, scene or state, expected behaviour, current gap, active file or component, change, test evidence and status. Include items already implemented and verify them before marking them complete. Map shared rules on pages 2, 16, 17 and 19 to each relevant scene.
4. Implement in working increments. First make the maths, progress, transitions and input reliable. Then refine the visuals, camera, audio and responsive behaviour. Test each increment through the real entry point. Retain existing functionality that already meets the script. Keep work local unless explicitly asked to publish or push.
5. Follow the PDF’s dialogue, names, button wording, camera intent and sequence. Specific scene instructions take precedence over general pacing rules. The geometry coordinates, test cases and retry safeguards below are implementation guidance. One extra measurement on page 11 is explicitly explained in section 5.

## 2. Shared experience and title | pages 1–2

**Flow** — Title → Opening story → How to Play → Palm Ridge → Kite Point → Twin Steps → Ending → What you learnt → score and replay controls.

- Keep the current title composition. Show “Last Light Rescue”, “Load the right rope. Bring everyone home.” and **START**. First START opens the story. After the first viewing, also show **Watch story**. Keep sound and settings usable. No safe counter on the title.
- Give attention to one idea at a time. Settle the camera, highlight the relevant subject, then deliver one short sentence. Use large, centred, high-contrast captions in a stable bottom region clear of Sagar, labels, the map and controls. Break multi-sentence lines into sequential captions without rewriting the dialogue. The spoken referent and highlight must agree.
- Use gently eased 1.5–3 second camera moves, maintain the lighthouse as a landmark in wide shots and use quick fades between parts. Preserve character position and travel direction across shots. Support reduced motion through the existing settings and system preference. Replace moves and shake with short fades or still compositions while preserving every instructional cue.
- Show **Next** after the required line and visual cue finish. Keep **Back**, **Replay**, progress dots and **Skip** where appropriate for the story and teaching sequence. A silent or missing voice clip must never lock navigation. Replay repeats the current beat without changing attempts, progress or rescue state. Back restores a coherent previous state. Skip exits the relevant presentation safely without awarding a rescue or bypassing a maths answer.
- Use yellow for rope, given side lengths and safe landing guides. Team 1 is orange, Team 2 green and Team 3 purple. Match parachutes and team labels. Use an orange Base dot, white friend dots and dark empty-island dots with clear borders. Distinguish people and empty corners by more than colour. At the shape stage, fade island artwork to 35–45% strength while keeping dots, names and lengths legible. Show missing lengths as dark **? km** text on solid yellow.
- Retain the ocean backdrop, deep navy interface, teal shape fill, white text, dark length chips, gold primary controls and mint solved-length accents visible in the references. Keep the map dominant. Use existing type and spacing consistently. No additional answer choices, lettered vertices, tick icons, competing tutorial panels or decorative effects over the maths.

## 3. Opening story | pages 3–5

Use these 11 scene IDs for tracking. Wait for Next except where a different action is specified. Scenes 4–8 should feel continuous even when the learner pauses. Keep the friends in view and preserve the end pose between scenes.

| Scene | Camera, action and teaching cue | Exact speech in order | Exit |
|---|---|---|---|
| S01 · Meet Sagar | Start wide on the safe island, move in to Sagar, highlight him, then the lighthouse. Add “Base”. | Narrator — “This is Sagar. He works at the lighthouse. This island is Base. It is safe here.” | Next |
| S02 · Three teams | Travel beside the plane and in through its open door. Light three groups in order, with five visible faces in each and the correct team labels. | Narrator — “Fifteen friends are flying to meet Sagar. They are in three teams.” | Next |
| S03 · The plan | Look down from behind the plane. Show the safe landing island with a yellow ring and a dotted path from the plane. | Narrator — “They will all jump and land here, on Lighthouse Island.” | Next |
| S04 · The jump | Side view outside the door. All three teams jump in sequence. Follow Team 1 down. Synchronise a jump count of 5 → 10 → 15 with the groups. | Pilot — “Team 1, jump! Team 2, jump! Team 3, jump!” Then Jatin — “Wohoo! See you at the lighthouse!” | Advance automatically after the action and lines plus a one-second hold. |
| S05 · On course | Wide rear view of the open parachutes, lighthouse below. Restore the yellow landing ring. | Narrator — “Their parachutes open. They are floating down to the safe island.” | Next |
| S06 · The gust | Close on Karan. Sky turns grey. White wind streaks, one whoosh, a slight tilt and one gentle shake. | Narrator — “Oh no! A strong gust of wind!” Then Karan — “The wind is too strong!” | Next |
| S07 · Three paths | Rise from Karan to a high view in about three seconds. Bend each coloured path away from Base in turn. Then label Palm Ridge, Kite Point and Twin Steps. | Narrator — “The wind blows all three teams away from the safe island.” | Next |
| S08 · Landing | Low beach view of Jatin landing. Briefly show one landing from each other team. Keep the distant lighthouse visible. Establish one friend per island. | Narrator — “Every friend lands on a different island.” | Next |
| S09 · Stranded | Close on a friend with a flare, then pull back to reveal deep water. Show **0 / 15 safe** for the first time. | Narrator — “These islands are not safe. There is deep water all around, and they cannot get back.” | Next |
| S10 · The rope | Side view across a gap. Stretch the rope, turn it yellow and show Sagar sliding across. This demonstration changes no mission state. | Narrator — “Sagar can slide from island to island on a rope.” Then Sagar — “I’ll reach every one of them and bring them back to Base.” | Next |
| S11 · One team | Show Base and all three groups from above. Light Team 1 and dim the others. | Narrator — “He can save one team at a time. Let’s find Team 1 first. Can you help Sagar?” | **Let’s help!** opens How to Play. |

Keep jump count separate from safe count. Show the jump sequence only in the opening story, apart from an explicit story replay. When entering the tutorial or first mission through Skip, initialise the appropriate zero-safe state.

## 4. How to Play | pages 6 and 17

### T1 · Why exact rope length matters

Show one demonstration at a time. Let the learner use Next between demonstrations. Match each line to a physical outcome seen from the side.

1. Too short — rope ends before the far anchor. Sagar says “Too short, and the rope can’t reach.”
2. Too long — rope visibly sags and Sagar falls. “Too long, and the rope sags and I fall.”
3. Exact — rope reaches the anchor and supports a clean crossing. “The exact length gets me across!”
4. Sagar concludes “So I must load the exact length before I start.”

### T2 · One worked example

Use the L-shaped example on page 6. Place its orange Base at the top left. Keep the diagram on the left and the four instructional rows on the right when space permits. Highlight the current row. The example is guided and never counts as a scored attempt.

| Step label | What must happen |
|---|---|
| 1. Look at the map | Trace the entire yellow outer boundary once, starting and ending at Base. Preserve the interior dotted join. |
| 2. Find the perimeter | Sagar says “The perimeter is the length all the way around the outside.” Highlight each outer edge in order as its number enters a stable sum area. Build **5 + 2 + 3 + 2 + 2 + 4 = 18 km**. Point to the inner dotted segment for “This line is inside. Do not count it.” It never joins the sum. |
| 3. Type the perimeter | Demonstrate entering **18** in the field. Keep **km** separate. Show the Load Rope control as in the reference. |
| 4. Fire and rescue! | Highlight FIRE after demonstrating the load. Finish with **Let’s Rescue!** |

Wait for Next between steps. Do not show the completed solution at the start. Before Mission 1, show the suggested star rule clearly once, including for learners who skip the tutorial. First try earns 3 stars, second try 2, third or later 1. Avoid interrupting the worked example with scoring.

## 5. One accurate map for every state | pages 6–15 and 19

Use one ordered set of vertices per shape for the overhead map, world anchors, rope, side hit areas, mini-map, arithmetic, win and recap. Adapt these verified coordinates to the existing engine. Units are kilometres. X increases rightward and Y downward on the screen. Use uniform scale and translation so the shape never stretches or rotates between states. The last vertex connects back to the first. Edge numbers are **one-based in travel order**. Empty1 and Empty2 are distinct internal IDs. Show the same “Empty island” speech for both.

The data below is a developer and test reference. Keep solved values out of the learner-facing view until the appropriate reveal.

```json
[
  {
    "id": "tutorial",
    "names": ["Base", "v1", "v2", "v3", "v4", "v5"],
    "vertices": [[0,0],[5,0],[5,2],[2,2],[2,4],[0,4]],
    "outerKm": [5,2,3,2,2,4],
    "unknownEdges": [],
    "insideJoin": [[2,0],[2,2]],
    "perimeterKm": 18
  },
  {
    "id": "Palm Ridge",
    "names": ["Base","Jatin","Empty1","Karan","Tarun","Empty2","Aman","Rishi"],
    "vertices": [[16,0],[16,5],[12,5],[12,11],[3,11],[3,5],[0,5],[0,0]],
    "outerKm": [5,4,6,9,6,3,5,16],
    "unknownEdges": [7],
    "insideJoin": [[3,5],[12,5]],
    "perimeterKm": 54
  },
  {
    "id": "Kite Point",
    "names": ["Base","Nia","Leo","Zia","Empty1","Ash","Mia"],
    "vertices": [[0,16],[14,16],[14,13],[18,10],[14,7],[14,0],[0,0]],
    "outerKm": [14,3,5,5,7,14,16],
    "unknownEdges": [5,6],
    "insideJoin": [[14,7],[14,13]],
    "perimeterKm": 64
  },
  {
    "id": "Twin Steps",
    "names": ["Base","Rio","Empty1","Ira","Max","Empty2","Ana","Tej"],
    "vertices": [[0,17],[0,0],[8,0],[8,5],[15,5],[15,13],[21,13],[21,17]],
    "outerKm": [17,8,5,7,8,6,4,21],
    "unknownEdges": [3,4],
    "insideJoin": null,
    "perimeterKm": 76
  }
]
```

- Palm Ridge has an internal **9 km** join and a separate outside **9 km** bottom edge. Render both with clearly different line and label styles. Only the solid bottom edge contributes to the perimeter.
- **Kite Point solvability correction.** Page 12 uses 16 − 6 − 3, but page 11 shows the dotted join without a number. Supply **6 km** as a given on the dotted vertical join between Leo and the empty corner before the student answers. Use a muted, readable chip, visually different from yellow outside labels. If the existing project already communicates this measurement clearly, keep a single instance. The two slants remain 5 km each. Do not infer a 6 km join from two 5 km slants alone, reveal the unknown sides, or count the join as rope.
- Twin Steps has two empty turns, two missing sides and no interior line. Preserve alternating horizontal and vertical segments. Never replace the stair boundary with a bounding box.
- In the real 3D scene, align each island’s actual landing anchor with its corresponding vertex, especially in Missions 2 and 3. Offset the island artwork and text just enough to leave the corner readable. Keep the same orientation throughout. Recompute projected labels and hit areas on resize, camera changes and device rotation. Avoid separate hand-positioned overlays that drift.

## 6. Mission direction | pages 7–15

For each mission, follow this order. Radio link if specified → five Help shots → top view → rope trace → completed shape → question → rescue or recovery → win. Reuse the flow with mission-specific data. Do not replay the Help sequence on a wrong answer.

**Help sequence.** Show the name, then the friend calls “Help!” once. The five successive angles are a close front view, side tracking along the beach, a low angle looking up from the water, a rear view with the distant lighthouse, then an overhead shot rising continuously into the map. Use the five names below in this order. Respect these short shot timings while keeping names readable.

**Map sequence.** Separate the three teaching beats, each with its own Sagar cue and Next. First show Base, then each name. Next fade the island art and progressively draw the yellow rope along every outside segment from Base back to Base, including empty corners. Finally add the translucent fill, lengths, unknowns and any dotted join. Keep this exact view when the input panel appears. No cut to a different diagram.

### M1 · Palm Ridge | pages 7–9

- Open directly with Team 1. Five shots of about 2 seconds each — Jatin, Karan, Tarun, Aman, Rishi.
- Top view — “Look from above. Where is everyone?”
- Trace — “My rope goes from island to island, all the way around.”
- Shape — “This shape is two rectangles joined together. Follow only the outside edge. One side has no number. Can you find it?” Show the T with Base at top right and the missing left end of the top bar.
- **Question** — one unknown, Aman → Rishi. Verify the 8-stop route against page 9, including both empty turns.
- **Win** — align the two short vertical ends of the top bar and light them together. Show Aman → Rishi = Base → Jatin = **5 km**. Build **5 + 4 + 6 + 9 + 6 + 3 + 5 + 16 = 54 km**. Show **5 / 15 safe**, stars with reason and **Next Mission**.

### M2 · Kite Point | pages 10–12

- Begin with Team 1 safe at Base and **5 / 15 safe**. Pilot — “Palm Ridge is clear! The wind also caught Team 2 near Kite Point.” Show a two-second memory of Team 2 in the wind. Sagar — “Hold on, Team 2! I’m coming.” Glide to the high view and highlight Team 2. Wait for Next. No repeat jump.
- Five rainy shots of about 1.5 seconds each — Nia, Leo, Zia, Ash, Mia. Stop rain as the top view begins.
- Top view — “Look from above. Where is Team 2?”
- Trace — “Look, two sides are slanted!” Keep both slants visible and angled throughout the transition.
- Shape — “A triangle is joined to a rectangle. Two sides have no number. Can you find them?” Show Base at bottom left and the triangular extension on the right.
- **Question** — two unknowns, Empty1 → Ash and Ash → Mia. Confirm the neutral 6 km interior given is readable. Check all 7 stops against page 12.
- **Win** — highlight the full 16 km vertical span, then the corresponding 3 km, internal 6 km and missing span. Show **16 − 6 − 3 = 7 km**. Match the top to the bottom, **Ash → Mia = Base → Nia = 14 km**. Explain visually that the internal 6 helps find a length and stays out of the sum. Build **14 + 3 + 5 + 5 + 7 + 14 + 16 = 64 km**. Show **10 / 15 safe**, stars with reason and **Next Mission**.

### M3 · Twin Steps | pages 13–15

- Begin with ten friends at Base and **10 / 15 safe**. Turn the lighthouse on as the sky becomes orange. Pilot — “Great work, Sagar! Team 3 is the last one. They are at Twin Steps, and the sun is setting.” Sagar — “One more team. Let’s bring everyone home before dark!” Glide to Twin Steps. Wait for Next. No flashback or jump.
- Five shots of about 1.5 seconds each — Rio, Ira, Max, Ana, Tej. Make the flares brighter against evening light.
- Top view — “Look from above. Where is Team 3?”
- Trace — “Up, across, down, across. Just like steps!” Continue to the final return to Base.
- Shape — “These islands look like steps. Use the long sides to find the missing ones.”
- **Question** — Base at bottom left. Hide the first step down, Empty1 → Ira, and the next step across, Ira → Max. Check all 8 stops against page 15.
- **Win** — compare the vertical drops with 17 km to show **17 − 8 − 4 = 5 km**. Separately compare the horizontal runs with 21 km to show **21 − 8 − 6 = 7 km**. Build **17 + 8 + 5 + 7 + 8 + 6 + 4 + 21 = 76 km**. Show **15 / 15 safe**, stars with reason and **Finish**.

For every win, return to the same straight-down orientation as the question. First reveal the missing lengths with their reasoning, then synchronise each edge glow with the matching term in the sum. Finish with a brief full-outline glow. Keep the equation in a reserved region that does not jump as the numbers appear. Use a deliberate wrap on small screens. Give the student time to read before advancing.

## 7. Question and rescue interaction | pages 8, 9, 11, 12, 14–16

### Question state

- Reuse the final island map with its orientation, names, dots, interior guides and yellow outline. Keep the header with mission number, place, safe count and pause. Ask exactly **“How much rope do you need to rescue everyone and come back to Base?”**
- Follow the reference hierarchy. On wide screens the map takes roughly two thirds and the keypad occupies the right panel. On narrow portrait phones place the full-width map above the keypad. Keep the entire Load Rope button visible, including browser safe areas. Reserve a clean area for captions when needed. Use the available height intelligently and avoid shrinking all UI to a desktop screenshot.
- Show **Type the perimeter** above a blank numeric field with a fixed **km** suffix. Keypad rows are 1 2 3, 4 5 6, 7 8 9, then Clear 0 Erase. Clear empties the field. Erase removes one digit. Support touch, mouse and keyboard. Prevent the native keyboard from covering the custom pad. Aim for at least 44 × 44 CSS pixels for controls and provide visible focus.
- Tapping an outer side toggles a persistent counted highlight until tapped again. Use a clear secondary cue such as a thicker stroke. Keep the unknown chip unchanged. Interior joins may be explained separately but never enter the count. Tracking is optional and does not write the answer, show a running total or gate Load Rope.
- Accept a positive whole number through **Load Rope**. Invalid, blank or duplicate input does not consume an attempt. Do not check on typing, tap, blur or inactivity. Loading a valid number begins the rescue. Do not reveal correctness through button colour, sounds, a popup or a pre-filled correct value.

### One FIRE per side

1. Initialise rope from the learner’s submitted number. Follow the ordered route in section 5. Set the current target in the top bar, e.g. “Rescue Karan”, “Empty island” or “Return to Base”. Keep **FIRE** available only while ready. One tap starts exactly one side. Debounce double taps and hold the next FIRE until the landing sequence ends.
2. Use the following dialogue rules for every stop on pages 9, 12 and 15. Replace the name with the actual destination. Only play the landing line if Sagar reaches it.

| Destination | Before slide | Landing |
|---|---|---|
| Friend | “Let’s rescue {name} now!” | “Yay! I have rescued {name}!” |
| Empty island | “Next stop: the empty island.” | “No one is here. I’ll fix the rope and turn.” |
| Base | “Everyone is with me. Now let’s go back to Base!” | Team cheers “Hooray!” only on success. |

3. Keep the camera on the open side of the rope. Ensure foreground trees, cliffs, Sagar’s companions and UI never obscure him. Attach the rope to the correct anchor. Use the same edge index and travel fraction for Sagar and the mini-map marker, including on the diagonals and around inward corners. At each landing, update the target immediately. An empty island consumes length and changes direction without adding a friend.
4. Put the subtraction directly below **Rope left**, away from the action. Before the first unknown, for example, show **54 − 5 = 49 km**. On the first unknown, display a masked expression such as **21 km − ? km = ? km** for the correct Palm Ridge run. Here 21 km is the previous, already visible balance. Hide the resulting numeric balance from that point through the remaining rescue, including known sides, pausing, resuming and skipping. Compute accurately internally. For subsequent known edges use a form such as **? km − 16 km = ? km**. On subsequent unknown edges use **? km − ? km = ? km**. Never leak a hidden length or remainder through captions, accessible names, tooltips, audio or the mini-map.
5. Track unique pickups in this attempt separately from completed teams. Update the visible rescue progress once per friend. Commit five for the mission only after an exact return to Base. A failed attempt restarts from the previous completed-team count. Never count a pickup twice, count an empty turn, award a win at the fifth pickup or exceed 15. Keep stars and progress stable through Replay and Back.
6. Internally compare rope available with the current leg. If insufficient, run out at the correct point, including zero at the next departure. If there is excess after accounting for the final return, trigger the sag sequence on that final side. An exact return at zero with all five friends completes the mission. Never produce a negative display or a false success.

## 8. Wrong answer, hint and retry | pages 16–17

Keep the feedback contextual. The learner should see why the rope failed, receive one helpful clue and try again on the same map.

- **Short** — stop before the destination. Sagar says “Oh no! There’s no rope left!” Label **Rope too short**.
- **Long** — side view of the rope visibly sagging under Sagar, followed by his fall. Sagar says “Oh no! The rope is too long. It sags!” Label **Rope left over**. Never display the size of the excess.
- **Recovery** — show the boat and a rescuer helping Sagar. “Phew! Thank you! Let’s fix that rope.” Return to the same island picture with a single targeted hint. Keep missing lengths masked. Highlight only the relevant feature, without showing a solution.
- **Try Again** — allow a fresh entry and preserve the attempt count. Offer **Skip to the last side** on retries only. Once a new rope has been loaded, simulate the earlier edges with the same rules and masking. Stop at any earlier shortage. Otherwise position Sagar and the mini-map correctly before the last FIRE. Do not bypass validation, repeat rescued friends, auto-win or charge an extra attempt.

### Exact hint copy and derived QA examples

Use these numbers as test inputs, never as text shown to the student. Infer likely mistakes from the active mission, submitted value and any useful interaction evidence. Compute patterns from mission data. If evidence conflicts or the answer has no clear match, give a neutral tracing clue instead of asserting a specific mistake.

| Likely mistake | Example submission in km | Hint on the map |
|---|---|---|
| Included dotted join | M1 63, M2 70 | “You counted the dotted line. Is it on the outside?” |
| Omitted final return | M1 38, M2 48, M3 55 | “You forgot the last rope back to Base!” |
| Omitted both missing sides | M2 43, M3 64 | “Two sides have no number. Find them first.” |
| M1 missing end | M1 49 | “One side has no number. Do the two ends of the top bar match?” |
| M2 right span | M2 57 | “Look at the right side. The whole side is 16 km. Which part is missing?” |
| M2 top span | M2 50 | “The top of a rectangle matches the bottom. Did you add it?” |
| M3 step down | M3 71 | “All the steps down add up to 17 km. Which step is missing?” |
| M3 step across | M3 69 | “All the steps across add up to 21 km. Which step is missing?” |

A suitable fallback is “Start at Base. Trace every outside side until you get back to Base.” Keep one hint visible at a time. Count a valid Load Rope submission once per attempt. On the win screen show stars and the actual reason, e.g. “Solved on the first try!” or “Solved on the second try!” For later attempts give encouraging, accurate feedback. Record each mission award once. The maximum total is 9.

## 9. Ending, recap and voices | pages 18–19

- **Ending A** — show Sagar and all 15 friends clearly, the lighthouse behind them and no foreground obstruction. All say “Hooray!” Sagar says “We did it! Everyone is safe.” Animate the counter finishing at **15 / 15 safe** without adding a second rescue. Wait for Next.
- **Ending B** — keep the group closer together in the existing sunset composition. Pull back slowly to reveal the whole island. Sweep the lighthouse beam across the water. Pilot says “All 15 home before dark. Thank you, Lighthouse!” Wait for Next.
- **What you learnt** — show one solved shape at a time, in mission order and the same orientation. Place its lesson underneath. Use Next to continue. Retain the 15 / 15 safe state.

| Shape and result | Lesson |
|---|---|
| T-shape · 54 km | “Perimeter is the total length all the way around the outside of a shape.” |
| Rectangle with triangle · 64 km | “In a joined shape, skip the lines inside.” |
| Steps · 76 km | “If a side has no number, use the other sides to find it.” |

Then show total stars **out of 9**, **Play Again** and **Home**. Play Again starts a clean run. Home returns to the original title. Preserve sound, motion preferences and story-viewed status.

**Voice audit.** Check the actual assets against all quoted lines. Page 19 flags the narrator’s lines in scenes 1–11, the pilot’s scene 4 call, Sagar’s perimeter and dotted-line explanations, his first two map cues in all three missions, the M1 missing-side question, the empty-island call and his two mission-link lines for recording. Keep existing matching clips. For any missing clip, wire a stable cue ID, display the exact caption with a readable fallback duration and record speaker, line, scene and intended asset path in the handoff. Never claim missing audio is recorded. Keep effects below speech. Cancel stale speech, delayed callbacks, camera tweens and input listeners on state exit. Pause and resume voice, motion and input together.

## 10. Verification and delivery | all pages, especially page 19

Run the project’s available checks and build. Use Playwright or the existing browser test setup to exercise the **actual app**. Inspect screenshots and moving sequences. Automated checks alone cannot establish whether Sagar is hidden or a child can follow a highlight. Fix defects, rerun the failed scenario and repeat the complete normal journey after changes.

| Check | Required evidence |
|---|---|
| Real entry and navigation | Start at title with fresh state. Exercise first play, Watch story, Next, Back, Replay, Skip, pause, resume, muted playback, reduced motion, rapid taps and idle waits. Confirm S04 advances once and learner-controlled scenes wait. |
| Teaching sequence | Capture three rope outcomes and all four worked-example states. Verify the six outside edges, the excluded join, 18 km and exact wording. No scored attempt here. |
| All three missions | Inspect each Help sequence, top view, tracing, final shape and question. Count 15 distinct friends and 5 empty-island visits across all missions. Assert the correct dot types, vertex alignment, slants, missing edges, units, weather changes and same-map continuity. |
| Perfect run | Submit **54**, **64**, **76** respectively. Perform **8**, **7**, **8** separate FIRE actions. Verify 23 edge traversals, 5 → 10 → 15 safe, the win equations and 9 / 9 stars. The first masked balance occurs on edges **7**, **5**, **3** respectively. |
| Wrong answers | Run every sample in the hint table. Also test one short and one long by 1 km in each mission, an early shortage such as 1 km, a zero balance at an intermediate vertex, Clear, Erase and double taps. Verify boat recovery, masks and the appropriate hint. For exact runs, the last visible pre-mask balances are 21, 37 and 51 km respectively. |
| Retry and score | Compare full retry with Skip to the last side using the same input, including an early shortage. Solve on attempts 1, 2 and 3 across the three missions for **6 / 9**. Test a fourth attempt still awards 1 star. Check no duplicate pickups, sounds or credits. |
| Layout and motion | Inspect at 1366 × 768, 1920 × 1080, 1024 × 768, 844 × 390, 390 × 844 and 360 × 640 CSS pixels. Rotate during a question. Check full Load Rope visibility, readable labels, no clipping, no obscured character, no stale hit areas, no overlap or answer leakage. Inspect mid-animation frames as well as final states. |
| Ending and reset | Verify both ending beats, the three separate lessons, final total, Play Again and Home. Check for new console errors, missing assets, duplicate listeners or runaway animation loops after replay. |

**Final learning review.** Check whether the experience gives a student enough information to explain how many friends jumped, why they are stranded, why exact length matters, how to follow the outside route back to Base and how each unknown is found. Distinguish a design review from an observed student test. Do not claim a learner trial unless one actually took place.

**Return a concise implementation report** with changed files, PDF page and scene coverage, actual tests run and outcomes, screenshots or evidence paths for the major states on wide and narrow screens, the page 11 measurement correction, any voice assets still needed and any unverified behaviour. Use “verified”, “implemented but unverified” and “blocked” accurately. If a tool or asset is missing, finish all independent work and identify the exact remaining limitation. Do not mark the task complete on the strength of a plan, source edits or a passing build alone.
