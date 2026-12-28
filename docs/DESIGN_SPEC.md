# 3D Entity Design Specification (Refined v1.6)

Visual references:
- [`entity-concept-v1.png`](./references/entity-concept-v1.png) — primary aesthetic, expressive states, and 64×64 icon concept.
- [`entity-spec-v1.5.png`](./references/entity-spec-v1.5.png) — refined `thinking` calmness, blue core tint, and wake-up sweep animation.

## 1. Silhouette, Materials & Palette
- **Outer Body:** 4-pointed organic rounded star/diamond cushion in **matte black latex** (`#111215`, high roughness, subtle rim specular).
- **Contour Rim:** **Bone-white** glowing outline (`#EAE6DF`). Switches to **warm amber-orange** (`#FF7A1A`) on `error`.
- **Inner Core:** **Liquid dark chrome** center (`#2A2E35` base with metallic reflections) that morphs smoothly per state.
- **Eyes:** Minimalist soft-glowing eyes embedded in the core — present in `idle`, `listening`, `error`, and `response`; **hidden in `thinking`**.

## 2. Core States Matrix

| State | Eyes | Core Behavior | Contour & Waves |
| :--- | :--- | :--- | :--- |
| **1. `idle`** (Покой) | Half-closed (`- -`), calm | Dark chrome, minimal breathing | Steady bone-white rim, no waves |
| **2. `listening`** (Слушает) | Attentive, slightly tilted | Body tilts toward audio source; gentle chrome shift | Soft radial audio waves on the active side |
| **3. `thinking`** (Думает) | **None (hidden)** | **Cool blue / slate-blue tint** (`#4B7BEC` / `#6C9BFF` glow), calm gentle pulsing *(restrained, not chaotic)* | Single smooth moving gleam along bone-white contour, subtle minimal ripples |
| **4. `error`** (Ошибка) | Puzzled / wincing | Darkened core, slight recoil | **Warm amber-orange** contour, no waves |
| **5. `response`** (Ответ) | Clear, satisfied / happy | Centered & bright chrome core | Soft light pulse along bone-white contour, no waves |

## 3. Added Desktop & macOS Details (v1.6 Refinements)
- **Wake-Up Sweep Animation:** Triggered on hotkey / wake-word: light sweeps around the bone-white contour (A → B → C), completes the loop, and the core blinks open into `listening`.
- **Permission & Action Sub-State (`awaiting_permission` / `acting`):**
  - When requesting owner confirmation (*Mister / Missis*), the contour holds a slow, steady breathing pulse while the permission card is visible.
  - During active file/macOS execution, a subtle progress gleam orbits the contour.
- **Smooth Transitions:** All state changes (material tint, eye opacity, tilt, and wave amplitude) interpolate over `250–400 ms` with cubic ease-in-out so the entity feels alive rather than snapping abruptly.
- **macOS Iconography:**
  - **Dock Icon (`64×64+`):** Dark squircle backdrop with high-contrast bone-white 4-point silhouette and eyes.
  - **Menu Bar (`18×18` / `22×22`):** Monochrome simplified 4-point outline template icon.
