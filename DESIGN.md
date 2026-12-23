---
name: Overprint
description: Flat spot inks on cool white stock. Ink belongs to people, and shared work prints the mixed ink.
colors:
  green-ink: "#12493a"
  green-ink-dark: "#8fdcbc"
  on-green: "#ffffff"
  on-green-dark: "#0b231b"
  green-hover: "#0b372b"
  green-hover-dark: "#aae8cd"
  shell: "#12493a"
  shell-dark: "#0c3529"
  shell-raised: "#1c5c4a"
  shell-raised-dark: "#154738"
  shell-ink: "#f0f8f4"
  shell-dim: "#b1d2c5"
  spot-blue: "#2f5fd0"
  spot-pink: "#ff5c9e"
  spot-yellow: "#ffc917"
  spot-teal: "#00a19b"
  spot-orange: "#ff7a2e"
  spot-violet: "#7b4bc9"
  spot-red: "#c92a22"
  spot-lime: "#8cc63e"
  stock: "#eef2f0"
  stock-dark: "#121715"
  sheet: "#ffffff"
  sheet-dark: "#1a211e"
  raise: "#ffffff"
  raise-dark: "#222b27"
  tint: "#e0ebe6"
  tint-dark: "#26352f"
  ink: "#17211c"
  ink-dark: "#e6eeea"
  ink-2: "#52605a"
  ink-2-dark: "#9fb0a8"
  rule: "#d5ddd9"
  rule-dark: "#303b36"
  edge: "#7a8982"
  edge-dark: "#70827a"
  warn: "#a33a08"
  warn-dark: "#ffa573"
  warn-bg: "#ffede2"
  warn-bg-dark: "#3a2216"
  danger: "#b3261e"
  danger-dark: "#ff9a8f"
  danger-deep: "#8f1c16"
  paper: "#e3ebe7"
  paper-dark: "#0c1110"
  print-stock-dark: "#d3ded8"
  letter-dark: "#10130f"
  ink-unknown: "#6f7d76"
  logo-stock: "#f4f6f5"
  logo-overlap: "#2f2280"
  syntax-keyword: "#a1246b"
  syntax-keyword-dark: "#ff9cc6"
  syntax-string: "#0b6b4f"
  syntax-string-dark: "#86dcb7"
  syntax-number: "#94480a"
  syntax-number-dark: "#ffb98a"
  syntax-title: "#234fb8"
  syntax-title-dark: "#a3bfff"
  syntax-type: "#6a3fb3"
  syntax-type-dark: "#cdb2ff"
typography:
  display:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 700
    lineHeight: 1.12
    letterSpacing: "-0.02em"
  count:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 750
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 750
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  tab:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "21px"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  person-name:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 700
    lineHeight: 1.25
  active-title:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.005em"
  spoken:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 550
    lineHeight: 1.42
  title:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 650
    lineHeight: 1.5
  body:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 550
    lineHeight: 1.3
  caption:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  tag:
    fontFamily: "Overprint Sans, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 700
    lineHeight: 1.42
  code:
    fontFamily: "Overprint Mono, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.65
rounded:
  mark: "2px"
  corner: "4px"
  tag: "5px"
  control: "8px"
  row: "9px"
  compact: "10px"
  segment: "11px"
  block: "12px"
  setup-row: "14px"
  plate: "16px"
  pane: "18px"
  dialog: "20px"
  agent: "22%"
  person: "50%"
spacing:
  xs: "4px"
  sm: "8px"
  pane-gap: "10px"
  md: "12px"
  lg: "18px"
  xl: "24px"
  xxl: "40px"
