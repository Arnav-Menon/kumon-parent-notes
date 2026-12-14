# Design (v2: Crisp Chalk & Cobalt)

v2 (Dec 2026) replaces v1 below. It comes from a Stitch redesign: five HTML screens (Families, Calling, Reminders, Insights, Sign-in) plus a design-system note. The family page and log-a-call panel weren't in the mockups and were restyled to match.

## Idea

A calm, structured call ledger: chalk-white surfaces, 1px hairline borders, no heavy shadows, 6px corners. **Cobalt** is for actions. **Amber** means "time for a call" (14-29 days) and marks AI output. **Red** means overdue (30+ days) and error only. Numbers (phones, day counts, stats) use tabular mono.

## Tokens (in `web/src/styles.css`)

| Token | Hex | Use |
|---|---|---|
| bg | `#F8FAFC` | page |
| card | `#FFFFFF` | surfaces |
| line | `#C4C5D7` | borders, dividers |
| ink / ink-2 | `#1A1B23` / `#434655` | text / secondary text |
| primary / primary-2 | `#0037B0` / `#1D4ED8` | buttons, links, active tab, chart |
| secondary-container | `#DCE1FF` | selected group tab |
| accent-container | `#FFEDE3` | AI summary, requests, 14-29 day badge |
| error-container | `#FFDAD6` | 30+ day badge |
| success-container | `#E6F4EC` | recently talked badge |

Name and icon: **Touchbase**. The favicon (`web/public/favicon.svg`) is a white handset with a check on the cobalt square, also used as the top-bar mark; PNG sizes and `manifest.webmanifest` sit beside it for older browsers and phone home screens.

Type: **Plus Jakarta Sans** (headings), **Instrument Sans** (body), **Source Code Pro** (numbers). Icons: Material Symbols Outlined.

## Screens (v2)

- **Families**: group tabs with counts (Needs a call / Not contacted yet / Talked to recently), an All/Natomas/Folsom switch, a two-column card grid (name, center, phone, days badge, last note, open request, Call now, Snooze 1w). Six cards, then "Show all".
- **Calling**: one card per family with the note boxes inline, so "They picked up" saves in one click. The last note shows who logged it.
- **Reminders**: Overdue (30+ days), Time for a call, Parents waiting on something, Worth a different approach; "Call due list" button.
- **Insights**: three stats (reach %, notes this month, overdue), weekly outreach bars, AI topic chips with "Tag untagged notes" (backfills tags for imported notes, 100 per click), amber AI digest banner.
- **Sign-in**: centered card with a privacy note.

Left out from the mockups: the "Math Level C" label on the calling card (levels aren't tracked yet).

---

# Design v1 (superseded): calm list + guided calling

Figma: "Kumon Parent Notes — UI sketches", page **Design v1 (E + D)**. Screens 1–3 are drawn there. Screens 4–7 are specified here and built directly in code, because Figma's Starter plan capped the design-tool calls.

## Idea

A Kumon classroom: worksheet paper, graphite pencil, ballpoint blue, the marking pen and the highlighter. The one bold element is **highlighter yellow**, used only for things the app wants you to notice: AI summaries, AI-detected parent requests, and open requests. Red is the marking pen and means only "overdue". Everything else stays quiet.

## Tokens

| Token | Hex | Use |
|---|---|---|
| paper | `#F4F5F7` | page background (cool, not cream) |
| sheet | `#FFFFFF` | surfaces |
| rule | `#E1E4EA` | dividers, borders |
| graphite | `#23262D` | text |
| pencil | `#686D7B` | secondary text |
| ink / ink-soft | `#2B45D4` / `#E9EDFD` | actions, links, focus, charts |
| marker / marker-soft | `#FFE45E` / `#FFF5BF` | highlighter: AI and parent requests |
| red / red-soft | `#CC3829` / `#FBE8E5` | overdue only |
| green / green-soft | `#2A8552` / `#E2F2E9` | recently talked |
| amber | `#946500` | tried, no answer |

Type:
- **Bricolage Grotesque** (display): names, headings, big numbers. 44 for page titles, 52 for the calling-mode name, 64 for the calling-mode phone number.
- **Atkinson Hyperlegible Next** (body, built for legibility): notes and UI. 16–17 for body text, line height 1.4.

Rules: sentence case, no all-caps labels, no "A · B · C" strings, no arrows on links, no uniform card grid. Lists are rows on one sheet with rules between them. Content sits in a left-aligned 760px column.

## Screens

1. **Families**: title, search, "18 families need a call. The longest wait is 22 days." plus **Start calling**. Groups: Needs a call (rows sorted by wait, with a big red day count), Not contacted yet (collapsed, "Show newest first"), Talked to recently. Open requests show as a highlighter tag on the row.
2. **Family page**: name, children and center, big phone number with Copy, "Last talked N days ago" (red when due). **Log a call** and **Snooze** buttons. The AI summary is a highlighter block with "Worth asking:" and an Update action. Open requests show with Mark done. Past calls: date and how in a left column, a note per child in the right.
3. **Log a call** (side panel): We talked / No answer / Left a message. Time defaults to now. One box per child, with "Fill in 'all good'". The AI request detector says "Sounds like a request: [text]", with **Add as open request** or **Ignore**. Hint: "Saving restarts the 14-day clock." Then **Save call**.
4. **Calling: next family**: "Call 4 of 18" progress and **Stop calling**. Huge name and phone number. "Last time" box with any open request and an AI-suggested question. **They picked up** / **No answer** / **Skip**, and the next three families.
5. **Calling: notes**: "How are Ana and Leo doing?", one box per child, the same request detector, then **Save, next family** or **Save and stop**.
6. **Reminders**: "Made from your notes and kept here. Nothing is emailed or texted to anyone." Groups: Time for a call, Parents waiting on something (highlighter), Worth a different approach (3+ no-answers, 2 concerns in a row). Actions: Open, Snooze.
7. **Insights**: the lead is a sentence, "46 of 280 families heard from us in the last two weeks…". A coverage-by-week bar chart (one series, ink), topics tagged by AI, and the AI digest "What parents said in December" (highlighter block) with "Read N notes" links.
