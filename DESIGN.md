---
version: 1.0
name: ScholarWeave-Precision-Obsidian
inspired_by:
  - linear.app (VoltAgent/awesome-design-md)
  - raycast (VoltAgent/awesome-design-md)
description: "An obsidian precision dark workspace crafted for AI4S scientific research. Built on Linear's 4-step dark surface ladder (#08090a → #0f1011 → #141516 → #191a1b) and Raycast's command-palette hairline geometry (#23252a borders with subtle 1px top-edge specular highlight, zero muddy drop shadows). Pure white primary CTAs (#ffffff / #09090b ink) anchor action hierarchy, while chromatic accents are strictly semantic: Emerald Mint (#59d499) for grounded verification, Warm Amber (#d4b475) for <immune_memory> & line-level provenance highlights, and Rose Red (#ff6161) for hallucination interception."

colors:
  canvas: "#08090a"
  surface-1: "#0f1011"
  surface-2: "#141516"
  surface-3: "#191a1b"
  surface-4: "#202225"
  hairline: "#23252a"
  hairline-strong: "#34363d"
  specular-top: "rgba(255, 255, 255, 0.07)"
  ink: "#f7f8f8"
  ink-muted: "#d0d6e0"
  ink-subtle: "#8a8f98"
  ink-tertiary: "#62666d"
  primary: "#ffffff"
  on-primary: "#09090b"
  accent-verified: "#59d499"
  accent-immune: "#d4b475"
  accent-danger: "#ff6161"
  accent-info: "#57c1ff"

typography:
  sans: "'Inter', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', system-ui, -apple-system, sans-serif"
  mono: "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
  display: "32px / 600 / 1.15 / -0.028em"
  page-title: "22px / 600 / 1.25 / -0.02em"
  section-title: "14px / 600 / 1.4 / -0.01em"
  eyebrow: "11px / 500 / 1.3 / +0.06em uppercase"
  body-sm: "13px / 400 / 1.55 / 0"
  caption: "12px / 400 / 1.45 / 0"

shapes:
  card: "14px"
  panel: "18px"
  control: "10px"
  pill: "9999px"
---

# ScholarWeave Design System (`DESIGN.md`)

1. **Four-Step Obsidian Surface Ladder (No Muddy Shadows)**
   - Outer chrome & sidebar live on `#08090a` (`--bg`).
   - Primary workspace canvas lifts onto `#0f1011` (`--surface-1`) framed by a `1px solid #23252a` hairline border.
   - Cards & functional panels sit on `#141516` (`--card`) with `1px solid #23252a` and a top-edge specular hairline (`inset 0 1px 0 rgba(255, 255, 255, 0.06)`).
   - Interactive controls, inputs, and nested items step up to `#191a1b` (`--bg-soft`) and `#202225` on hover.

2. **Chromatic Restraint — Semantic Only**
   - Primary CTAs use crisp monochrome inverse (`#ffffff` fill, `#09090b` text, hover `#e4e4e7`).
   - **Emerald (`#59d499`)**: Verified claims, grounded RAG hits, active AI engine status.
   - **Amber (`#d4b475`)**: `<immune_memory>` recall badges, gold line-level provenance highlight, Swanson Future Work bridges.
   - **Rose (`#ff6161`)**: Blocked unverified numbers, hallucination warnings, destructive actions.

3. **Typography & Tabular Discipline**
   - Display headings pull tight negative tracking (`-0.025em`) for editorial authority.
   - All numeric KPIs, PageRank scores, BLEU scores, $R^2$ metrics, and page numbers use `font-variant-numeric: tabular-nums`.
   - Monospace is reserved for arXiv IDs, code/LaTeX/TikZ blocks, System Prompts, and keyboard shortcuts (`⌘K`).

4. **Quiet Micro-Interactions**
   - All hover/active transitions run at `150ms cubic-bezier(0.2, 0, 0, 1)`.
   - Keyboard accessibility uses a crisp `2px` focus ring (`rgba(89, 212, 153, 0.65)`) with `2px` offset.
