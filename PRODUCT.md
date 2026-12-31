# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary: a developer building their own application from the Nara source, typically with an AI coding agent at their side (confirmed in interview; README: "Let AI write your features. Nara proves who can reach every route and hear every event, before it ships."). Secondary (inferred): team members who inherit and evolve the application the developer built.

## Product Purpose

Nara is a TypeScript application kit the user owns as source — Hono, Vue 3, SQLite, sign-in, roles, users, and an activity trail already built — so a developer can ship a production application by feature instead of assembling a starter from parts. Success means a feature ships with its access proven before release: every route declares who may reach it, every live event declares its audience.

## Positioning

"Types catch wrong code. Nara catches wrong access." (Confirmed in interview; README.) The server refuses to start while an `/api` route declares no access, the authorization matrix tests every route against anonymous, member, permission-holder, and administrator callers, and the realtime matrix proves each topic reaches only the people it names. Features meet only through their public `index.ts`; `nara doctor` refuses anything else.

## Operating Context

The developer clones the kit, runs `npm ci`, `npm run setup`, `npm run dev`, and builds features with `npm run nara -- make feature <name>`, usually through an AI agent that reads `AGENTS.md`. Production runs behind a reverse proxy (Caddy or nginx) with scheduled database backups (`docs/deployment.md`). Interface text is English.

## Capabilities and Constraints

- Locked stack: Node >= 22, Hono 5, Vue 3 + Vite, SQLite via better-sqlite3 with raw SQL, Zod, Vitest, Tailwind 4. No custom runtime between the user and the code.
- Feature architecture is enforced by deterministic tooling: `npm run check` (types, tests, `nara doctor`) gates Feature boundaries, browser/server separation, route guards, declared refusal codes, SQL ownership, and official Feature lineage.
- Site settings are runtime-editable (`/api/settings`): branding (light/dark logo uploads, favicon, OG image), appearance (theme mode), contact, SEO, email sender, session security. Public settings are readable without a session; internal ones stay server-side.
- Undecided (inferred absence): whether `appearance.primary_color` is consumed by the shell yet — it is stored, public, and editable in the settings page.

## Brand Commitments

- Name: Nara. Wordmark `nara.` in the site header. Logo is set per site in Settings (separate light-mode and dark-mode uploads, stored on the site, never external links).
- Voice: direct and proof-oriented; claims name the mechanism that enforces them. No invented customers, pricing, or benchmarks anywhere in product copy.
- Binding visual reference (user-pinned for the redesign): the Refero Styles "Ui" system — shadcn/ui's monochromatic design system (Canvas #f5f5f5, Paper #ffffff, Ink #0a0a0a, Hairline #e5e5e5, Geist typography, 18px interactive / 24px card radii, #e7000b reserved for destructive states). Recorded as a commitment; composition decisions for each surface still follow the surface brief.

## Evidence on Hand

- `README.md` — positioning, quick start, screenshots `docs/screenshots/users-light.webp` and `users-dark.webp`.
- `docs/cli.md`, `docs/auth.md`, `docs/deployment.md`, `docs/database-lifecycle.md` — verified behavior documentation.
- `CHANGELOG.md` — release history. `public/nara.png`, `public/landing/` — brand and landing assets.
- Absent and not to be fabricated: testimonials, customer logos, pricing, benchmarks, deployment counts.

## Product Principles

1. Prove access before shipping: every route and event declares its audience.
2. Own the source: the user gets working code, not a hosted service or a runtime between them and their application.
3. Boundaries are enforced by tools, not by convention or prompts.
4. Decisions are made once, in the kit (stack, feature shape, contracts); the developer's effort goes to their own domain.
