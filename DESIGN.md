---
name: Murmur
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
typography:
  display:
    fontFamily: "Murmur Sans, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 700
    lineHeight: 1.12
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Murmur Sans, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 700
    lineHeight: 1.5
  title:
    fontFamily: "Murmur Sans, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 650
    lineHeight: 1.5
  body:
    fontFamily: "Murmur Sans, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Murmur Sans, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 550
    lineHeight: 1.3
  caption:
    fontFamily: "Murmur Sans, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  code:
    fontFamily: "Murmur Mono, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  agent-small: "3px"
  agent: "5px"
  control: "6px"
  float: "8px"
  segment: "9px"
  composer: "10px"
  dialog: "12px"
  person: "50%"
spacing:
  xs: "4px"
  sm: "8px"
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
    size: "28px"
  agent-badge:
    backgroundColor: "{colors.spot-blue}"
    textColor: "#ffffff"
    rounded: "{rounded.agent}"
    size: "28px"
  segment:
    backgroundColor: "{colors.tint}"
    rounded: "{rounded.segment}"
    padding: "3px"
  rail:
    backgroundColor: "{colors.shell}"
    textColor: "{colors.shell-ink}"
    width: "240px"
  composer:
    backgroundColor: "{colors.raise}"
    rounded: "{rounded.composer}"
    padding: "10px"
  dialog:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.dialog}"
    width: "520px"
---

# Design System: Murmur

## Overview

**Creative North Star: "Overprint"**

Murmur looks like a two-ink stencil print. The paper is cool white, the shell is one deep green, and the bright colors belong to people. Each person in a room gets one flat ink. Their agents print in the same ink, so one look at a color says whose work it is.

When two inks meet, they mix, and that means something. A task in review shows the owner's disc overlapped by the reviewer's disc. When the task is done, the two discs line up into one mixed ink with a check on it.

The rest stays quiet. This is a tool people keep open beside an editor for hours, so the layout is dense, the type is highly legible, and the surfaces are plain. Light and dark follow the system; there is no switch in the app.

**Key Characteristics:**
- One green for the shell and for actions, eight spot inks for people.
- People are discs. Agents are rounded squares in their owner's ink.
- Shared work prints the mixed ink.
- Flat color fields, with no gradients and no glow. Only things that float have a shadow.
- One type family, and its mono only for code, paths and addresses.

## Colors

A cool, slightly green neutral set, one deep green, and eight saturated flat inks. Most neutrals and actions have a light and a dark value. The stylesheet pairs them with `light-dark()`; here the dark value has the `-dark` suffix.

### Primary
- **Green Ink** (green-ink): primary buttons, links, focus rings, the selected tab line, checkboxes and the text cursor. In dark it becomes a pale mint with dark text on it.
- **Shell Green** (shell, shell-raised): the side rail and the text block on the home screen. In dark it goes deeper instead of turning mint. Text on it is shell-ink; quieter text and the invite button's border are shell-dim.

