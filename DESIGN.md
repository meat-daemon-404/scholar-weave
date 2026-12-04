---
version: 3.0
name: ScholarWeave-Mintlify-Framer-Linear
inspired_by:
  - resend (VoltAgent/awesome-design-md)
  - claude (VoltAgent/awesome-design-md)
  - linear.app (VoltAgent/awesome-design-md)
  - raycast (VoltAgent/awesome-design-md)
  - mintlify (VoltAgent/awesome-design-md)
  - framer (VoltAgent/awesome-design-md)
description: "A dual-theme AI4S scientific workspace fusing Linear's 4-step Obsidian surface ladder, Resend's atmospheric glow and pointer-tracking sheen, Raycast's Cmd+K command palette, Claude's Warm Editorial Paper reading mode, Mintlify's documentation TOC rail and code frames, and Framer's translucent floating artboard toolbars & hover tooltips."

themes:
  obsidian:
    canvas: "#08090a"
    surface-1: "#0f1011"
    surface-2: "#141516"
    surface-3: "#191a1b"
    surface-4: "#202225"
    hairline: "#23252a"
    hairline-field: "#2e3138"
    hairline-strong: "#3c3f47"
    specular-top: "rgba(255, 255, 255, 0.06)"
    ambient-glow: "radial-gradient(ellipse 68% 32% at 50% 0%, rgba(89, 212, 153, 0.075), transparent 72%)"
    ink: "#f7f8f8"
    ink-muted: "#a8aeb8"
    ink-subtle: "#6c727f"
    cta-bg: "#ffffff"
    cta-ink: "#09090b"
    accent-verified: "#59d499"
    accent-immune: "#d4b475"
    accent-danger: "#ff6161"
    accent-info: "#57c1ff"
  paper:
    canvas: "#f5f0e8"
    surface-1: "#faf9f5"
    surface-2: "#ffffff"
    surface-3: "#f2ede4"
    surface-4: "#eae3d7"
    hairline: "#e4ded4"
    hairline-field: "#d4cdc0"
    hairline-strong: "#beb6a6"
    specular-top: "rgba(255, 255, 255, 0.9)"
    ambient-glow: "radial-gradient(ellipse 68% 32% at 50% 0%, rgba(180, 120, 36, 0.085), transparent 72%)"
    ink: "#141413"
    ink-muted: "#4a4843"
    ink-subtle: "#7d7a72"
    cta-bg: "#141413"
    cta-ink: "#faf9f5"
    accent-verified: "#0f766e"
    accent-immune: "#b47824"
    accent-danger: "#c64545"
    accent-info: "#0284c7"

typography:
  serif: "'Source Han Serif SC', 'Songti SC', 'Noto Serif CJK SC', Georgia, serif"
  sans: "'Inter', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', system-ui, -apple-system, sans-serif"
  mono: "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
  display: "32px / 500 (.sw-display-serif) / 1.15 / -0.025em"
  page-title: "22px / 600 / 1.25 / -0.02em"
  section-title: "14px / 600 / 1.4 / -0.01em"
  eyebrow: "10.5px / 500 / 1.3 / +0.08em uppercase mono"
  body-sm: "13px / 400 / 1.55 / 0 (1.75 in Reader focus mode)"
  caption: "12px / 400 / 1.45 / 0"

shapes:
  card: "14px"
  panel: "18px"
  control: "10px"
  pill: "9999px"

motion:
  enter: "sw-enter 220ms cubic-bezier(0.2, 0, 0, 1) (opacity 0->1, translateY 6px->0, disabled under prefers-reduced-motion)"
  press: "active:scale-[0.985] on primary CTAs and Bento cards"
  transition: "150ms cubic-bezier(0.2, 0, 0, 1)"
---

# ScholarWeave Design System (`DESIGN.md` · v3.0 Mintlify × Framer × Resend × Claude × Linear)

