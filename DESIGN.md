---
version: 4.0
name: ScholarWeave-Gemini-NotebookLM
inspired_by:
  - Google Gemini (Material 3 Tonal Light-First)
  - Google NotebookLM (Adaptive 3-Pane Grounded Research Workspace)
description: "A calm, light-first Material 3 tonal workspace designed for AI4S scientific research. Panes separate cleanly through tonal surface elevation (#ffffff vs #f0f4f9 / #e8eef7) instead of nested bordered boxes, paired with Gemini Blue (#1a73e8) primary accents, semantic verification pills (emerald/amber/rose), and a secondary Gemini Soft-Charcoal dark theme (#131314 / #1e1f20)."

themes:
  light:
    canvas: "#ffffff"
    surface-1: "#f0f4f9"
    surface-2: "#e8eef7"
    surface-hover: "#dde3ea"
    card: "#ffffff"
    ink: "#1f1f1f"
    ink-2: "#444746"
    ink-3: "#5f6368"
    accent: "#1a73e8"
    accent-soft: "#d3e3fd"
    verified: "#137333"
    verified-wash: "#e6f4ea"
    immune: "#b06000"
    immune-wash: "#fef7e0"
    danger: "#c5221f"
    danger-wash: "#fce8e6"
    line: "#e0e3e7"
    line-field: "#c4c7c5"
  dark:
    canvas: "#131314"
    surface-1: "#1e1f20"
    surface-2: "#282a2c"
    surface-hover: "#333537"
    card: "#1e1f20"
    ink: "#e3e3e3"
    ink-2: "#c4c7c5"
    ink-3: "#8e918f"
    accent: "#8ab4f8"
    accent-soft: "rgba(138, 180, 248, 0.16)"
    verified: "#81c995"
    verified-wash: "rgba(129, 201, 149, 0.14)"
    immune: "#fdd663"
    immune-wash: "rgba(253, 214, 99, 0.14)"
    danger: "#f28b82"
    danger-wash: "rgba(242, 139, 130, 0.14)"
    line: "#333537"
    line-field: "#444746"

layout:
  top_bar: "52px flat bg-bg bar: brand wordmark, live model pill, compact Studio pills (精读 · 去重 · 图谱 · 制图 · 审计与配置), single 浅色|深色 toggle"
  left_rail: "272px collapsible tonal bg-surface-1 Sources Rail (NotebookLM checkboxes, 1-click 15p Transformer PDF, v1 dedup trigger, BibTeX copy)"
  center_chat: "bg-bg centered Gemini grounded chat with clickable [P.n · Section] citations and rounded-[28px] tonal pill composer"
  right_studio: "Adaptive bg-surface-1 contextual pane (collapsed at idle, opens on citation click or Studio pill, with 全宽展开 / 关闭)"
---

# ScholarWeave Design System (`DESIGN.md` · v4.0 Gemini / NotebookLM)

1. **Material 3 Tonal Light-First Surfaces (Zero Nested Bordered Boxes)**
   - Default theme is **Gemini Light** (`#ffffff` chat canvas, `#f0f4f9` Sources Rail & Studio container, `#e8eef7` active tonal chips, `#1a73e8` Gemini Blue primary CTA).
   - Secondary theme is **Gemini Charcoal Dark** (`data-theme="dark"`, `#131314` canvas, `#1e1f20` tonal rail, `#282a2c` nested fills, `#8ab4f8` blue accent).
   - Theme persistence (`sw_theme_mode`) defaults to `'light'` and automatically migrates legacy `'paper' -> 'light'` and `'obsidian' -> 'dark'`.

2. **Adaptive 3-Pane NotebookLM Architecture**
   - At idle, only the Left Sources Rail and Center Gemini Chat appear — calm, airy, and immediately actionable.
   - Clicking any `[P.n · Section]` provenance pill in a chat answer opens the Right Studio Pane directly on `原件精读` and highlights the exact LCS-matched PDF line beside the conversation.
   - Deep links (`/reader`, `/ingest`, `/discovery`, `/copilot`) open the unified workspace with the corresponding Studio tab active and expanded; `/plan` redirects cleanly to `/`.