components:
  button:
    backgroundColor: "{colors.raise}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "5px 13px"
    height: "34px"
  button-hover:
    backgroundColor: "{colors.tint}"
  button-primary:
    backgroundColor: "{colors.green-ink}"
    textColor: "{colors.on-green}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "5px 13px"
    height: "34px"
  button-primary-hover:
    backgroundColor: "{colors.green-hover}"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
  button-danger-hover:
    backgroundColor: "{colors.danger-deep}"
  button-quiet:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.control}"
  input:
    backgroundColor: "{colors.raise}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "6px 10px"
    height: "36px"
  person-badge:
    backgroundColor: "{colors.spot-blue}"
    textColor: "#ffffff"
    rounded: "{rounded.person}"
    size: "36px"
  agent-badge:
    backgroundColor: "{colors.spot-blue}"
    textColor: "#ffffff"
    rounded: "{rounded.agent}"
    size: "36px"
  person-plate:
    backgroundColor: "{colors.spot-blue}"
    textColor: "#ffffff"
    rounded: "{rounded.plate}"
    padding: "10px 8px 8px"
  message-bubble:
    backgroundColor: "{colors.spot-blue}"
    textColor: "#ffffff"
    typography: "{typography.spoken}"
    rounded: "{rounded.plate}"
    padding: "10px 15px"
  segment:
    backgroundColor: "{colors.tint}"
    rounded: "{rounded.segment}"
    padding: "3px"
  rail:
    backgroundColor: "{colors.shell}"
    textColor: "{colors.shell-ink}"
    width: "256px"
  job-plate:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.count}"
    rounded: "{rounded.plate}"
    padding: "16px 18px 18px"
  setup-row:
    backgroundColor: "{colors.stock}"
    textColor: "{colors.ink}"
    rounded: "{rounded.setup-row}"
    padding: "9px 14px"
    height: "58px"
  composer:
    backgroundColor: "{colors.raise}"
    typography: "{typography.active-title}"
    rounded: "{rounded.pane}"
    padding: "12px"
  dialog:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.dialog}"
    width: "520px"
---

# Design System: Overprint

## Overview

**Creative North Star: "Overprint"**

Overprint looks like a two-ink stencil print. The paper is cool white, the shell is one deep green, and the bright colors belong to people. Each person in a room gets one flat ink, and in the room that ink covers area: a solid plate on the rail and solid message bubbles. Their agents print in the same ink, so one look at a color says whose work it is.

When two inks meet, they mix, and that means something. A task in review shows the owner's disc overlapped by the reviewer's disc. When the task is done, the two discs line up into one mixed ink with a check on it.

The rest stays quiet. This is a tool people keep open beside an editor for hours, so the type is highly legible and the surfaces are plain. Work in progress is large, and finished or waiting work is small. Light and dark follow the system until the person picks one with the switch.

**Key Characteristics:**
- One green for the shell and for actions, eight spot inks for people.
- People are discs. Agents are rounded squares in their owner's ink.
- People's words are printed solid in their ink. Agents' words are plain text.
- A square cursor in the owner's ink shows where an agent is typing.
- Shared work prints the mixed ink.
- Flat color fields, with no blends and no glow. Only things that float have a shadow.
- One type family, and its mono only for code, paths and addresses.

## Colors

A cool, slightly green neutral set, one deep green, and eight saturated flat inks. Most neutrals and actions have a light and a dark value. The stylesheet pairs them with `light-dark()`; here the dark value has the `-dark` suffix. The spot inks, the rail text and the logo have one value for both.

### Primary
- **Green Ink** (green-ink): primary buttons, links, focus rings, the selected tab line, checkboxes and the text cursor. In dark it becomes a pale mint with dark text on it.
- **Shell Green** (shell, shell-raised): the desk behind the room, with the rail on it, the text block on the home screen, and the job plate when every task is done. The raised value is for the invite button, the theme switch and hover. In dark it goes deeper instead of turning mint. Text on it is shell-ink; quieter text and the drag handle are shell-dim.

### Secondary
- **The eight spot inks** (spot-blue, spot-pink, spot-yellow, spot-teal, spot-orange, spot-violet, spot-red, spot-lime): given to people in this order, taking the first one nobody in the room has. A ninth person repeats an ink. They are the same in light and dark. An unknown ink falls back to grey (ink-unknown).

Letters on an ink are white or near-black (letter-dark), whichever contrasts more. With the current set, blue, violet and red take white; the other five take near-black.

