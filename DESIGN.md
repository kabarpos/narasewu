---
name: Nara
description: Clinical blueprint — a monochromatic proof surface for an access-proven application kit.
colors:
  canvas: "#f5f5f5"
  paper: "#ffffff"
  surface-soft: "#fafafa"
  ink: "#0a0a0a"
  ink-soft: "#171717"
  mid-gray: "#666666"
  faint-gray: "#6f6f6f"
  hairline: "#e5e5e5"
  hairline-strong: "#d4d4d4"
  ember: "#e7000b"
  ember-bright: "#ff7070"
  terminal-bar: "#171717"
typography:
  display:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "3rem"
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: "-0.045em"
  heading:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 600
    lineHeight: 1.12
    letterSpacing: "-0.045em"
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.6
  label-mono:
    fontFamily: "'JetBrains Mono', ui-monospace, monospace"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.08em"
rounded:
  interactive: "18px"
  card: "24px"
  pill: "999px"
spacing:
  base: "4px"
  element-gap: "8px"
  card-padding: "20px 24px"
  section-gap: "clamp(76px, 7.5vw, 100px)"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.interactive}"
    padding: "0 22px"
    height: "54px"
  button-primary-hover:
    backgroundColor: "{colors.ink-soft}"
    textColor: "{colors.paper}"
  button-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.interactive}"
    padding: "0 22px"
    height: "54px"
  input:
    backgroundColor: "{colors.surface-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.interactive}"
    padding: "0 14px"
    height: "44px"
  card:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "20px 24px"
---

# Design System: Nara

## Overview

**Creative North Star: "The Clinical Blueprint"**

Nara's interface is a monochromatic proof surface: pure neutral ground, hairline borders, and one black filled action carrying every primary decision. Color is withheld so the mechanism can be seen — the doctor demo, the settings forms, and the access tables read as instruments, not marketing. The system is pinned to the Refero "Ui" (shadcn/ui) world: canvas, soft, and paper surfaces stacked without chromatic interruption, with Ember red reserved exclusively for destructive and error states.

