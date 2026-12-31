---
version: 1
slug: "src-app-pages-homepage-vue"
primary_target: "src/app/pages/HomePage.vue"
related_targets: ["src/app/layouts/SiteHeader.vue","src/features/settings/web/pages/SettingsPage.vue","src/features/auth/web/components/AuthPageFrame.vue","resources/palette.css"]
---

# Surface brief — whole-site redesign (landing leads)

Scope: whole site. Landing (`src/app/pages/HomePage.vue`) is the Persuade surface and leads; header, auth pages, and app pages (Operate) inherit the same world through shared tokens.
Mode: Persuade (landing) / Operate (app pages).
Audience: developer evaluating/adopting Nara, at a desk in daylight on a laptop (interview-confirmed).
Job: believe access is proven by mechanism, then clone or read the docs.
Proof: the animated `nara doctor` review window already on the landing — a real boundary violation caught live; authorization/realtime matrices named in README copy.
Constraints: preserve all product truth, copy claims, routes, and behavior; English interface text; light + dark both ship; settings-driven logos/favicons keep working.

## Direction contract

THESIS: A monochromatic proof surface — every claim is shown as the mechanism that enforces it. Refuses the category default of warm paper, green accent glow, and gradient starter-kit dressing.

OWN-WORLD: Refero "Ui" (shadcn/ui) system, pinned by the user: Canvas #f5f5f5, Paper #ffffff, Ink #0a0a0a, Ink Soft #171717, Mid Gray #737373, Hairline #e5e5e5, Geist 400/500/600/700 self-hosted, 18px radius on interactive elements, 24px on cards/containers, hairline-plus-soft stacked shadows, #e7000b reserved for destructive/error states only. Dark mode inverts the same neutral ladder (canvas #0a0a0a, surface #171717, hairline #262626, text #fafafa).

STORY: The developer lands, reads the one-line claim, watches the doctor demo catch a cross-feature import red-handed, and copies the clone command — belief formed by watching the mechanism, not by adjectives.

FIRST VIEWPORT: Centered Geist display headline (48px/600, tight tracking), one lede line, two pill actions (black-filled clone command, quiet docs link), stack row; below, the doctor review window as a full-width paper card with a black ink terminal inside, hairline border, 24px radius. Primary action sits in the first viewport center.

FORM: seed: none (pinned) — "pakai redesign total side by side dengan UXUI 100% seperti https://styles.refero.design/style/0fd67ec5-7e9c-4ca9-b368-5d9c7388477a". The pinned Refero system supplies palette, type, radii, and component geometry; composition follows the Persuade mode (prove, don't claim).

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

Open decisions: none blocking. `appearance.primary_color` remains a stored setting; the monochrome world does not consume it (recorded in PRODUCT.md as undecided).