### Neutral
- **Stock** (stock): the work pane, setup rows, the steps line and inset forms.
- **Sheet** (sheet): the conversation, the home form, open code and dialogs.
- **Paper** (paper): the job plate, code blocks and what an agent is writing. In dark it is darker than Stock. The home print has its own dark value (print-stock-dark), so it still looks like paper.
- **Raise** (raise): controls, fields, menus and the composer. Same white as Sheet in light, one step lighter than it in dark.
- **Tint** (tint): hover, a picked setup row, the segmented control's track, inline code and the task count.
- **Ink** (ink) and **Second Ink** (ink-2): main text, and help, times, placeholders and finished titles.
- **Rule** (rule) and **Edge** (edge): rule separates list rows and form parts; edge outlines controls and floating boxes.

### Status
- **Warn** (warn, warn-bg): a task that needs a person, a lost connection, an agent's problem, a setup step that failed, and the full-access warning.
- **Danger** (danger, danger-deep): form errors, destructive buttons and error toasts. Destructive buttons (danger) and error toasts (danger-deep) look the same in both themes; only error text changes.

### Code
Five syntax pairs (syntax-keyword, syntax-string, syntax-number, syntax-title, syntax-type) color the file viewer. They are not people's inks.

### Named Rules
**The Ink Belongs To People Rule.** A spot ink in the working room means a person or something they or their agents did. Exceptions in the build: yellow marks focus on the green shell and selected text, the empty Tasks tab repeats the home print, and a setup step that is running shows a blue and a pink disc.

**The Mixed Ink Rule.** Overlapping inks multiply in light and screen in dark, so the shared area is darker on white and brighter on black. The home print is the exception: it keeps light paper and multiplies in both themes. The logo draws its overlap as its own shape (logo-overlap), so it never depends on blending.

**The Words Too Rule.** Color is never the only sign. A task also has a state word and a line that names who is on it, a badge has letters, an edited file has a name tag, and a cursor in a file has a name flag.

## Typography

**Body Font:** Overprint Sans (with system-ui, sans-serif). This is Atkinson Hyperlegible Next, bundled under a local name.
**Label/Mono Font:** Overprint Mono (with ui-monospace, monospace)

**Character:** Plain, open letterforms made for legibility, with a slashed zero. One family does headings, labels and body. Weight separates them more than size does.

### Hierarchy
- **Display** (700, 34px, 1.12): the home headline, and the count when the whole job is done (at 750 weight).
- **Count** (750, 28px, 1.15): "1 of 6 done" on the job plate.
- **Headline** (750, 24px, 1.2): dialog titles and the room name on the rail.
- **Tab** (700, 21px): Tasks and Files.
- **Person Name** (700, 18px, 1.25): names on the plates of the rail.
- **Active Title** (700, 17px, 1.3): a task someone works on. The composer (400), headings inside messages, the welcome text and the wordmark use the same size.
- **Spoken** (550, 16px, 1.42): what people write in the conversation. Names in the conversation (700), wide buttons, Send, the home intro and section heads in dialogs also use 16px.
- **Title** (650, 15px): agent names on the rail. Titles of small tasks use 600, and drop to 500 in second ink when done.
- **Body** (400, 15px, 1.5): agents' messages, up to 72ch wide, and fields.
- **Label** (550, 14px, 1.3): buttons and field labels.
- **Caption** (400, 13px, 1.45): help, times, steps and notes. Task sublines are 13.5px.
- **Tag** (700, 12px): "Lead" and folder paths. Name tags on files are 12.5px.
- **Code** (400, 13px, 1.65): the file viewer. Code blocks are 13.5px. Inline code and paths are set at 0.9em of the text around them.

Large text has slightly tight tracking, from -0.02em at 28px and up to -0.005em at 17px. Both full-screen titles, in setup and in the empty conversation, use 30px.

### Named Rules
**The Mono Means Code Rule.** Mono is only for code, paths and addresses. Times, counts and numbers use the sans, with tabular figures where they line up.

**The Sentence Case Rule.** Labels are plain words in sentence case. Nothing is set in small tracked capitals.

## Layout