Dark mode inverts the same neutral ladder (canvas #0a0a0a, surface #171717, hairlines #262626) rather than introducing a second palette; the ink terminal surfaces stay black in both themes.

**Key Characteristics:**

- Achromatic by rule: neutrals plus one reserved error red, nothing else chromatic.
- Hairline borders on every card and container; shadow never substitutes for the border.
- Geist at weight 600 with tight tracking carries every display moment; JetBrains Mono appears only for code, keys, and measured labels.
- Interactive elements are 18px-radius pills; containers are 24px cards. No other radius earns its place outside diagrams and avatars.

## Colors

A frosted-paper neutral ladder with a single reserved signal color.

### Primary

- **Ink** (#0a0a0a): primary text, headings, and the filled-button background. The dark inversion on paper is the only primary-action treatment.
- **Ember** (#e7000b): destructive and error states only — danger text, deletion-line backgrounds, principle strikethroughs. Never branding, never decoration.

### Neutral

- **Canvas** (#f5f5f5): page background and muted fills.
- **Paper** (#ffffff): card surfaces, popovers, secondary-button fills.
- **Surface Soft** (#fafafa): sidebar/subtle card variants and resting input fills.
- **Ink Soft** (#171717): raised dark surfaces, terminal bars, hover depth on filled buttons.
- **Mid Gray** (#666666): muted body text and helper labels. Darkened from the reference #737373 so normal text passes WCAG AA (4.5:1) on Canvas as well as Paper.
- **Faint Gray** (#6f6f6f): meta labels and hints that still carry meaning; also AA-checked on Canvas.
- **Hairline** (#e5e5e5) / **Hairline Strong** (#d4d4d4): card edges, input outlines, dividers.
- **Ember Bright** (#ff7070): error text on ink/dark surfaces, where #e7000b would fail contrast.

### Named Rules

**The One Voice Rule.** Ink on Paper (#0a0a0a on #ffffff) is the only primary-action treatment; buttons invert, they never tint.

**The Ember Rule.** #e7000b appears only where something can be wrong or destroyed. If red marks a good state, it is a defect.

## Typography

**Display / Body Font:** Geist (self-hosted variable font, weights 400–700 from two subset files in `public/fonts/`).
**Label-Mono Font:** JetBrains Mono, reserved for code, setting keys, and measured labels — never as a "technical" costume for prose.

### Hierarchy

- **Display** (600, 3rem, 1.05, -0.045em): hero headlines — one per page, tightened until it reads engineered rather than editorial.
- **Heading** (600, 2.5rem, 1.12, -0.045em): section titles on the landing and page titles in the app shell.
- **Title** (600, 1.25–1.75rem, 1.2): card and panel headings, form headings.
- **Body** (400, 1rem, 1.6): interface text; ledes at 1.125rem with `text-wrap: pretty`.
- **Label** (600, 0.8125rem): form labels, nav links.
- **Label-Mono** (600, 0.6875rem, 0.08em, uppercase): eyebrow-free measured labels — file paths, keys, counts, statuses.

## Layout

- Landing container maxes at 1160px with 32px inline padding (20px under 640px); app pages share a 1100px inner column; the header frame caps at 1112px.
- Section rhythm on the landing is `clamp(76px, 7.5vw, 100px)`; app pages use 36–48px page padding with a 96–120px bottom reserve for the sticky action bar.
- Density is compact: 4px base unit, 8px element gaps, 20–24px card padding. More space sits above a heading than below it.
- Breakpoints in use: 1080px, 900px, 760px, 640px, 380px (landing); 760px (settings fields stack), 640px (page padding).
- The app-page backdrop is a hairline blueprint grid masked toward the top — part of the pinned world, kept at 5% opacity so it never competes with content.

## Elevation & Depth

Layering comes from the three-tone surface stack (Canvas → Soft → Paper) plus hairlines; shadows stay barely perceptible and always neutral.

**Shadow Vocabulary:**

- Card (resting): `0 1px 2px rgba(10,10,10,0.04), 0 1px 3px rgba(10,10,10,0.06)` — pairs with the 1px hairline border, never replaces it.
- Lift (hero window, closing panel): `0 24px 48px -24px rgba(10,10,10,0.25)`.
- Soft (Tailwind `shadow-soft`): `0 1px 2px rgba(10,10,10,0.04), 0 4px 16px -4px rgba(10,10,10,0.08)`.

## Shapes

- **Interactive 18px:** buttons, inputs, selects, textareas, nav links, icon buttons, alerts, badges — perfect pill geometry at control heights.
- **Card 24px:** feature stories, workflow canvases, settings groups, windows, closing panel.
- **Pill 999px:** avatars and the copy-chip inside the clone command.
- Diagram internals (workflow mini-cards, chips, folders) keep small radii (6–16px); they are drawings, not controls.
- Every container keeps its 1px hairline (`--nara-line` or `--nara-line-strong`); square corners are not part of the system.

## Components

**Primary Button — black inversion.** Ink fill, paper text, 18px radius, 44–54px tall; hover lifts one step to Ink Soft with a 1px upward shift where the surface allows. Disabled reduces opacity, never grays to a new hue.
**Secondary Button — paper with hairline.** Paper fill, 1px Hairline Strong border, ink text; hover darkens the border to Ink.
**Clone Command (signature).** Ink terminal pill in mono with a `Copy` chip; hovering inverts the chip to paper-on-ink. The primary action of the landing.
**Inputs — soft fill.** Surface Soft fill, 1px hairline, 18px radius; focus turns the border Ink (ring token). File fields show a 56px preview tile, the native file input, and the stored path as status text.
**Cards — paper on canvas.** Paper fill, 24px radius, hairline border, resting shadow above; group headers carry an Internal badge in mono when a section mixes public and internal settings.
**Navigation — floating hairline frame.** Translucent paper with backdrop blur inside a 1px hairline frame (18px radius); brand left (settings logo, light/dark aware), links center, theme toggle and ink CTA right.
**Terminal Window (signature).** Ink surface, Ink Soft bar, hairline dividers, monochrome code tokens (white keywords/functions, gray strings/comments, Ember only for deletion lines). The doctor demo lives here.
**Settings Action Bar.** Sticky paper bar, 24px radius, status text left, ink Save button right.

## Do's and Don'ts

### Do:

- **Do** use Ink #0a0a0a on Paper #ffffff for every filled primary action — the dark inversion is the only primary treatment.
- **Do** keep 18px radius on buttons, inputs, and badges and 24px on cards; let the hairline border define every container.
- **Do** set display headlines in Geist 600 with -0.045em tracking at up to 3rem.
- **Do** reserve #e7000b exclusively for destructive and error states, and pair it with text that names the problem and the recovery.
- **Do** check muted text against Canvas, not only Paper: Mid Gray #666666 passes AA on both (5.3:1 / 5.7:1).

### Don't:

- **Don't** introduce chromatic brand colors beyond Ember — the monochromatic palette is the system.
- **Don't** use border radii other than 18px (interactive) and 24px (containers) for controls and cards; avoid square corners.
- **Don't** drop the 1px hairline on a card and let shadow alone define it.
- **Don't** add kickers or eyebrows above headings, gradient text, glass decoration, or one-sided accent bars on rounded boxes.
- **Don't** set meaningful small text in Faint Gray on Ink surfaces without checking contrast (dark faint is #8a8a8a for this reason).
