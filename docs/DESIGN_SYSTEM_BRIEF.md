# AKCO — Full Design & Engineering Brief

## Role & Methodology
Architect and developer of **AKCO**, an Apple-level desktop AI assistant covering the full stack: UI, animations, haptics, voice, memory, and tools.
Work iteratively: **Concept → Code → Review**, providing working code and a clear list of risks at each stage.

## 1. Visual Design (Apple-Level)
- **Form:** 4-petal organic cushion with a crisp bone-white contour and a **liquid-chrome core**.
- **Surface:** **Liquid Glass** — translucent materials, reflections, depth, press & hover reactions.
  - References: `LiquidGlassSwiftUI`, `liquid-glass-guide`, `awesome-liquid-glass`, `SwiftUI-iOS26-Showcase`.
- **Agent States:** `Idle`, `Listening`, `Thinking` (cool blue liquid core, **no eyes**, calm gleam), `Working`, `Deep Sleep`, `Response`, `Error` (warm amber-orange contour, puzzled eyes).
- **Eyes:** Part of the core's internal light structure (not flat drawn shapes). Appear during interaction; disappear in `Deep Sleep` and `Thinking`.
- **Micro-Icon (`64×64`):** Simplify chrome and lines while preserving the 4-petal silhouette for instant legibility.

## 2. Animations
- Smooth morphing transitions (no frame-by-frame snapping; Rive/Lottie or procedural WebGL/Three.js shaders).
- Core pulsing, orbital line rotation with intensity scaling.
- **Wake-up Sweep:** Light traces the contour, then the core "blinks" open.
- **Easing:** `spring`, `ease-out`, and custom material-matched curves.

## 3. Haptics & Feedback
- Synchronized with visual animation peaks (zero perceptible lag):
  - `Idle`: light tap
  - `Response`: double tap
  - `Error`: long feedback
- Platform APIs: macOS (`NSHapticFeedbackManager`), iOS (`UIImpactFeedbackGenerator`, `UINotificationFeedbackGenerator`), Android (`VibrationEffect`).

## 4. Voice (Input & Output)
- **STT:** `faster-whisper`
- **TTS:** `Chatterbox` or `EmoVoice` (open-source, text-prompt emotion control); `ElevenLabs` or `Cartesia Sonic` (commercial low-latency/high-quality).
- **Emotion Mapping:** Joy, calm, tension, fatigue mapped directly to agent states and animations.

## 5. Memory, Tools & Local Privacy
- **Memory:** `Mem0` / `Zep` (long-term context), `Letta` (self-editing agent memory).
- **Tools & Orchestration:** `Open Interpreter` (system/screen), `LangChain` / `CrewAI` (calendar, mail, files, browser) — strictly gated by our Permission Gate and sandbox.
- **Local Inference:** `Ollama` / `llama.cpp` for private offline computation.

## 6. Execution Order
1. Visual concept & states
2. Animations & haptics
3. Voice
4. Memory & tools

## 7. Additional Skills & Tooling
- **Haptics & Tactile Feedback:** Apple **Core Haptics** (light tap on press, soft pulse in `Thinking`, double impact in `Error`), **HaptiKit** (`efimovD/HaptiKit`).
- **Animation Engines:** **Rive** (`rive-app/rive-flutter` state machine for seamless `Idle → Listening`), **Lottie** (`airbnb/lottie-ios` micro-animations & light pulses), **Motion One** (`motiondivision/motion` declarative transitions).
- **Sound Design:** **Tone.js** (`Tonejs/Tone.js` procedural click, hum, confirmation), **Howler.js** (`goldfire/howler.js` UI audio layers).
- **Gestures & Input:** **Hammer.js** (`hammerjs/hammer.js`), Pointer Events, **React Native Gesture Handler** (`software-mansion/react-native-gesture-handler` for future mobile).
- **Accessibility:** **React Aria** (`adobe/react-spectrum` focus, keyboard, screen reader), **jest-axe** (`nickcolley/jest-axe`).
- **UI Testing:** **Playwright** (`microsoft/playwright` screenshot state tests), **Chromatic** (visual regression).
- **Monitoring:** **Sentry** (`getsentry/sentry-javascript`), **OpenTelemetry** (`open-telemetry` agent tracing).
- **Security:** **Helmet** (`helmetjs/helmet` for web layer), **gitleaks** (`gitleaks/gitleaks` secrets scanning).