The room is a green desk with two sheets on it. The rail (256px) lies directly on the desk. The conversation (takes the rest) and the work pane (35vw, from 350px to 540px) are separate panes with 18px corners, 10px from the window edges and 10px from each other. The drag handle sits in the gap between them. It works by pointer or with the left and right arrow keys, and the width is remembered. A dragged pane can go down to 320px. Each pane scrolls on its own; the window never does.

Home is two columns, 5 to 7: the print and headline on the left (at least 340px), and the form on the right, at most 420px wide and centered. The setup wizard takes the form's place at up to 460px. The theme switch is in the top right corner.

The app window cannot be smaller than 900 by 600. At 1080px and below, the rail is 216px, the work pane 326px, badges, marks and side padding shrink, and the room name is 21px. There is also a rule at 760px that stacks the panes and hides the home print. The app window cannot get that narrow.

Gaps inside a control are 8px, between a badge and its text 10 to 12px, between messages 24px, and 8px between messages from the same sender. Plates on the rail are 8px apart and tasks 6px. The conversation has 26px of padding, the task list 12px, and dialogs 24px at the sides. These are written as plain values, not as tokens.

Conversation text lines up on one edge: a 36px badge column and a 12px gap. Notes, steps and problems are indented 48px to the same edge. In the compact layout these are 30px, 10px and 40px.

Main actions are 44px tall: the invite button, Send, Add agent, and the wide buttons on home and in setup. Rows for agents are 48px.

## Elevation & Depth

Flat. Depth comes from the green desk under the panes and from the surface tones (paper, stock, sheet, raise). A shadow means the thing floats over the page.

### Shadow Vocabulary
- **Jump** (`box-shadow: 0 4px 14px rgb(0 0 0 / .16)`): the "New messages" button.
- **Menu** (`box-shadow: 0 8px 24px rgb(0 0 0 / .16)`): the mention list.
- **Toast** (`box-shadow: 0 8px 28px rgb(0 0 0 / .28)`): short messages at the bottom of the window.
- **Dialog** (`box-shadow: 0 24px 64px rgb(0 0 0 / .28)`): dialogs, over a green-black backdrop (`rgb(10 30 23 / .45)`) with no blur.

### Named Rules
**The Only Floating Things Cast Shadows Rule.** Rows, plates, fields, buttons, the composer and the panes have none. A solid ring drawn with `box-shadow` (a picked setup row, a watched agent, the discs of a finished job) is a line, not a shadow.

## Shapes

Shape carries meaning. A circle is a person. A rounded square is an agent, with corners of 22% of its size, so it keeps its form at 20px and at 36px. The home print repeats this at poster size: one disc and two rounded squares.

Task marks and the discs of the job are the exception. They are always discs, even when an agent owns the task, because they show whose ink is on the work.

Bigger containers are rounder:
- **2 to 5px:** the cursor and the drag handle (2px), inline code (4px), and tags (5px).
- **8 to 11px:** controls, menu rows and toasts (8px), file rows (9px), the steps line and dialog buttons (10px), and segmented controls and agent rows (11px).
- **12 to 14px:** 44px buttons in the room, code blocks, the mention list and problem boxes (12px), and setup rows and inset forms (14px).
- **16 to 20px:** plates, bubbles and tasks (16px), panes and the composer (18px), and dialogs (20px).

A segmented control is 11px outside and 8px inside, with 3px between them, so the two curves run parallel. A person's first bubble has a 4px corner at the top left, toward their name. Tabs are square. Corners in the prints are set in container units (`cqw`, `cqh`), because the shapes grow with the picture.

Lines are 1px, and 1.5px around the composer and on dashed marks. The selected tab has a 3px line. A dashed line means not there yet: an unowned task, a setup step that has not started, Add agent, or an agent source that still needs setup.

Icons are one drawn set: a 16px grid, 1.5px strokes, round ends, in the text color. The check on a finished task is heavier (2.25px).

## Components

### Logo
A blue disc and a pink rounded square, printed over each other: a person and an agent. The overlap is the work they share. It sits on a light square with rounded corners and looks the same in both themes. The master is `desktop/icon.svg`; the page uses the copy `src/room/web/logo.svg`. The wordmark is "Overprint" at 17px and 750 weight, beside the logo at 34px.

