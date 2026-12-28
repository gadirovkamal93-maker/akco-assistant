export type AgentState =
  | 'sleep'
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'working'
  | 'response'
  | 'error';

export type StateGroup = 'primary' | 'mode';

export interface StateDefinition {
  id: AgentState;
  /** Two-digit index shown in the editorial block and the rail. */
  num: string;
  /** Russian display title. */
  title: string;
  /** English micro-label. */
  en: string;
  /** Small-caps eyebrow above the title. */
  eyebrow: string;
  /** One-sentence description in Russian. */
  description: string;
  /** Short label used in the compact state rail. */
  railLabel: string;
  group: StateGroup;
  /** Accent used by the UI for this state (CSS color). */
  accent: string;
  /** Keyboard shortcut hint. */
  keyHint: string;
}

/**
 * Canonical internal state machine: 7 states.
 *
 * The approved concept sheet exposes five primary states
 * (Покой → Слушает → Думает → Ошибка → Ответ). Two additional internal
 * modes from the master brief are exposed through the rail:
 *   • Working  — tool execution (a sub-phase of Thinking)
 *   • Sleep    — Deep Sleep / dormant, no eyes, no listening
 *
 * This resolves the mismatch between the chat brief (6 states),
 * the PDF (5 other states) and the concept sheet (5 states).
 */
export const STATES: Record<AgentState, StateDefinition> = {
  idle: {
    id: 'idle',
    num: '01',
    title: 'Покой',
    en: 'Idle',
    eyebrow: 'Состояние 01 · Покой',
    description:
      'Аксо рядом и готов услышать. Ядро дышит спокойно, взгляд слегка прикрыт — самое время обратиться.',
    railLabel: 'Покой',
    group: 'primary',
    accent: '#f1ebe0',
    keyHint: '1',
  },
  listening: {
    id: 'listening',
    num: '02',
    title: 'Слушает',
    en: 'Listening',
    eyebrow: 'Состояние 02 · Слушает',
    description:
      'Аксо поворачивается к источнику звука. Хромовое ядро следует за голосом, а по контуру пробегают мягкие волны.',
    railLabel: 'Слушает',
    group: 'primary',
    accent: '#dfeaf6',
    keyHint: '2',
  },
  thinking: {
    id: 'thinking',
    num: '03',
    title: 'Думает',
    en: 'Thinking',
    eyebrow: 'Состояние 03 · Думает',
    description:
      'Ядро перетекает быстрее, вокруг собираются орбиты. Аксо разбирает запрос и строит план действий.',
    railLabel: 'Думает',
    group: 'primary',
    accent: '#d3e0f2',
    keyHint: '3',
  },
  error: {
    id: 'error',
    num: '04',
    title: 'Ошибка',
    en: 'Error',
    eyebrow: 'Состояние 04 · Ошибка',
    description:
      'Что-то пошло не так. Янтарный контур и настороженный взгляд показывают сбой — без лишней тревоги и шума.',
    railLabel: 'Ошибка',
    group: 'primary',
    accent: '#ff9d45',
    keyHint: '4',
  },
  response: {
    id: 'response',
    num: '05',
    title: 'Ответ',
    en: 'Response',
    eyebrow: 'Состояние 05 · Ответ',
    description:
      'Ядро собрано, контур светится ровно. Ответ готов: короткий мягкий импульс — и возвращение к покою.',
    railLabel: 'Ответ',
    group: 'primary',
    accent: '#fff3dd',
    keyHint: '5',
  },
  working: {
    id: 'working',
    num: '03',
    title: 'Работает',
    en: 'Working',
    eyebrow: 'Режим 03 · Работает',
    description:
      'Аксо выполняет шаги плана: инструменты, файлы, приложения. Ритм орбит ускоряется — прогресс виден по движению.',
    railLabel: 'Работает',
    group: 'mode',
    accent: '#e7dfd2',
    keyHint: 'W',
  },
  sleep: {
    id: 'sleep',
    num: '00',
    title: 'Глубокий сон',
    en: 'Deep Sleep',
    eyebrow: 'Состояние 00 · Сон',
    description:
      'Аксо погасил взгляд и почти не светится. Микрофон и обработка выключены, пока вы не разбудите его.',
    railLabel: 'Глубокий сон',
    group: 'mode',
    accent: '#8f8a82',
    keyHint: '0',
  },
};

/** Primary states in concept-sheet order. */
export const PRIMARY_STATES: AgentState[] = ['idle', 'listening', 'thinking', 'error', 'response'];
/** Secondary modes: tool execution and dormancy. */
export const MODE_STATES: AgentState[] = ['working', 'sleep'];
/** Order used for keyboard cycling with [ / ] or arrow keys. */
export const CYCLE_ORDER: AgentState[] = ['idle', 'listening', 'thinking', 'working', 'response', 'error', 'sleep'];

export const KEY_TO_STATE: Record<string, AgentState> = {
  '1': 'idle',
  '2': 'listening',
  '3': 'thinking',
  '4': 'error',
  '5': 'response',
  w: 'working',
  '0': 'sleep',
};

export function isAgentState(value: unknown): value is AgentState {
  return typeof value === 'string' && value in STATES;
}