### Secondary
- **The eight spot inks** (spot-blue, spot-pink, spot-yellow, spot-teal, spot-orange, spot-violet, spot-red, spot-lime): given to people in this order, taking the first one nobody in the room has. A ninth person repeats an ink. They are the same in light and dark. An unknown ink falls back to grey (#6f7d76).

Letters on an ink are white or near-black (#10130f), whichever contrasts more. With the current set, blue, violet and red take white; the other five take near-black.

### Neutral
- **Stock** (stock): the page and the work pane.
- **Sheet** (sheet): the conversation, the home form, open code and dialogs.
- **Raise** (raise): controls, fields, menus and the composer. Same white as Sheet in light, one step lighter than it in dark.
- **Tint** (tint): hover, the segmented control's track, inline code and the task count.
- **Ink** (ink) and **Second Ink** (ink-2): main text, and help, times, placeholders and finished titles.
- **Rule** (rule) and **Edge** (edge): rule separates rows and panes; edge outlines controls and floating boxes.

### Status
- **Warn** (warn, warn-bg): a task that needs a person, a lost connection, an agent's problem, and the full-access warning.
- **Danger** (danger, danger-deep): form errors, destructive buttons and error toasts. Destructive buttons and error toasts use the same red in both themes; only error text changes.

### Named Rules
**The Ink Belongs To People Rule.** A spot ink in the working room means a person or something they or their agents did. Exceptions in the build: spot-yellow also marks the word "Lead", focus rings on the rail and selected text, and the home print uses blue, pink and yellow as decoration.

**The Mixed Ink Rule.** Overlapping inks multiply in light and screen in dark, so the shared area is darker on white and brighter on black. The home print is the exception: it keeps light paper and multiplies in both themes.

**The Words Too Rule.** Color is never the only sign. A task also has a state word and a line that names who is on it, a badge has letters, and an edited file has a name tag.

## Typography

**Body Font:** Murmur Sans (with system-ui, sans-serif). This is Atkinson Hyperlegible Next, bundled under a local name.
**Label/Mono Font:** Murmur Mono (with ui-monospace, monospace)

**Character:** Plain, open letterforms made for legibility, with a slashed zero. One family does headings, labels and body. Weight separates them more than size does.

### Hierarchy
- **Display** (700, 34px, 1.12): the home headline only. Its tracking is slightly tight.
- **Headline** (700, 19px): dialog titles. The room name on the rail is the same idea at 18px.
- **Title** (650, 15px): names in the conversation and on the rail, and section heads in dialogs. Task titles use 600, and drop to 500 in second ink when done.
- **Body** (400, 15px, 1.5): messages, up to 72ch wide, and fields. The composer and the home intro use 16px.
- **Label** (550, 14px, 1.3): buttons and field labels. The two wide home buttons use 16px.
- **Caption** (400, 13px, 1.45): help, task sublines, steps and notes. The smallest text is 12px: the count, name tags and "Lead". Letters inside the smallest badge are 10px, beside the full name.
- **Code** (400, 13px, 1.6): the file viewer. Inline code and paths are set at 0.9em of the text around them.

### Named Rules
**The Mono Means Code Rule.** Mono is only for code, paths and addresses. Times, counts and numbers use the sans, with tabular figures where they line up.

**The Sentence Case Rule.** Labels are plain words in sentence case. Nothing is set in small tracked capitals.

## Layout

The room is three panes: the rail (240px), the conversation (takes the rest) and the work pane (34vw, from 340px to 520px). A drag handle resizes the work pane, by pointer or with the left and right arrow keys, and the width is remembered. A dragged pane can go down to 320px. Each pane scrolls on its own; the window never does.

Home is two columns, 5 to 7: the print and headline on the left (at least 340px), and the form on the right, at most 420px wide and centered.

The app window cannot be smaller than 900 by 600. At 1080px and below, the rail is 208px, the work pane 330px, side padding tightens and task numbers hide. There is also a rule at 760px that stacks the panes and hides the home print. The app window cannot get that narrow.

Spacing is tight and mostly even. Gaps inside a control are 8px, between a badge and its text 9 to 12px, between messages 18px, and 6px between messages from the same sender. Pane padding is 16 to 24px, and dialogs use 22px. These are written as plain values, not as tokens.

Conversation text lines up on one edge: a 28px badge column and a 12px gap. Notes, steps and problems are indented 40px to the same edge.

## Elevation & Depth

Flat. Depth comes from three surface tones (stock, sheet, raise), one-pixel rules and the solid green rail. A shadow means the thing floats over the page.

### Shadow Vocabulary
- **Jump** (`box-shadow: 0 4px 14px rgb(0 0 0 / .16)`): the "New messages" button.
- **Menu** (`box-shadow: 0 8px 24px rgb(0 0 0 / .16)`): the mention list.
- **Toast** (`box-shadow: 0 8px 28px rgb(0 0 0 / .28)`): short messages at the bottom of the window.
- **Dialog** (`box-shadow: 0 24px 64px rgb(0 0 0 / .28)`): dialogs, over a green-black backdrop (`rgb(10 30 23 / .45)`) with no blur.

### Named Rules
**The Only Floating Things Cast Shadows Rule.** Rows, fields, buttons, the composer and the panes have none.

## Shapes

Shape carries meaning. A circle is a person. A rounded square is an agent (5px corners at 28px and 24px, 3px at 16px). The home print repeats this at poster size: one disc and two rounded squares.

Task marks are the exception. They are always discs, even when an agent owns the task, because the mark shows whose ink is on the work.

Controls have 6px corners. Bigger containers are rounder: 8px for menus, toasts and inset forms, 9px for the segmented control, 10px for the composer, 12px for dialogs. Rows, tabs and the progress strip are square.

Lines are 1px. The selected tab has a 3px line. A dashed line means not there yet: an unowned task, or an agent source that still needs setup.

Icons are one drawn set: a 16px grid, 1.5px strokes, round ends, in the text color. The check on a finished task is heavier (2.25px).

## Components

### Buttons
Plain and compact.
- **Shape:** softly rounded (6px), at least 34px tall. The two main home buttons and the folder picker are 44px.
- **Default:** Raise with an Edge border.
- **Primary:** solid Green Ink. Send, Start room, Add agent, Save, and the confirming button in a dialog.
- **Danger:** solid red, for confirming a removal. Leaving a room uses the normal primary button.
- **Quiet:** no border or fill, in second ink. For removing and leaving.
- **Link:** underlined Green Ink; the underline thickens on hover.
- **Hover / Focus:** the fill moves to Tint and the border to second ink, over 0.15s. Keyboard focus is a 2px Green Ink outline, 2px away; on the rail it is yellow.
- **Disabled:** half opacity. While work runs, the button is disabled and its label says so ("Joining…").

### Badges
A badge is a flat disc or rounded square of ink with bold letters: one letter for a person, two for an agent, so Claude and Codex differ in the same ink. 28px in the conversation and for people on the rail, 24px for agents on the rail, 16px on a line of steps.

### The Task Mark
The signature piece: a 28px disc in a 44px space. Moves take 0.45s and ease out.
- **Up next:** a dashed empty circle, or the owner's disc at 35% if someone has it.
- **Working:** the owner's solid disc.
- **In review:** the owner's disc moves left, the reviewer's slides in from the right, and the overlap prints mixed. With no reviewer yet, only the owner's shows.
- **Done:** both discs line up into one mixed ink with a check, in white or near-black, whichever reads better. When both agents have the same owner, the ink mixes with itself. With no reviewer, it stays the owner's plain ink.
- **Needs you:** a 2px Warn ring around the disc, with the state and the reason in Warn.

### The Job Strip
One 10px bar at the top of Tasks, one piece per task, in the owner's ink. Done is solid, in review 75%, working 45%, up next an outline, and needs you is Warn. The count is written above it.

### Task Rows
Full-width rows between rules, not cards: mark, title and subline, state word, number. Hover is Tint. A click opens the details and actions in place.

### Conversation
Messages have no bubbles. A badge, a name and a time start a run; later messages from the same sender drop them. An agent's steps fold into one quiet line that opens. Room notes are captions. An agent's problem is a Warn box.

### Inputs / Fields
- **Style:** Raise with an Edge border, 6px corners, at least 36px tall. The label sits above, and help sits below in second ink.
- **Focus:** Green Ink border and a 2px outline that touches the field.
- **Error:** a red sentence near the button. The field itself does not turn red.
- **Composer:** one 10px-cornered box holding the text, the Team task / Message switch and Send. The whole box shows focus.

### Segmented Control
A Tint track with 3px padding. The selected part is Raise with an Edge border. Used for Start / Join on home and Team task / Message in the composer. Arrow keys move it.

### Navigation
- **Rail:** solid Shell Green, with the room name and invite button on top, people with their agents under them, and settings and leave at the bottom. Hover and the watched agent use the lighter shell. An agent's settings appear on hover or focus; Stop is always visible while your agent works.
- **Tabs:** Tasks and Files, with a 3px Green Ink line under the open one.

### Dialogs
Sheet, Edge border, 12px corners, 520px wide or 420px for a question. The title and close button are on top, the buttons at bottom right with the main one last. Agent sources are a two-column pick list; the chosen one has a Tint fill and a double Green Ink edge.

### Files
An open file sits on Sheet with quiet line numbers. Lines someone just changed fill with their agent's ink at 28%, hold for 1.2s and fade over 1.6s. In the tree, an edited file carries a name tag in that ink for 8 seconds. Syntax colors have their own light and dark set and are not people's inks.

### Motion
Short and tied to a change. Controls take 0.15s, toasts 0.18s, the strip 0.25s, and task marks 0.45s. The home print slides into register once, over 0.9s. With reduced motion on, all animations and transitions are off, and following an edit jumps instead of scrolling smoothly.

## Do's and Don'ts

### Do:
- **Do** give an agent its owner's ink, never one of its own.
- **Do** keep people round and agents square wherever a badge appears.
- **Do** let the browser mix overlapping inks: multiply in light, screen in dark. Use the matching math only to pick the check's color.
- **Do** pick white or near-black letters by contrast for each ink.
- **Do** write the state in words beside every mark.
- **Do** set both a light and a dark value for each new surface or text color.
- **Do** check new screens at 900 by 600.

### Don't:
- **Don't** use a spot ink for a new button, state or decoration in the room. The yellow on the rail and on selected text is the existing exception.
- **Don't** add gradients or glow. The fields are flat.
- **Don't** put a shadow on something that does not float.
- **Don't** use mono for labels, times or numbers.
- **Don't** put tasks or messages in cards. They are rows.
- **Don't** use Warn for decoration. It means a person should look.