### Buttons
Plain and compact.
- **Shape:** 8px corners, at least 34px tall. Main actions are 44px, with 12px corners in the room.
- **Default:** Raise with an Edge border.
- **Primary:** solid Green Ink. Send, Start room, Add agent, Save, and the confirming button in a dialog.
- **Danger:** solid red, for confirming a removal. Leaving a room uses the normal primary button.
- **Quiet:** no border or fill, in second ink. For removing, leaving and skipping.
- **Link:** underlined Green Ink; the underline thickens on hover.
- **Hover / Focus:** the fill moves to Tint and the border to second ink, over 0.15s. Keyboard focus is a 2px Green Ink outline, 2px away. It is yellow on the green shell, and the lettering color on a person's plate.
- **Disabled:** half opacity. While work runs, the button is disabled and its label says so ("Joining…").

### Theme Switch
Three icons in a segmented control: same as the system, light, dark. It is in the top right corner of home and at the bottom of the rail. The choice stays on this computer and is applied before the first paint.

### Badges
A badge is a flat disc or rounded square of ink with bold letters: one letter for a person, two for an agent, so Claude and Codex differ in the same ink. It is 36px in the conversation and in dialogs, 32px on the rail and 20px on a line of steps. On a person's plate the colors swap: the badge takes the lettering color and its letters take the ink.

### Person Plates
Each person on the rail is a solid plate of their ink with their agents on it. An agent row has its badge, name and one line: what it is doing, "Stopped", or its model. A click watches what the agent edits, and a watched agent has a 2px ring. "Lead" is a small tag in swapped colors. Settings appear on hover or focus; Stop is always visible while your agent works. Your own plate comes first and ends with Add agent.

### Conversation
- **People:** words are printed solid in the person's ink, in a bubble up to 56ch wide.
- **Agents:** plain text up to 72ch wide, with no bubble.
- **Runs:** a badge, a name and a time start a run; later messages from the same sender drop them.
- **Steps:** an agent's steps fold into one quiet line that opens.
- **Notes and problems:** room notes are captions. An agent's problem is a Warn box.
- **Empty:** a large title, one sentence and two buttons, until someone speaks.

### Live Typing
A signature piece. While an agent types, its text ends in a cursor: a block in its owner's ink, darkened a little in light and lightened in dark. The text is let out evenly, and the cursor blinks only when the agent pauses.
- **In the conversation:** the message grows in place, under "is typing".
- **Writing a file:** a slip shows the path on the owner's ink and the last six lines on Paper, under "is writing". A click opens the file and watches the agent.
- **In an open file:** the text appears at its place, and the cursor carries a flag with the agent's name.
- **On the rail:** the same cursor stands beside the name of each agent that works.

### The Job Plate
The top of Tasks: the count in large type, who leads, a Warn button when a task needs you, and a chain of discs.
- **Chain:** one disc per task, up to 46px, each overlapping the one before by 10px, so neighbours print mixed.
- **States:** up next is a dashed circle, working is a thin ring in the owner's ink, in review is a thicker ring, and done is solid. Needs you is a ring in Warn.
- **Finished:** the plate turns Shell Green, the count grows to 34px and the discs stamp in one after the other. The discs stop mixing there.

### Tasks
Rows of mark, title and subline, state word and number. A click opens the details and actions in place.
- **Up next and done:** small and plain, with a 28px mark.
- **Working and in review:** larger, with a 42px mark and a 17px title, on a field of the owner's ink at 13%.
- **Needs you:** the large size on Warn Field, with the state and the reason in Warn.

### The Task Mark
A disc in a 62px space. Moves take 0.45s and ease out.
- **Up next:** a dashed empty circle, or the owner's disc at 35% if someone has it.
- **Working:** the owner's solid disc.
- **In review:** the owner's disc moves left, the reviewer's slides in from the right, and the overlap prints mixed. With no reviewer yet, only the owner's shows.
- **Done:** both discs line up into one mixed ink with a check, in white or near-black, whichever reads better. When both agents have the same owner, the ink mixes with itself. With no reviewer, it stays the owner's plain ink.
- **Needs you:** a 3px Warn ring around the disc.