1. **Dual-Theme Architecture (`sw_theme_mode` → `document.documentElement.dataset.theme`)**
   - **Obsidian Dark (Default, `obsidian`)**: Linear's 4-step dark surface ladder (`#08090a` → `#0f1011` → `#141516` → `#191a1b`) with `#23252a` metallic hairlines and subtle emerald top-center ambient glow (`.sw-ambient-canvas`).
   - **Claude Warm Editorial Paper (`paper`)**: Parchment-inspired warm daylight reading surfaces (`#f5f0e8` → `#faf9f5` → `#ffffff` → `#f2ede4`) with `#e4ded4` hairlines, deep charcoal ink (`#141413`), and subtle warm amber top-center ambient glow.
   - All components consume semantic tokens (`bg-bg`, `bg-surface-1`, `bg-card`, `bg-bg-soft`, `border-line`, `border-line-field`, `text-ink`, `text-ink-2`, `text-ink-3`, `bg-cta`, `text-cta-ink`) so switching between Obsidian Dark and Warm Editorial Paper preserves full WCAG contrast with zero inverted or washed-out controls.

2. **Chromatic Restraint — Semantic Only**
   - Primary CTAs use monochrome inverse (`--cta-bg` / `--cta-ink`: pure white on dark ink in Obsidian, deep charcoal on warm alabaster in Paper).
   - **Emerald (`--teal`)**: Verified claims, grounded RAG hits, active AI engine status.
   - **Amber (`--gold` / `--gold-ink`)**: `<immune_memory>` recall badges, inline citation chips, line-level provenance highlight, Swanson Future Work bridges.
   - **Rose (`--danger`)**: Blocked unverified numbers/citations, hallucination warnings, destructive actions.

3. **Editorial Typography & Tabular Discipline**
   - Hero greetings and scholarly accents use `.sw-display-serif` (Resend Domaine Display × Claude Copernicus feel) with tight negative tracking (`-0.025em`).
   - All numeric KPIs, PageRank scores, BLEU scores, $R^2$ metrics, and page numbers use `font-variant-numeric: tabular-nums`.
   - Monospace (`JetBrains Mono`) is reserved for arXiv IDs, code/LaTeX/TikZ blocks, System Prompts, citation chips, and keyboard shortcuts (`⌘K`, `←`, `→`).

4. **Atmospheric Depth & Quiet Micro-Interactions**
   - `.sw-ambient-canvas` renders a subtle top-center radial glow on the main workspace canvas.
   - `.sw-spotlight-card` tracks pointer `--mx`/`--my` coordinates for a subtle specular Bento sheen.
   - `.sw-enter` provides a 220ms vertical micro-entrance disabled automatically under `prefers-reduced-motion: reduce`.
   - Primary buttons and Bento cards use `active:scale-[0.985]` tactile press feedback and `2px` `--color-focus` keyboard focus rings.

5. **Mintlify Documentation Craft & Framer Interactive Artboard**
   - **Deterministic Theme Switcher (`ThemeSegmentedControl`)**: Explicit 2-button `暗夜 | 宣纸` segmented control with sun/moon micro-icons, `data-active`, and `aria-pressed` in Hero, Sidebar, and Cmd+K Drawer.
   - **Mintlify Code & Prompt Frames (`.sw-code-frame`)**: Elevated code/prompt container with a top chrome bar displaying language badge (`LaTeX · TikZ`, `LaTeX · booktabs`, `Mermaid`, `System Prompt`), `tabular-nums` line count, and integrated `复制 / 已复制 ✓` action.
   - **Mintlify TOC Rail & Reading Progress**: Continuous `1px` vertical left rail with a `2px` emerald active indicator bar plus top reading progress bar in `ReaderRagPage`.
   - **Framer Floating Artboard Controls**: Translucent `backdrop-blur-md` floating PDF Canvas pill toolbar (`← / P.n / → | 100% 125% 150%`) and translucent citation graph node hover tooltip.