### Inputs / Fields
- **Style:** Raise with an Edge border, 8px corners, at least 36px tall. The label sits above, and help sits below in second ink.
- **Focus:** Green Ink border and a 2px outline that touches the field.
- **Error:** a red sentence near the button. The field itself does not turn red.
- **Composer:** one 18px-cornered box holding the text at 17px, the Team task / Message switch and Send. The whole box shows focus.

### Segmented Control
A Tint track with 3px padding. The selected part is Raise with an Edge border. Used for Start / Join on home, Team task / Message in the composer, the place of your friends in setup, and the theme. On the rail the track is raised shell and the selected part is shell-ink. Arrow keys move it.

### Setup Wizard
The first run, in place of the home form.
- **Pick:** your name, one row per source of agents, and where your friends are. A row is Stock with a checkbox, a name, one line of help and its state; a picked row is Tint with a 2px Green Ink ring.
- **Install:** one row per step. The mark is a dashed circle while it waits, a blue and a pink disc that slide across each other while it runs, a green disc with a check when done, and a Warn disc with a cross when it failed.
- **Failure:** a plain sentence says what to do, the original message is under Details, and Try again is on the row. The person can leave at any time; the work goes on.

### Navigation
- **Rail:** the room name and invite button on top, the plates of people under them, and agents and models, leave and the theme switch at the bottom.
- **Tabs:** Tasks and Files at 21px, with a 3px Green Ink line under the open one. Tasks carries the count of what is left.

### Dialogs
Sheet, Edge border, 20px corners, 520px wide or 420px for a question. The title and close button are on top, the buttons at bottom right with the main one last. Agent sources are a two-column pick list; the chosen one is solid Green Ink.

### Files
An open file sits on Sheet with quiet line numbers. While you watch an agent, a bar in its ink says so. Lines someone just changed fill with their agent's ink at 28%, hold for 1.2s and fade over 1.6s. In the tree, an edited file carries a name tag in that ink for 8 seconds.

### Motion
Short and tied to a change. Controls take 0.15s, toasts 0.18s, a new message 0.28s and task marks 0.45s. The job plate changes color over 0.5s, its discs fill over 0.7s, and at the end they stamp in over 0.6s, 70ms apart. The home print slides into register once, over 0.9s. Two things repeat: the cursor blinks every 1.1s, and the discs of a running setup step slide back and forth in 1.4s. With reduced motion on, all animations and transitions are off, typed text appears at once, and following an edit jumps instead of scrolling smoothly.

### The Launch Website
The website is a separate repository (`overprint_website`), with its own styles on the same inks, fonts and logo. `press.js` prints it: flat plates of ink that multiply on light stock (#F4F6F5), with slightly rough edges and paper grain. After the name, each section has one giant overprinted sign: & for working together, 1234 for the tasks, ? and ! for the check, = for the same files. Edges are always hard; nothing is soft, blurred or like watercolor. The film and the site share the press and the inks, but the site never replays scenes of the film.

## Do's and Don'ts

### Do:
- **Do** give an agent its owner's ink, never one of its own.
- **Do** keep people round and agents square wherever a badge appears.
- **Do** let the browser mix overlapping inks: multiply in light, screen in dark. Use the matching math only to pick the check's color.
- **Do** make work in progress larger than finished or waiting work.
- **Do** end text that is still being typed with the cursor in its owner's ink.
- **Do** pick white or near-black letters by contrast for each ink.
- **Do** write the state in words beside every mark.
- **Do** set both a light and a dark value for each new surface or text color.
- **Do** check new screens at 900 by 600, and in light and dark.

### Don't:
- **Don't** use a spot ink for a new button, state or decoration in the room. The exceptions are listed in the Ink Belongs To People Rule.
- **Don't** add blends or glow. The fields are flat. The rings in the job chain are drawn with a gradient that has a hard edge.
- **Don't** put a shadow on something that does not float.
- **Don't** use mono for labels, times or numbers.
- **Don't** put agents' messages or waiting tasks in boxes. Solid ink is for people's words, and tinted fields are for work in progress.
- **Don't** use Warn for decoration. It means a person should look.
