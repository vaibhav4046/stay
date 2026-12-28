'use client';

import { byokHeaders } from '@/lib/byok/config';
import { fitHistory } from '@/lib/voice/historyBudget';
import { currentHoldMs, recordHold } from '@/lib/voice/patience';
import { recordCutIn, recordReply, styleLine } from '@/lib/voice/replyStyle';
import { ContinuousPcmPlayer } from '@/lib/voice/playback/continuousPlayback';
import { replyLanguageInstruction } from '@/lib/voice/replyLanguage';
import { GLANCE_PROMPT, isQuietReply } from '@/lib/vision/image';
import { answerAboutStay } from '@/lib/voice/aboutStay';
import { honestFailureMessage } from '@/lib/conversation/response';
import { stripThink } from '@/lib/voice/thinkFilter';
import { FastSocket, FAST_TTS_LANGUAGE, quickConfirmation, toAssemblyVoiceId } from '@/lib/voice/fastSocket';
import { outcomeAsOpen } from '@/lib/voice/repairToolCall';
import {
  computeProgressiveCaption,
  transitionConversationState,
  type ConversationState,
  type VoiceEvent,
  type WordBoundary,
} from '@/lib/voice/captionSync';
import { loadParked, parkThought } from '@/lib/coach/parkingLot';
import { addToday, loadToday, openToday } from '@/lib/coach/todayList';
import { findRoutine, loadRoutines } from '@/lib/routines/routines';
import { runAgenticAction, AGENTIC_ACTIONS, factFromUtterance } from '@/lib/voice/agenticActions';
import { verifySpoken, type ToolOutcome } from '@/lib/voice/toolSelfCheck';
import { useDumpCapture } from '@/lib/voice/useDumpCapture';
import { loadInstructions, styleBlock } from '@/lib/coach/customInstructions';
import { looksLikeInstruction, proactiveFrame, type ProactiveMode } from '@/lib/voice/proactive';
import { learnedOffer, loadLearnings, learningsPromptLine } from '@/lib/coach/learnings';
import { buildVault, relevantNotes } from '@/lib/export/vault';
import { getLocalSessions } from '@/lib/storage/repository';
import { loadActiveSession, saveActiveSession } from '@/lib/coach/activeSession';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AudioSpectrumBands,
  BarrierType,
  CoachPlanProposal,
  CoachSessionRecord,
  SessionOutcome,
  StrategyKey,
  VoiceVisualState,
} from '@/types/domain';
import { NATIVE_PERSONA_FOR_LANG, PERSONAS, personaById, resolvePersona, type VoicePersona } from '@/lib/voice/personas';
import { agentVoiceFor, personaAfterLanguageChange, planSpeech } from '@/lib/voice/tts/plan';
import { cachedTtsCaps, refreshTtsCaps, voiceNeeds } from '@/lib/voice/tts/caps';
import { resolvePersonaBrowserSpeech } from '@/lib/voice/tts/browserVoices';
import { createTtsConnection } from '@/lib/voice/tts';
import { APP_TOOL, appKeyterms, buildGreeting, buildSystemPrompt, memoryLine, type AppActionArgs } from '@/lib/voice/agentTool';
import { markAiDisclosed, peekAiDisclosure } from '@/lib/voice/disclosure';
import { LocalBargeIn } from '@/lib/voice/localBargeIn';
import {
  MEDICAL_BOUNDARY_FIXED_MESSAGE,
  crisisMessage,
  detectCrisisSignal,
  detectMedicationAdviceRequest,
} from '@/lib/safety/crisis';
import { serverSeesCrisis } from '@/lib/safety/askServer';
import { createReplyHold } from '@/lib/safety/holdReply';
import {
  ProposeCoachingPlanToolArgsSchema,
  RecordSessionOutcomeToolArgsSchema,
  StartFocusTimerToolArgsSchema,
  PredictTaskRealityToolArgsSchema,
  BrainstormStarterAnglesToolArgsSchema,
  SynthesizeTaskPathToolArgsSchema,
} from '@/lib/coach/schema';
import {
  calculateTaskReality,
  brainstormStarterAngles,
  synthesizeTaskPath,
} from '@/lib/coach/executiveEngine';
import { buildDeterministicCoachPlan } from '@/lib/coach/strategies';
import { analyzeStreamingUtterance, type RealtimeStreamingAnalysis } from '@/lib/coach/knowledge';
import { lipSyncBus } from '@/lib/orb/lipSync';
import { signalBus } from '@/lib/signal/signalBus';
import { loadUserCalibration, buildAdaptiveSystemPrompt } from '@/lib/coach/selfImprovement';
import {
  loadUserMemory,
  extractMemoriesFromUtterance,
  buildMemorySystemPrompt,
  addUserMemoryFact,
  removeUserMemoryFact,
  type UserMemoryProfile,
} from '@/lib/coach/userMemory';
import {
  detectPanel,
  detectVoiceCommand,
  isResumePhrase,
  parseMultiIntentUtterance,
  type PanelId,
  type VoiceCommandAction,
} from '@/lib/voice/voiceCommands';
import {
  synthesizeGenerativeShape,
  buildProceduralBillionShape,
  type GenerativeShapeSpec,
} from '@/lib/voice/generativeShapeEngine';

export type OrbColorTheme = 'default' | 'aurora' | 'sunset' | 'ocean' | 'cyber' | 'emerald';

export interface VoiceTransportInfo {
  mode: 'assemblyai' | 'backup' | 'device' | 'text_only';
  label: string;
  reason?: string;
  sttModel: string;
  ttsModel: string;
  voiceId: string;
  sttSampleRate: number;
  ttsSampleRate: number;
  lastCloseCode: number | null;
}

export function isStrictTransportEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_STAY_STRICT_TRANSPORT === '1') return true;
  if (typeof window !== 'undefined') {
    const w = window as unknown as { __STAY_STRICT_TRANSPORT?: boolean };
    if (w.__STAY_STRICT_TRANSPORT === true) return true;
    try {
      if (window.localStorage.getItem('stay_strict_transport') === '1') return true;
    } catch {
      // ignore
    }
  }
  return false;
}

export interface VoiceTranscriptEntry {
  id: string;
  role: 'user' | 'agent' | 'system';
  text: string;
  timestamp: string;
  /** a picture the person showed with this message: kept in memory for the thumbnail, never saved */
  imageUrl?: string;
}

export interface UseVoiceAgentOptions {
  onPlanProposed?: (plan: CoachPlanProposal) => void;
  onStartTimerRequested?: (minutes: number, firstStep: string) => void;
  onOutcomeRecorded?: (outcome: SessionOutcome, helpfulRating?: number) => void;
  onCrisisDetected?: (message: string) => void;
  onMedicalBoundaryDetected?: (message: string) => void;
  onVoiceCommandDetected?: (command: VoiceCommandAction) => void;
  onShowMemoryRequested?: () => void;
  onShowParkingRequested?: () => void;
  onShowDumpRequested?: () => void;
  /** Open one of the inline panels (brain dump, routines, today, parked thoughts, reminders). */
  onShowPanelRequested?: (panel: PanelId) => void;
  onRoutineRequested?: (routineId: string) => void;
  onRemindersChanged?: () => void;
  onTodayChanged?: () => void;
  onShowHistoryRequested?: () => void;
  onOpenTrainingRequested?: () => void;
  onCloseModalsRequested?: () => void;
  onSwitchViewRequested?: (mode: 'orb' | 'grid') => void;
  onNavigateRequested?: (path: string, label: string) => void;
  onGroundingRequested?: () => void;
  onChangeVoiceRequested?: (voiceId?: string) => void;
  onToggleQuietModeRequested?: () => void;
  onClearChatRequested?: () => void;
  onWebResearchRequested?: (query: string) => void;
  /** The agent asked the orb to take the shape of something (its show_shape tool). */
  onShapeRequested?: (concept: string) => void;
  /** Logged blocks, for the end-of-day wrap-up. */
  getSessions?: () => CoachSessionRecord[];
  /** The spoken first-open-of-the-day greeting if one is due (marks it spoken), else null. */
  getDailyGreetingSpoken?: () => string | null;
}

export interface AvailableVoice {
  id: string;
  name: string;
  gender: 'female' | 'male';
  accent: string;
  description: string;
}

/** One entry per persona; ids are the exact voice ids the AssemblyAI Voice Agent API accepts (see personas.ts for honesty notes). */
export const AVAILABLE_VOICES: AvailableVoice[] = PERSONAS.map((p) => ({
  id: p.id,
  name: p.name,
  gender: p.gender,
  accent: p.voiceLabel,
  description: `${p.voiceLabel}. ${p.style}`,
}));

/** Language -> the voice with that native accent. Voices cannot change mid-session, so switching restarts cleanly. */
export const NATIVE_VOICE_FOR_LANG: Record<string, string> = NATIVE_PERSONA_FOR_LANG;

/**
 * Languages verified end to end against the live AssemblyAI Voice Agent (scripts/voice-lang-probe): a spoken sentence
 * transcribed with <= 20% character error AND answered in the same language. The provider documents only six of
 * these (en es fr de it pt); the rest were measured. Pinning input.language_codes to one of them improves accuracy
 * (pt 13% -> 0%, hi 5% -> 0%). Other languages (pl el hu uk bn ta te th ...) were misheard on auto-detect and are
 * silent when pinned, so they use the browser's speech recognition instead.
 */
export const AGENT_VERIFIED_LANGS = ['en', 'es', 'fr', 'de', 'it', 'pt', 'hi', 'ja', 'zh', 'ko', 'nl', 'ru', 'tr', 'ar', 'sv', 'no', 'da', 'fi', 'ro', 'vi', 'id', 'ms', 'he'] as const;
/** Languages the fast path hears but the voice cannot speak: replies are written in Roman letters and spoken by the English voice. */
const FAST_HEARS_ONLY = new Set(['hi']);
const VOICE_UNAVAILABLE = 'Voice is not available right now. You can type below.';

/** Commands a typed message may run on the device, without the model: panels and screens, corrections, pause and resume, language and voice. */
const LOCAL_SAFE_COMMANDS = new Set<string>([
  'pause_listening', 'resume_listening', 'scratch_that', 'change_that_to', 'show_panel', 'show_memory', 'show_history', 'show_what_heard',
  'navigate', 'switch_view', 'close_modals', 'clear_chat', 'repeat_last', 'open_grounding', 'open_voice_menu', 'change_language',
  'change_voice', 'toggle_quiet_mode', 'stop_timer',
]);

export function isAgentVerifiedLanguage(code: string): boolean {
  return (AGENT_VERIFIED_LANGS as readonly string[]).includes(code.split('-')[0].toLowerCase());
}
/** Browser TTS fallback only: which ids sound male. */
const MALE_VOICE_IDS = ['charles', 'paul', 'george', 'michael'];

/** The documented session.tools shape is flat ({type,name,description,parameters}); the code builds OpenAI-style wrapped tools. */
function flattenTools(tools: Array<{ type: string; function?: Record<string, unknown> } & Record<string, unknown>>) {
  return tools.map((t) => (t.function ? { type: 'function', ...t.function } : t));
}

/** session.error codes that mean the agent session cannot continue; everything else is logged and ignored. */
const FATAL_SESSION_ERRORS = new Set([
  'UNAUTHORIZED', 'FORBIDDEN', 'server_error', 'INTERNAL_ERROR', 'agent_init_failed', 'agent_timeout',
  'session_expired', 'session_not_found', 'session_forbidden', 'at_capacity', 'concurrency_exceeded',
]);

export const TOPIC_SHAPE_LABELS: Record<number, { icon: string; label: string }> = {
  0: { icon: '🌊', label: 'Fluid Resonance' },
  1: { icon: '🍦', label: 'Reward Swirl' },
  2: { icon: '✒️', label: 'Crystalline Letterforms' },
  3: { icon: '🎨', label: 'Creative Ribbon' },
  4: { icon: '🪷', label: 'Therapeutic Lotus Calm' },
  5: { icon: '🎮', label: 'ADHD Game Arena' },
  6: { icon: '🌐', label: 'Knowledge & Research Globe' },
  7: { icon: '⏳', label: 'Focus Hourglass Vortex' },
  8: { icon: '✨', label: '1B AI Synthesized Morphology' },
};

export function detectTopicShape(text: string): number {
  const clean = text.toLowerCase();
  // 5. Interactive ADHD Cognitive Game Arena (Mode 5)
  if (
    /\b(?:play(?:\s+with\s+me)?\s+(?:a\s+|an\s+|the\s+|some\s+)?(?:orb\s+|memory\s+|puzzle\s+|cognitive\s+|adhd\s+|focus\s+)*(?:game|games|simon|pulse|impulse|word\s+rally)|let'?s\s+play\b|play\s+game\b|play\s+the\s+game\b|start\s+(?:the\s+)?game\b|orb\s+game|simon\s+pulse|impulse\s+shield|word\s+rally|game\s+mode|mujhe\s+game\s+khelna\s+hai|geim\s+hago\s+sipeo)\b/i.test(clean) ||
    /(?:गेम\s*खेल|게임\s*하)/.test(clean)
  ) {
    return 5;
  }
  // 6. Knowledge & Research Globe / Reading / Web Search (Mode 6)
  if (
    /\b(?:search\s+(?:the\s+)?(?:web|google|internet)|research\s+(?:topic|paper|article)|wikipedia|encyclopedia|read\s+aloud)\b/i.test(clean)
  ) {
    return 6;
  }
  // 7. Focus Hourglass Vortex (Mode 7)
  if (/\b(?:hourglass|pomodoro|countdown\s+vortex|time\s+vortex)\b/i.test(clean)) {
    return 7;
  }
  // 1. Conical Swell / Sweet Treats / Food / Rewards / Dopamine Boost (Mode 1)
  if (/\b(?:ice\s*cream|sweet|treat|cake|coffee|snack|dessert|reward|sugar|fruit|cookie|eat|eating|chocolate|boba|pizza|dopamine\s+treat)\b/i.test(clean)) {
    return 1;
  }
  // 2. Dual Fluid Spiral Ribbons / Creative / Music / Brainstorming / Art (Mode 3)
  if (/\b(?:music|song|art|draw|drawing|paint|painting|creative|creativity|design|brainstorm|idea|sketch|dance|guitar|canvas|create|build)\b/i.test(clean)) {
    return 3;
  }
  // 3. Calming Concentric Ripples / Somatic Grounding / Chaotic Brain Fog / Frozen / Overwhelm (Mode 4)
  if (/\b(?:breath|breathe|breathing|calm|calming|therapeutic|therapy|soothe|soothing|gentle|zen|mindful|mindfulness|serene|ground|grounding|overwhelm(?:ed|ing)?|anxious|anxiety|panic|relax|slow|meditate|meditation|peace|rest|frozen|stuck|paralyzed|brain\s*fog|spiraling|scrolling|can'?t\s+think|mess|drowning|burnt?\s+out|exhausted)\b/i.test(clean)) { // claims-lint-allow: words a person might say, mapped to a shape
    return 4;
  }
  // 4. Structured Geometric Facets / Letters / Writing / Docs / Taxes / Code / Paperwork (Mode 2)
  if (/\b(?:letter|letters|alphabet|word|words|email|emails|inbox|write|writing|doc|document|form|forms|tax|taxes|vat|hmrc|irs|bill|bills|rent|landlord|paper|paperwork|report|text|code|coding|draft|essay|spreadsheet|work|file)\b/i.test(clean)) {
    return 2;
  }
  // 8. Check 1-Billion-Shape AI Semantic & Procedural Synthesizer (Rocket, Heart, Butterfly, Dragon, Lightning, DNA, Crown, Cat, Dog, Galaxy, etc.)
  const genSpec = synthesizeGenerativeShape(clean);
  if (genSpec && genSpec.legacyTopicShape === 8) {
    return 8;
  }
  return 0; // Standard organic liquid wave
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const CHUNK_SZ = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SZ) {
    chunks.push(
      String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK_SZ) as unknown as number[])
    );
  }
  return window.btoa(chunks.join(''));
}

function base64ToInt16Array(base64: string): Int16Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

export interface SupportedLanguage {
  code: string;
  label: string;
  flag: string;
  nativeName: string;
}

export const SUPPORTED_LANGUAGES: SupportedLanguage[] = [
  { code: 'auto', label: 'Auto Detect', flag: '🌐', nativeName: 'Universal Auto' },
  { code: 'en-GB', label: 'English', flag: '🇬🇧', nativeName: 'English' },
  { code: 'hi-IN', label: 'Hindi', flag: '🇮🇳', nativeName: 'हिन्दी' },
  { code: 'es-ES', label: 'Spanish', flag: '🇪🇸', nativeName: 'Español' },
  { code: 'fr-FR', label: 'French', flag: '🇫🇷', nativeName: 'Français' },
  { code: 'de-DE', label: 'German', flag: '🇩🇪', nativeName: 'Deutsch' },
  { code: 'it-IT', label: 'Italian', flag: '🇮🇹', nativeName: 'Italiano' },
  { code: 'pt-PT', label: 'Portuguese', flag: '🇵🇹', nativeName: 'Português' },
  { code: 'ja-JP', label: 'Japanese', flag: '🇯🇵', nativeName: '日本語' },
  { code: 'zh-CN', label: 'Chinese', flag: '🇨🇳', nativeName: '中文' },
  { code: 'ko-KR', label: 'Korean', flag: '🇰🇷', nativeName: '한국어' },
  { code: 'nl-NL', label: 'Dutch', flag: '🇳🇱', nativeName: 'Nederlands' },
  { code: 'ru-RU', label: 'Russian', flag: '🇷🇺', nativeName: 'Русский' },
  { code: 'tr-TR', label: 'Turkish', flag: '🇹🇷', nativeName: 'Türkçe' },
  { code: 'pl-PL', label: 'Polish', flag: '🇵🇱', nativeName: 'Polski' },
  { code: 'ar-SA', label: 'Arabic', flag: '🇸🇦', nativeName: 'العربية' },
  { code: 'sv-SE', label: 'Swedish', flag: '🇸🇪', nativeName: 'Svenska' },
  { code: 'no-NO', label: 'Norwegian', flag: '🇳🇴', nativeName: 'Norsk' },
  { code: 'da-DK', label: 'Danish', flag: '🇩🇰', nativeName: 'Dansk' },
  { code: 'fi-FI', label: 'Finnish', flag: '🇫🇮', nativeName: 'Suomi' },
  { code: 'el-GR', label: 'Greek', flag: '🇬🇷', nativeName: 'Ελληνικά' },
  { code: 'cs-CZ', label: 'Czech', flag: '🇨🇿', nativeName: 'Čeština' },
  { code: 'ro-RO', label: 'Romanian', flag: '🇷🇴', nativeName: 'Română' },
  { code: 'hu-HU', label: 'Hungarian', flag: '🇭🇺', nativeName: 'Magyar' },
  { code: 'uk-UA', label: 'Ukrainian', flag: '🇺🇦', nativeName: 'Українська' },
  { code: 'vi-VN', label: 'Vietnamese', flag: '🇻🇳', nativeName: 'Tiếng Việt' },
  { code: 'th-TH', label: 'Thai', flag: '🇹🇭', nativeName: 'ไทย' },
  { code: 'id-ID', label: 'Indonesian', flag: '🇮🇩', nativeName: 'Bahasa Indonesia' },
  { code: 'ms-MY', label: 'Malay', flag: '🇲🇾', nativeName: 'Bahasa Melayu' },
  { code: 'he-IL', label: 'Hebrew', flag: '🇮🇱', nativeName: 'עברית' },
  { code: 'bn-BD', label: 'Bengali', flag: '🇧🇩', nativeName: 'বাংলা' },
  { code: 'ta-IN', label: 'Tamil', flag: '🇮🇳', nativeName: 'தமிழ்' },
  { code: 'te-IN', label: 'Telugu', flag: '🇮🇳', nativeName: 'తెలుగు' },
];

const LATIN_REGION: Record<string, string> = { es: 'es-ES', pt: 'pt-PT', fr: 'fr-FR', de: 'de-DE', it: 'it-IT', nl: 'nl-NL', sv: 'sv-SE', pl: 'pl-PL', tr: 'tr-TR', ro: 'ro-RO', id: 'id-ID', fi: 'fi-FI', hu: 'hu-HU' };

/** A saved memory needs the person to ask for it (or state a fact about themselves); the model's own guesses are not stored. */
export const MEMORY_CUE = /\b(?:remember|note (?:that|this)|make a note|don'?t forget|do not forget|keep in mind|save (?:that|this)|my name is|call me|i prefer|i work best|i(?:'m| am) (?:allergic|diagnosed|on)|mera naam|recuerda|souviens|merke)\b/i;

/** Stop-words per Latin-script language, chosen to exclude words that are also ordinary English (on, come, he, for, an, die, per...). */
const LATIN_STOPWORDS: Record<string, Set<string>> = {
  en: new Set('the a an and or but is are was were be been am i me my you your we our they them he she it its this that these those of to in on at for with from by about as not no yes do does did have has had will would can could should just so if then than what which who how why when where want need like get got going really very too also okay'.split(' ')),
  es: new Set('el los las una unos unas por para con como tarea hacer empezar quiero puedo esta este que muy pero tengo estoy tambien porque donde cuando ahora necesito ayuda hola gracias soy eres somos'.split(' ')),
  pt: new Set('não uma uns umas fazer você voce isso estou começar comecar muito mas tenho também porque onde quando agora preciso ajuda olá obrigado são'.split(' ')),
  fr: new Set('je tu elle nous vous ils elles les une des du dans pour avec est sur veux faire mon ma mes pas que très mais suis bonjour merci aussi parce comment besoin aide'.split(' ')),
  de: new Set('ich du er sie wir ihr der die das und nicht ein eine mit für machen ist bin habe auch aber sehr wie wo wann jetzt brauche hilfe danke hallo'.split(' ')),
  it: new Set('il lo gli per non sono fare questo questa anche grazie ciao molto ma ho sto perché dove quando adesso bisogno aiuto cosa'.split(' ')),
  nl: new Set('het een niet voor zijn hebben maar doen ik jij wij ze mijn heel ook hoe waar wanneer nu nodig hulp dank hallo'.split(' ')),
  sv: new Set('jag och inte att som på är har vara också men mycket hur var när nu behöver hjälp tack hej'.split(' ')),
  pl: new Set('nie się jest jak ale dla mam chcę muszę bardzo też gdzie kiedy teraz pomoc dziękuję cześć'.split(' ')),
  tr: new Set('bir ve için çok değil ile bu ben sen biz ama evet hayır şimdi yardım teşekkürler merhaba istiyorum'.split(' ')),
  ro: new Set('este pentru sunt care cum și foarte dar nu eu tu noi ajutor mulțumesc bună vreau'.split(' ')),
  id: new Set('yang tidak ini itu untuk bisa saya ada akan dengan aku kamu kami tapi sangat bagaimana dimana kapan sekarang butuh bantuan terima kasih halo'.split(' ')),
  fi: new Set('ja ei hän oli ovat mutta kun että minä sinä hyvin myös miten missä milloin nyt tarvitsen apua kiitos hei'.split(' ')),
  hu: new Set('nem tudom ezt az ez és meg nincs kérem hogy egy van volt vagyok lesz én te mi nagyon hogyan hol mikor most kell segítség köszönöm szia'.split(' ')),
};

export function detectTextLanguage(text: string, manualPreference?: string): string {
  if (manualPreference && manualPreference !== 'auto') {
    return manualPreference;
  }
  // 1. Non-Latin Unicode script classification
  if (/[\u0900-\u097F]/.test(text)) return 'hi-IN'; // Devanagari (Hindi)
  if (/[\u0980-\u09FF]/.test(text)) return 'bn-BD'; // Bengali
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta-IN'; // Tamil
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te-IN'; // Telugu
  if (/[\u0600-\u06FF]/.test(text)) return 'ar-SA'; // Arabic
  if (/[\u0590-\u05FF]/.test(text)) return 'he-IL'; // Hebrew
  if (/[\u3040-\u30FF]/.test(text)) return 'ja-JP'; // Japanese Kana
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(text)) return 'ko-KR'; // Korean Hangul
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh-CN'; // CJK Unified Ideographs (Chinese)
  if (/[\u0370-\u03FF]/.test(text)) return 'el-GR'; // Greek
  if (/[\u0E00-\u0E7F]/.test(text)) return 'th-TH'; // Thai
  if (/[\u0400-\u04FF]/.test(text)) {
    return /[іїєґIЇЄҐ]/.test(text) ? 'uk-UA' : 'ru-RU'; // Cyrillic (Ukrainian vs Russian)
  }

  // 1b. Romanized Hinglish & Romanized Korean (so speaking Hindi/Korean with Latin ASR also detects!)
  if (
    /\b(?:namaste|mujhe|mera|meri|kya|kaise|kahan|dimag|kaam|khelna|bolo|baat|bahut|nhi|nahi|karna|chahiye|yaar|bhai|theek|madad|shuru|thak|pareshaan)\b/i.test(
      text
    )
  ) {
    return 'hi-IN';
  }
  if (
    /\b(?:annyeong|annyeonghaseyo|geim|jipjung|dowajwo|jebal|eotteoke|sijak|himdeureo|gamsahamnida)\b/i.test(
      text
    )
  ) {
    return 'ko-KR';
  }

  // 2. Latin-script languages. English text must never be mistaken for another language: the old word lists contained
  // ordinary English words (on, come, he, for, ve from I've) and flipped English speakers into Turkish, Finnish or Italian.
  // So: distinctive letters first, then stop-words that are not English words, with a minimum count and share.
  const lower = text.replace(/[\u2018\u2019]/g, "'").toLowerCase();
  if (/[đăằắẳẵặơờớởỡợưừứửữựầấẩẫậềếểễệồốổỗộảạẻẹỉịỏọủụỳỷỹỵ]/.test(lower)) return 'vi-VN';
  if (/[¿¡ñ]/.test(lower)) return 'es-ES';
  if (/[ãõ]/.test(lower)) return 'pt-PT';
  if (/[œæ]/.test(lower)) return 'fr-FR';
  if (/[ß]/.test(lower)) return 'de-DE';
  if (/[ěščřžďťň]/.test(lower)) return 'cs-CZ';
  if (/[őű]/.test(lower)) return 'hu-HU';
  if (/[ąćęłśźż]/.test(lower)) return 'pl-PL';
  if (/[ğış]/.test(lower)) return 'tr-TR';
  if (/[șț]/.test(lower)) return 'ro-RO';

  const words = lower.match(/[a-zà-ÿ']+/g) ?? [];
  if (words.length < 2) return 'en-GB';
  const english = words.filter((w) => LATIN_STOPWORDS.en.has(w)).length;
  let best: { code: string; hits: number } | null = null;
  for (const [code, set] of Object.entries(LATIN_STOPWORDS)) {
    if (code === 'en') continue;
    const hits = words.filter((w) => set.has(w)).length;
    const enough = words.length <= 4 ? hits >= 2 && hits / words.length >= 0.5 : hits >= 3 && hits / words.length >= 0.25;
    if (enough && hits > english * 2 && (!best || hits > best.hits)) best = { code, hits };
  }
  if (best) return LATIN_REGION[best.code] ?? best.code;

  return 'en-GB';
}

export function buildLocalizedStayResponse(
  userText: string,
  langCode: string,
  basePlan: CoachPlanProposal
): string {
  if (langCode === 'hi-IN') {
    return `${basePlan.firstStep} बस 60 सेकंड के लिए। टाइमर चलते समय मैं यहीं हूँ।`;
  }
  if (langCode === 'ko-KR') {
    return `${basePlan.firstStep} 딱 60초만 해 봐요. 하는 동안 함께할게요.`;
  }
  if (langCode === 'es-ES') {
    return `${basePlan.firstStep} Solo 60 segundos. Me quedo contigo mientras lo haces.`;
  }
  if (langCode === 'fr-FR') {
    return `${basePlan.firstStep} Juste 60 secondes. Je reste avec toi pendant que tu le fais.`;
  }
  if (langCode === 'de-DE') {
    return `${basePlan.firstStep} Nur 60 Sekunden. Ich bleibe bei dir, solange du es machst.`;
  }
  if (langCode === 'ja-JP') {
    return `${basePlan.firstStep} まずは60秒だけやってみましょう。やっている間、そばにいます。`;
  }
  return basePlan.spokenResponse;
}

export function useVoiceAgent(options: UseVoiceAgentOptions = {}) {
  const [visualState, setVisualState] = useState<VoiceVisualState>('idle');
  const [conversationState, setConversationState] = useState<ConversationState>('IDLE');
  const dispatchVoiceEvent = useCallback((ev: Parameters<typeof transitionConversationState>[1]) => {
    setConversationState((prev) => transitionConversationState(prev, ev));
  }, []);
  const [isConnected, setIsConnected] = useState(false);
  const [audioEnergy, setAudioEnergy] = useState(0);
  const lastAudioPushRef = useRef(0);
  const lastAudioOverallRef = useRef(0);
  const [audioBands, setAudioBands] = useState<AudioSpectrumBands>({
    low: 0,
    mid: 0,
    high: 0,
    overall: 0,
  });

  /** Hot audio path: at most ~20 React updates/s, and only when the level meaningfully changed.
   *  The orb scene smooths between updates with frame-rate independent easing. */
  const pushAudioLevels = useCallback((overall: number, bands?: { low: number; mid: number; high: number }) => {
    const now = performance.now();
    if (now - lastAudioPushRef.current < 50) return;
    if (Math.abs(overall - lastAudioOverallRef.current) < 0.012) return;
    lastAudioPushRef.current = now;
    lastAudioOverallRef.current = overall;
    setAudioEnergy(overall);
    if (bands) setAudioBands({ ...bands, overall });
  }, []);
  const [partialUserTranscript, setPartialUserTranscript] = useState('');
  const [liveSpokenText, setLiveSpokenText] = useState('');
  const liveSpokenTextRef = useRef('');
  const wordBoundariesRef = useRef<WordBoundary[]>([]);
  const pendingSpeechTextRef = useRef<string>('');
  const fullReplyTextRef = useRef<string>('');
  const speechAudioStartTimeRef = useRef<number>(0);
  const expectedAudioDurationMsRef = useRef<number>(0);
  const replyDoneReceivedRef = useRef<boolean>(false);
  const playbackClockLockedRef = useRef<boolean>(false);
  /** where in the player's timeline (ms of audio rendered since the call began) this reply's first sample plays */
  const replyStartPositionMsRef = useRef<number>(0);
  /** consecutive playback reports saying the player has stopped, while a finished reply is still shown as speaking */
  const stoppedReportsRef = useRef<number>(0);
  const replyEpochRef = useRef<number>(0);
  const interruptedAtRef = useRef<number>(0);
  const captionTickerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [transcripts, setTranscripts] = useState<VoiceTranscriptEntry[]>(() => {
    if (typeof window === 'undefined') return [];
    return loadActiveSession()?.transcripts ?? [];
  });

  // Save active conversation turns to local active session
  useEffect(() => {
    if (typeof window === 'undefined') return;
    saveActiveSession({ transcripts: transcripts.map(({ imageUrl: _picture, ...rest }) => rest) }); // pictures are never saved
  }, [transcripts]);
  const transcriptsRef = useRef(transcripts);
  transcriptsRef.current = transcripts;
  const visionFrameRef = useRef<string | null>(null);
  const askAboutPictureRef = useRef<((text: string, image: string, o?: { glance?: boolean }) => Promise<void>) | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [streamingAnalysis, setStreamingAnalysis] = useState<RealtimeStreamingAnalysis | null>(null);
  const [isHandsFreePaused, setIsHandsFreePaused] = useState(false);
  const [selectedLanguage, setSelectedLanguageState] = useState<string>('auto');
  const selectedLanguageRef = useRef<string>('auto');
  const lastReplyLangRef = useRef<string>('en');
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('stay_selected_language');
      if (saved && saved !== 'auto') {
        setSelectedLanguageState(saved);
        selectedLanguageRef.current = saved;
      }
    } catch {
      // private mode: auto
    }
  }, []);
  const [detectedLanguageCode, setDetectedLanguageCode] = useState<string>('en-GB');
  const [selectedVoice, setSelectedVoiceState] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      try {
        return localStorage.getItem('stay_selected_voice') || 'anna';
      } catch {
        return 'anna';
      }
    }
    return 'anna';
  });
  const selectedVoiceRef = useRef<string>(selectedVoice);
  const [topicShape, setTopicShape] = useState<number>(0);
  const [generativeShape, setGenerativeShape] = useState<GenerativeShapeSpec | null>(null);
  const [orbColorTheme, setOrbColorTheme] = useState<OrbColorTheme>('default');
  const [activeGame, setActiveGame] = useState<'simon' | 'gonogo' | 'wordrally'>('simon');
  const [gameDifficulty, setGameDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');

  const synthesizeShapeByConcept = useCallback((conceptOrSeed: string | number) => {
    if (typeof conceptOrSeed === 'number') {
      const spec = buildProceduralBillionShape(conceptOrSeed);
      setGenerativeShape(spec);
      setTopicShape(8);
      return spec;
    }
    const spec =
      synthesizeGenerativeShape(conceptOrSeed) ||
      buildProceduralBillionShape(conceptOrSeed, conceptOrSeed);
    setGenerativeShape(spec);
    setTopicShape(8);
    return spec;
  }, []);

  const setSelectedLanguage = useCallback((lang: string) => {
    setSelectedLanguageState(lang);
    selectedLanguageRef.current = lang;
    try {
      window.localStorage.setItem('stay_selected_language', lang);
    } catch {
      // private mode: not remembered
    }
    if (lang !== 'auto') {
      setDetectedLanguageCode(lang);
    }
    if (speechRecRef.current) {
      try {
        speechRecRef.current.lang =
          lang !== 'auto'
            ? lang
            : typeof navigator !== 'undefined' && navigator.language
            ? navigator.language
            : 'en-GB';
      } catch {
        // ignore
      }
    }
    const nextVoice = personaAfterLanguageChange(selectedVoiceRef.current, lang === 'auto' ? (typeof navigator !== 'undefined' && navigator.language) || 'en' : lang);
    const voiceChanged = nextVoice !== selectedVoiceRef.current;
    if (voiceChanged) {
      selectedVoiceRef.current = nextVoice;
      setSelectedVoiceState(nextVoice);
    }
    const ws = wsRef.current;
    const wsLive = !!ws && ws.readyState === WebSocket.OPEN && sessionReadyRef.current;
    const onBrowserEngine = !wsLive && !!speechRecRef.current;
    const agentCanHear = lang === 'auto' || isAgentVerifiedLanguage(lang);
    if (wsLive && ws && !voiceChanged && agentCanHear) {
      {
        const langMatch = SUPPORTED_LANGUAGES.find((l) => l.code === lang);
        const label = langMatch ? langMatch.label : lang;
        ws.send(
          JSON.stringify({
            type: 'session.update',
            session: { input: { language_codes: lang !== 'auto' && isAgentVerifiedLanguage(lang) ? [lang.split('-')[0].toLowerCase()] : [] } },
          })
        );
        ws.send(
          JSON.stringify({
            type: 'conversation.message',
            role: 'system',
            content:
              lang === 'auto'
                ? 'Match whatever language the user speaks, including mid-conversation switches.'
                : `The user switched their spoken language to ${label}. Reply in ${label}.`,
          })
        );
      }
    } else if ((wsLive && (voiceChanged || !agentCanHear)) || (onBrowserEngine && agentCanHear)) {
      // route changes (agent <-> browser engine) and immutable voice changes need a clean restart
      restartVoiceRef.current?.();
    } else if (speechRecRef.current) {
      try {
        speechRecRef.current.abort(); // onend restarts recognition with the new lang tag
      } catch {
        // ignore
      }
    }
  }, []);

  const setSelectedVoice = useCallback((query: string): VoicePersona | null => {
    const persona = resolvePersona(query, selectedVoiceRef.current);
    if (!persona) return null;
    setSelectedVoiceState(persona.id);
    selectedVoiceRef.current = persona.id;
    const convLang = (selectedLanguageRef.current === 'auto' ? (typeof navigator !== 'undefined' ? navigator.language : 'en') : selectedLanguageRef.current).split('-')[0].toLowerCase();
    if (persona.lang !== convLang) setSelectedLanguage(SUPPORTED_LANGUAGES.find((l) => l.code.startsWith(persona.lang))?.code ?? persona.lang);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('stay_selected_voice', persona.id);
        localStorage.setItem('stay_persona_id', persona.id);
        window.dispatchEvent(new CustomEvent('stay-voice-changed', { detail: { voiceId: persona.id } }));
      } catch {
        // ignore
      }
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    }
    optionsRef.current.onShapeRequested?.(persona.shape);
    // output.voice is immutable once the session is ready (immutable_field), so restart cleanly to apply it.
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && sessionReadyRef.current) {
      restartVoiceRef.current?.();
    }
    if (speechRecRef.current) {
      try {
        speechRecRef.current.lang = persona.voices[0]?.locale || (selectedLanguageRef.current !== 'auto' ? selectedLanguageRef.current : 'en-US');
      } catch {
        // ignore
      }
    }
    return persona;
  }, [setSelectedLanguage]);

  const [userMemory, setUserMemory] = useState<UserMemoryProfile>(() => {
    try {
      return loadUserMemory();
    } catch {
      return {
        name: null,
        roleOrField: null,
        coreTriggers: [],
        knownStrengths: [],
        facts: [],
        recentSessionsSummary: [],
        lastActive: new Date().toISOString(),
      };
    }
  });

  // which voices this device and these settings can speak with (browser voices load asynchronously)
  useEffect(() => {
    void refreshTtsCaps();
  }, []);

  const wsRef = useRef<WebSocket | null>(null);
  const restartVoiceRef = useRef<(() => void) | null>(null);
  // Reply time as this device experiences it: the server heard you stop -> the first reply audio arrives here.
  const speechStoppedAtRef = useRef(0);
  const lastLoudAtRef = useRef(0);
  /** What the person last said, so a saved memory can be checked against it (the model must not invent facts about them). */
  const lastUserSaidRef = useRef('');
  const lastUserSaidTimeRef = useRef(0);
  // Fast voice (beta): own speech-to-text + chat model + text-to-speech instead of the managed Voice Agent.
  const [fastVoice, setFastVoiceState] = useState(true);
  const fastVoiceRef = useRef(true);
  const fastDisabledRef = useRef(false);
  const [voiceEngine, setVoiceEngine] = useState<'fast' | 'agent' | null>(null);
  const [transportInfo, setTransportInfo] = useState<VoiceTransportInfo>({
    mode: 'assemblyai',
    label: 'AssemblyAI voice',
    sttModel: 'universal-3-6-pro',
    ttsModel: 'assemblyai-tts-1',
    voiceId: 'aai-anna',
    sttSampleRate: 16000,
    ttsSampleRate: 24000,
    lastCloseCode: null,
  });
  useEffect(() => {
    try {
      const on = window.localStorage.getItem('stay_fast_voice') !== '0'; // fast voice is the default; '0' means the person turned it off
      fastVoiceRef.current = on;
      setFastVoiceState(on);
    } catch {
      fastVoiceRef.current = true;
      setFastVoiceState(true);
    }
  }, []);
  const [replyTimes, setReplyTimes] = useState<number[]>([]);
  // All-day companion: when a session ends on its own (3-hour cap, network drop), quietly start the next one.
  const [companionMode, setCompanionModeState] = useState(false);
  const companionRef = useRef(false);
  const renewingRef = useRef(false);
  const renewAttemptsRef = useRef(0);
  /** a connection that fails before it is ready (a busy account, a dropped handshake) is tried again with fresh tokens, twice */
  const connectRetriesRef = useRef(0);
  useEffect(() => {
    try {
      const on = window.localStorage.getItem('stay_companion') === '1';
      companionRef.current = on;
      setCompanionModeState(on);
    } catch {
      // private mode: off
    }
  }, []);
  const setFastVoice = useCallback((on: boolean) => {
    fastVoiceRef.current = on;
    setFastVoiceState(on);
    try {
      window.localStorage.setItem('stay_fast_voice', on ? '1' : '0');
    } catch {
      // not persisted
    }
    if (wsRef.current) restartVoiceRef.current?.(); // switch engines now if a session is live
  }, []);
  const setCompanionMode = useCallback((on: boolean) => {
    companionRef.current = on;
    setCompanionModeState(on);
    try {
      window.localStorage.setItem('stay_companion', on ? '1' : '0');
    } catch {
      // not persisted
    }
  }, []);
  const playbackGainRef = useRef<GainNode | null>(null);
  const duckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionReadyRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const backchannelTimerRef = useRef<NodeJS.Timeout | null>(null);
  const speechStartTimeRef = useRef<number>(0);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaStreamSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const pcmPlayerRef = useRef<ContinuousPcmPlayer | null>(null);
  const localBargeInRef = useRef(new LocalBargeIn());
  /**
   * The person started talking over Stay: Stay pauses where it is (it used to only get quieter and keep talking under them), and carries
   * on from the same word if it was only "mm-hm", a cough or its own echo. A real turn cancels the reply as before. The captions'
   * clock is moved on by the time spent paused, so the words stay in step. With the test flag on, the moment of pausing is recorded.
   */
  const heldSinceRef = useRef(0);
  const duckPlayback = useCallback((on: boolean) => {
    const player = pcmPlayerRef.current;
    if (!player) return;
    if (on && heldSinceRef.current === 0) {
      heldSinceRef.current = performance.now();
      player.setHeld(true);
    } else if (!on && heldSinceRef.current > 0) {
      const pausedMs = performance.now() - heldSinceRef.current;
      heldSinceRef.current = 0;
      if (speechAudioStartTimeRef.current > 0) speechAudioStartTimeRef.current += pausedMs;
      player.setHeld(false);
    }
    const w = window as unknown as { __stayFastDebug?: boolean; __stayDucks?: number[] };
    if (on && w.__stayFastDebug) (w.__stayDucks ??= []).push(Date.now());
  }, []);
  /** the greeting being sent carries the AI line; it counts as told only once the session is up (a failed connect is retried) */
  const disclosurePendingRef = useRef(false);
  const speechRecRef = useRef<any>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPlaybackTimeRef = useRef<number>(0);
  const pendingToolResultsRef = useRef<
    Array<{ call_id: string; result: string; is_error: boolean }>
  >([]);
  const medicationSuppressionRef = useRef(false);
  const handsFreePausedRef = useRef(false);
  const isAssistantSpeakingRef = useRef(false);
  const speechAccumulatorRef = useRef('');
  const speechFinalizeTimerRef = useRef<NodeJS.Timeout | null>(null);
  const assistantCooldownTimerRef = useRef<NodeJS.Timeout | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // Voice brain dump (listening mode). Deps are lambdas: they reach helpers defined further down at call time.
  const dumpCapture = useDumpCapture({
    setCapture: (on) => {
      const ws = wsRef.current as unknown;
      if (ws instanceof FastSocket) ws.send(JSON.stringify({ type: 'capture.mode', on }));
      else if (on) injectContext('Brain dump in progress. Stay completely silent and call no tools until told to stop.');
    },
    speakExact: (text) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && sessionReadyRef.current) {
        const body = (ws as unknown) instanceof FastSocket ? { type: 'reply.say', text } : { type: 'reply.create', instructions: `Say exactly this, word for word, and nothing else: ${text}` };
        ws.send(JSON.stringify(body));
      } else speakDeterministicBoundary(text, undefined, true);
    },
    stopPlayback: () => stopPlaybackQueue(),
    note: (content) => void injectContext(content),
    showSheet: () => optionsRef.current.onShowDumpRequested?.(),
    todayChanged: () => optionsRef.current.onTodayChanged?.(),
    crisis: (message) => {
      disconnectVoiceSession();
      optionsRef.current.onCrisisDetected?.(message);
    },
    medication: (message) => optionsRef.current.onMedicalBoundaryDetected?.(message),
    isManagedAgent: () => !!wsRef.current && !((wsRef.current as unknown) instanceof FastSocket),
    isLive: () => !!wsRef.current && wsRef.current.readyState === WebSocket.OPEN && sessionReadyRef.current,
  });
  const dumpApiRef = useRef(dumpCapture);
  dumpApiRef.current = dumpCapture;
  /** What the last app tool call did, so the next spoken confirmation can be checked against it. */
  const lastToolRef = useRef<(ToolOutcome & { at: number; checked: boolean }) | null>(null);

  const playEarcon = useCallback((type: 'pause' | 'resume' | 'chime') => {
    if (typeof window === 'undefined') return;
    try {
      const ctx = audioCtxRef.current || new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      if (type === 'pause') {
        osc.frequency.setValueAtTime(520, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(330, ctx.currentTime + 0.22);
      } else if (type === 'resume') {
        osc.frequency.setValueAtTime(380, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(640, ctx.currentTime + 0.22);
      } else {
        osc.frequency.setValueAtTime(660, ctx.currentTime);
      }
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.26);
    } catch {
      // ignore
    }
  }, []);

  const toggleHandsFreeMute = useCallback(() => {
    handsFreePausedRef.current = !handsFreePausedRef.current;
    setIsHandsFreePaused(handsFreePausedRef.current);
    if (handsFreePausedRef.current) {
      setVisualState('idle');
      playEarcon('pause');
    } else {
      setVisualState('listening');
      playEarcon('resume');
    }
  }, [playEarcon]);

  // Paused listening: the mic keeps streaming to the fast socket, which drops everything except a wake phrase ("hey stay", "resume").
  // It is told here, at the one place the paused state changes, and again when a new session is ready.
  useEffect(() => {
    const ws = wsRef.current as unknown;
    if (ws instanceof FastSocket && ws.readyState === WebSocket.OPEN && sessionReadyRef.current) ws.send(JSON.stringify({ type: 'listening.pause', on: isHandsFreePaused }));
  }, [isHandsFreePaused]);

  const stopPlaybackQueue = useCallback(() => {
    localBargeInRef.current.reset();
    pcmPlayerRef.current?.cancelReply('stopPlaybackQueue');
    isAssistantSpeakingRef.current = false;
    if (assistantCooldownTimerRef.current) {
      clearTimeout(assistantCooldownTimerRef.current);
      assistantCooldownTimerRef.current = null;
    }
    if (speechFinalizeTimerRef.current) {
      clearTimeout(speechFinalizeTimerRef.current);
      speechFinalizeTimerRef.current = null;
    }
    speechAccumulatorRef.current = '';
    replyEpochRef.current += 1;
    if (captionTickerRef.current) {
      clearInterval(captionTickerRef.current);
      captionTickerRef.current = null;
    }
    speechAudioStartTimeRef.current = 0;
    expectedAudioDurationMsRef.current = 0;
    replyDoneReceivedRef.current = false;
    playbackClockLockedRef.current = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    for (const source of activeSourcesRef.current) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // already stopped
      }
    }
    activeSourcesRef.current.clear();
    lipSyncBus.reset();
    if (audioCtxRef.current) {
      nextPlaybackTimeRef.current = audioCtxRef.current.currentTime;
    }
  }, []);

  const triggerConversationalBackchannel = useCallback(() => {
    if (handsFreePausedRef.current || !sessionReadyRef.current) return;
    // Silent visual pulse: attunes to user pause without playing audio tone that could feedback into microphone
    setVisualState('backchannel');
    setTimeout(() => {
      setVisualState((prev) => (prev === 'backchannel' ? 'listening' : prev));
    }, 750);
  }, []);

  const speakDeterministicBoundary = useCallback((text: string, explicitLangCode?: string, force = false) => {
    if (typeof window === 'undefined') return;
    // One voice at a time: while the live agent is connected, only the fixed safety boundary may use the browser voice.
    const liveWs = wsRef.current;
    if (!force && liveWs && liveWs.readyState === WebSocket.OPEN && sessionReadyRef.current) return;

    // Record to conversational transcript feed
    if (text.trim()) {
      setTranscripts((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'agent' && last.text === text.trim()) return prev;
        return [
          ...prev,
          {
            id: `agent-${Date.now()}`,
            role: 'agent',
            text: text.trim(),
            timestamp: new Date().toISOString(),
          },
        ];
      });
    }

    // 1. Play soft clinical boundary tone if audio context is active
    if (audioCtxRef.current && audioCtxRef.current.state === 'running') {
      try {
        const ctx = audioCtxRef.current;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(520, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(390, ctx.currentTime + 0.22);
        gain.gain.setValueAtTime(0.12, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.28);
      } catch {
        // ignore audio tone failure
      }
    }

    // 2. Play spoken audio via browser SpeechSynthesis with dynamic fluid wave pulsing & progressive word sync
    const words = text.trim().split(/\s+/).filter(Boolean);
    const localEpoch = ++replyEpochRef.current;
    isAssistantSpeakingRef.current = true;
    if (assistantCooldownTimerRef.current) {
      clearTimeout(assistantCooldownTimerRef.current);
      assistantCooldownTimerRef.current = null;
    }
    setVisualState('speaking');
    dispatchVoiceEvent({ type: 'assistant_started' });
    const firstWord = words[0] ?? '';
    liveSpokenTextRef.current = firstWord;
    setLiveSpokenText(firstWord);

    if (captionTickerRef.current) {
      clearInterval(captionTickerRef.current);
      captionTickerRef.current = null;
    }
    let wordIdx = 1;
    captionTickerRef.current = setInterval(() => {
      if (replyEpochRef.current !== localEpoch) return;
      if (wordIdx < words.length) {
        wordIdx += 1;
        const partial = words.slice(0, wordIdx).join(' ');
        if (partial.length > liveSpokenTextRef.current.length) {
          liveSpokenTextRef.current = partial;
          setLiveSpokenText(partial);
        }
      } else {
        if (captionTickerRef.current) {
          clearInterval(captionTickerRef.current);
          captionTickerRef.current = null;
        }
      }
    }, 180);

    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        const detectedLang =
          explicitLangCode || detectTextLanguage(text, selectedLanguageRef.current);
        const persona = personaById(selectedVoiceRef.current);
        const synthVoices = window.speechSynthesis.getVoices();
        const voiceConfig = resolvePersonaBrowserSpeech(synthVoices, persona, detectedLang);
        utterance.lang = voiceConfig.lang || detectedLang;
        if (voiceConfig.voice) {
          const matchedNative = synthVoices.find((v) => v.name === voiceConfig.voice?.name);
          if (matchedNative) utterance.voice = matchedNative;
        }
        utterance.rate = voiceConfig.rate;
        utterance.pitch = voiceConfig.pitch;
        utterance.onboundary = (e) => {
          if (replyEpochRef.current !== localEpoch) return;
          if (e.name === 'word') {
            const rawEnd = e.charIndex + (e.charLength || 1);
            const trailingPunct = text.slice(rawEnd).match(/^[.,!?;:'")\]]+/);
            const endIdx = rawEnd + (trailingPunct ? trailingPunct[0].length : 0);
            const revealed = text.slice(0, endIdx).trim();
            if (revealed && revealed.length > liveSpokenTextRef.current.length) {
              liveSpokenTextRef.current = revealed;
              setLiveSpokenText(revealed);
            }
          }
        };

        let energyTimer: NodeJS.Timeout | null = null;
        utterance.onstart = () => {
          if (replyEpochRef.current !== localEpoch) return;
          isAssistantSpeakingRef.current = true;
          setVisualState('speaking');
          let frame = 0;
          energyTimer = setInterval(() => {
            frame++;
            const syllableWave = Math.sin(frame * 0.45) * 0.5 + 0.5;
            const sibilantNoise = Math.random() > 0.75 ? Math.random() * 0.55 : 0.05;
            const low = 0.25 + syllableWave * 0.45;
            const mid = 0.2 + Math.random() * 0.35;
            const high = sibilantNoise;
            const overall = low * 0.5 + mid * 0.3 + high * 0.2;
            setAudioBands({ low, mid, high, overall });
            setAudioEnergy(overall);
          }, 75);
        };

        const cleanup = () => {
          if (energyTimer) clearInterval(energyTimer);
          if (replyEpochRef.current === localEpoch) {
            if (captionTickerRef.current) {
              clearInterval(captionTickerRef.current);
              captionTickerRef.current = null;
            }
            liveSpokenTextRef.current = text;
            setLiveSpokenText(text);
            dispatchVoiceEvent({ type: 'assistant_stopped', reason: 'finished' });
          }
          // 400ms acoustic cooldown so mic doesn't capture trailing speaker room echo
          assistantCooldownTimerRef.current = setTimeout(() => {
            isAssistantSpeakingRef.current = false;
            assistantCooldownTimerRef.current = null;
          }, 400);
          const liveWs = wsRef.current;
          const isWsLive = Boolean(liveWs && liveWs.readyState === WebSocket.OPEN && sessionReadyRef.current);
          setVisualState(isWsLive ? 'listening' : 'idle');
          setAudioEnergy(0.05);
          setAudioBands({ low: 0, mid: 0, high: 0, overall: 0.05 });
        };
        utterance.onend = cleanup;
        utterance.onerror = cleanup;

        window.speechSynthesis.speak(utterance);
      } catch {
        const liveWs = wsRef.current;
        const isWsLive = Boolean(liveWs && liveWs.readyState === WebSocket.OPEN && sessionReadyRef.current);
        setVisualState(isWsLive ? 'listening' : 'idle');
      }
    }
  }, []);

  const scheduleAgentPcmChunk = useCallback((base64Audio: string) => {
    if (pcmPlayerRef.current) {
      pcmPlayerRef.current.enqueuePcm16(base64Audio, { sampleRate: 24000 });
      return;
    }
    const ctx = audioCtxRef.current;
    if (!ctx) return;

    const pcm16 = base64ToInt16Array(base64Audio);
    if (pcm16.length === 0) return;

    const float32 = new Float32Array(pcm16.length);
    let sumSq = 0;
    for (let i = 0; i < pcm16.length; i++) {
      const sample = pcm16[i] / 0x8000;
      float32[i] = sample;
      sumSq += sample * sample;
    }
    const rms = Math.min(1, Math.sqrt(sumSq / pcm16.length) * 3.8);
    pushAudioLevels(rms);

    const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(playbackGainRef.current ?? ctx.destination);
    if (analyserRef.current) {
      source.connect(analyserRef.current);
    }

    const startAt = Math.max(ctx.currentTime + 0.015, nextPlaybackTimeRef.current);
    source.start(startAt);
    nextPlaybackTimeRef.current = startAt + audioBuffer.duration;
    // mouth sync for the orb's figure: after the audio is scheduled, so it can never delay playback
    lipSyncBus.attachClock(ctx);
    lipSyncBus.pushChunk(startAt, float32, 24000);

    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setAudioEnergy(0.05);
        setAudioBands({ low: 0, mid: 0, high: 0, overall: 0.05 });
      }
    };
  }, []);

  const disconnectVoiceSession = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
    dumpApiRef.current.rescue(); // a dump in progress is kept, not lost
    if (pcmPlayerRef.current) {
      try {
        pcmPlayerRef.current.destroy();
      } catch {
        // ignore
      }
      pcmPlayerRef.current = null;
    }
    sessionReadyRef.current = false;
    stopPlaybackQueue();

    if (speechRecRef.current) {
      try {
        speechRecRef.current.abort();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }

    if (mediaStreamSourceRef.current) {
      try {
        mediaStreamSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      mediaStreamSourceRef.current = null;
    }

    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.port.onmessage = null;
        signalBus.reset(); // capture has stopped: no visual may keep listening
        workletNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      workletNodeRef.current = null;
    }

    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }

    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'session.end' }));
        }
        ws.close();
      } catch {
        // ignore
      }
    }

    if (backchannelTimerRef.current) {
      clearTimeout(backchannelTimerRef.current);
      backchannelTimerRef.current = null;
    }
    analyserRef.current = null;
    lipSyncBus.reset(); // a closed AudioContext's clock stops, so nothing may stay "audible"
    setAudioBands({ low: 0, mid: 0, high: 0, overall: 0 });

    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }

    setIsConnected(false);
    setAudioEnergy(0);
    setPartialUserTranscript('');
    setVisualState('idle');
    dispatchVoiceEvent({ type: 'disconnect' });
  }, [stopPlaybackQueue, dispatchVoiceEvent]);

  // Words the device rules let through are also read by the server's check (askServer.ts); it can only add the help panel
  const replyHoldRef = useRef(createReplyHold());
  const askServerAboutRisk = useCallback(
    (text: string) => {
      const check = serverSeesCrisis(text);
      replyHoldRef.current.wait(check); // the standard voice's reply waits for the answer (holdReply.ts)
      void check.then((risk) => {
        if (!risk) return;
        disconnectVoiceSession();
        optionsRef.current.onCrisisDetected?.(crisisMessage());
      });
    },
    [disconnectVoiceSession],
  );

  /** Runs one action requested by the agent's single app tool. Never deletes data: delete_data only opens the confirm screen. */
  const runAppAction = useCallback(
    (args: AppActionArgs): Record<string, unknown> => {
      const o = optionsRef.current;
      const value = String(args.value ?? '').trim();
      const lower = value.toLowerCase();
      if (AGENTIC_ACTIONS.has(args.action)) {
        const r = runAgenticAction(args, {
          now: () => new Date(),
          lastUserSaid: () => lastUserSaidRef.current,
          sessions: () => optionsRef.current.getSessions?.() ?? [],
          startTimer: (m, step) => optionsRef.current.onStartTimerRequested?.(m, step),
          proposePlan: (p) => optionsRef.current.onPlanProposed?.(p),
          todayChanged: () => optionsRef.current.onTodayChanged?.(),
          remindersChanged: () => optionsRef.current.onRemindersChanged?.(),
          note: (c) => void injectContext(c),
        });
        if (r) return r;
      }
      switch (args.action) {
        case 'open': {
          const screens: Record<string, [string, string]> = {
            today: ['/app/today', 'Today'], home: ['/app/today', 'Today'], history: ['/app/history', 'History'],
            report: ['/app/reports', 'Report'], reports: ['/app/reports', 'Report'], checkin: ['/app/treatment', 'Check-in'],
            'check-in': ['/app/treatment', 'Check-in'], settings: ['/app/settings', 'Settings'], privacy: ['/privacy', 'Privacy'],
          };
          if (lower === 'memory') { o.onShowMemoryRequested?.(); return { ok: true, opened: 'memory' }; }
          const panel = detectPanel(`open ${lower}`);
          if (panel) { o.onShowPanelRequested?.(panel); return { ok: true, opened: panel }; }
          if (lower === 'voice' || lower === 'voices') { o.onChangeVoiceRequested?.(); return { ok: true, opened: 'voices' }; }
          const hit = Object.entries(screens).find(([k]) => lower.includes(k));
          if (!hit) return { ok: false, error: 'unknown screen', say: 'I can only open my own screens: history, memory, your list, brain dump, routines or settings.' };
          o.onNavigateRequested?.(hit[1][0], hit[1][1]);
          return { ok: true, opened: hit[1][1] };
        }
        case 'ground': o.onGroundingRequested?.(); return { ok: true };
        case 'timer_start': {
          const m = Math.max(1, Math.min(60, Math.round(Number(args.minutes) || 20)));
          o.onStartTimerRequested?.(m, args.step || value || '');
          return { ok: true, minutes: m };
        }
        case 'timer_stop': o.onVoiceCommandDetected?.({ type: 'stop_timer' } as VoiceCommandAction); return { ok: true };
        case 'outcome': {
          const map: Array<[RegExp, SessionOutcome]> = [[/partly|part/, 'partly_started'], [/not|didn|no/, 'not_started'], [/paus|stop/, 'paused_or_stopped'], [/start|did|done|yes/, 'started']];
          const hit = map.find(([re]) => re.test(lower));
          if (!hit) return { ok: false, error: 'unknown outcome' };
          o.onOutcomeRecorded?.(hit[1]);
          return { ok: true, outcome: hit[1] };
        }
        case 'plan': {
          const plan = buildDeterministicCoachPlan({ taskText: value || args.step || 'this task', preferredMinutes: args.minutes });
          if (args.step) plan.firstStep = args.step;
          o.onPlanProposed?.(plan);
          return { ok: true, firstStep: plan.firstStep };
        }
        case 'shape': if (!value) return { ok: false }; o.onShapeRequested?.(value); return { ok: true };
        case 'color': {
          const themes = ['aurora', 'sunset', 'ocean', 'cyber', 'emerald', 'default'] as const;
          const t = themes.find((x) => lower.includes(x));
          if (!t) return { ok: false, error: 'unknown colour', options: themes };
          setOrbColorTheme(t);
          return { ok: true, colour: t };
        }
        case 'language': {
          if (/auto/.test(lower)) { setSelectedLanguage('auto'); return { ok: true, language: 'auto' }; }
          const l = SUPPORTED_LANGUAGES.find((x) => x.code !== 'auto' && (lower.includes(x.label.toLowerCase()) || lower.includes(x.nativeName.toLowerCase()) || lower === x.code.toLowerCase() || lower === x.code.split('-')[0]));
          if (!l) return { ok: false, error: 'unknown language' };
          setSelectedLanguage(l.code);
          return { ok: true, language: l.label };
        }
        case 'voice': {
          const p = value ? setSelectedVoice(value) : null;
          if (p) return { ok: true, voice: p.name, note: p.voiceLabel };
          // no name, or a name Stay does not have ("default", "friendly"): show the voices and say so, never fail silently
          o.onChangeVoiceRequested?.();
          return { ok: true, opened: 'voices', say: 'Here are the voices. Tap one to hear it.' };
        }
        case 'memory_add': {
          if (!value) return { ok: false };
          if (!MEMORY_CUE.test(lastUserSaidRef.current)) return { ok: false, error: 'not saved: the person did not ask to remember anything' };
          const fact = factFromUtterance(value, lastUserSaidRef.current);
          if (fact.length < 3) return { ok: false, error: 'say what to remember' };
          setUserMemory(addUserMemoryFact(fact));
          return { ok: true, saved: fact };
        }
        case 'memory_forget': {
          if (!value || /^(all|everything)$/.test(lower)) { o.onShowMemoryRequested?.(); return { ok: true, note: 'Opened memory; the user confirms clearing it there.' }; }
          const mem = loadUserMemory();
          const idx = mem.facts.findIndex((f) => f.toLowerCase().includes(lower) || lower.split(/\s+/).some((w) => w.length > 3 && f.toLowerCase().includes(w)));
          if (idx < 0) return { ok: false, error: 'nothing matched' };
          const removed = mem.facts[idx];
          setUserMemory(removeUserMemoryFact(idx));
          return { ok: true, forgot: removed };
        }
        case 'memory_show': {
          o.onShowMemoryRequested?.();
          const m = loadUserMemory();
          return { ok: true, facts: m.facts.slice(-6), name: m.name };
        }
        case 'park': {
          if (!value) return { ok: false, error: 'value must be the thought to park, e.g. call the dentist' };
          const list = parkThought(value);
          return { ok: true, parked: value.slice(0, 140), total: list.length };
        }
        case 'park_show': {
          o.onShowParkingRequested?.();
          return { ok: true, items: loadParked().slice(0, 6).map((i) => i.text) };
        }
        case 'dump': return { ok: true, quick: true, say: dumpApiRef.current.start() };
        case 'dump_end': {
          if (!dumpApiRef.current.isActive()) return { ok: false, error: 'no brain dump is running' };
          dumpApiRef.current.finish();
          return { ok: true, note: 'Sorting now; the sorted list is read back to the person.' };
        }
        case 'list_add': {
          if (!value) return { ok: false, error: 'value must be the item to add, e.g. buy milk' };
          addToday([{ text: value, bucket: 'today' }]);
          o.onTodayChanged?.();
          return { ok: true, added: value.slice(0, 80) };
        }
        case 'list_show': {
          o.onTodayChanged?.();
          return { ok: true, open: openToday(loadToday()).slice(0, 5).map((i) => i.text) };
        }
        case 'routine': {
          const r = findRoutine(value || '');
          if (!r) return { ok: false, error: 'no such routine', options: loadRoutines().map((x) => x.name) };
          o.onRoutineRequested?.(r.id);
          return { ok: true, routine: r.name, steps: r.steps.length, firstStep: r.steps[0].text };
        }
        case 'quiet': o.onToggleQuietModeRequested?.(); return { ok: true };
        case 'game': {
          const g = /word/.test(lower) ? 'wordrally' : /focus|go|stop|react/.test(lower) ? 'gonogo' : 'simon';
          const d = /hard/.test(lower) ? 'hard' : /easy/.test(lower) ? 'easy' : /medium/.test(lower) ? 'medium' : null;
          setTopicShape(5);
          setActiveGame(g);
          if (d) setGameDifficulty(d);
          return { ok: true, game: g, difficulty: d };
        }
        case 'pause': {
          handsFreePausedRef.current = true;
          setIsHandsFreePaused(true);
          setVisualState('idle');
          return { ok: true };
        }
        case 'export_data':
        case 'delete_data':
          o.onNavigateRequested?.('/app/settings', 'Settings');
          return { ok: true, note: 'Opened Settings. Data is only downloaded or deleted by the user pressing the button there.' };
        default: return { ok: false, error: 'unknown action' };
      }
    },
    [setSelectedVoice, setSelectedLanguage]
  );

  const handleClientToolCall = useCallback(
    (callId: string, name: string, rawArgs: Record<string, unknown>) => {
      try {
        if (name === 'propose_coaching_plan') {
          const parsed = ProposeCoachingPlanToolArgsSchema.parse(rawArgs);
          const plan = buildDeterministicCoachPlan({
            taskText: parsed.taskText,
            barrierType: parsed.barrierType as BarrierType,
            preferredStrategy: parsed.strategyKey as StrategyKey,
            preferredMinutes: parsed.timerMinutes,
          });
          plan.firstStep = parsed.firstStep;
          optionsRef.current.onPlanProposed?.(plan);
          pendingToolResultsRef.current.push({
            call_id: callId,
            result: JSON.stringify({ status: 'displayed_on_screen', firstStep: plan.firstStep }),
            is_error: false,
          });
          return;
        }

        if (name === 'start_focus_timer') {
          const parsed = StartFocusTimerToolArgsSchema.parse(rawArgs);
          optionsRef.current.onStartTimerRequested?.(parsed.minutes, parsed.firstStep);
          pendingToolResultsRef.current.push({
            call_id: callId,
            result: JSON.stringify({ status: 'timer_started', minutes: parsed.minutes }),
            is_error: false,
          });
          return;
        }

        if (name === 'record_session_outcome') {
          const parsed = RecordSessionOutcomeToolArgsSchema.parse(rawArgs);
          optionsRef.current.onOutcomeRecorded?.(parsed.outcome, parsed.helpfulRating);
          pendingToolResultsRef.current.push({
            call_id: callId,
            result: JSON.stringify({ status: 'outcome_logged', outcome: parsed.outcome }),
            is_error: false,
          });
          return;
        }

        if (name === 'app') {
          const result = runAppAction(rawArgs as unknown as AppActionArgs);
          lastToolRef.current = { action: String((rawArgs as { action?: unknown }).action ?? ''), result: result as ToolOutcome['result'], at: Date.now(), checked: false };
          const ws = wsRef.current;
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'tool.result', call_id: callId, result: JSON.stringify(result) }));
          }
          return;
        }

        if (name === 'show_shape') {
          const concept = String((rawArgs as { object?: unknown }).object ?? '').trim().slice(0, 40);
          if (concept) optionsRef.current.onShapeRequested?.(concept);
          pendingToolResultsRef.current.push({
            call_id: callId,
            result: JSON.stringify({ status: concept ? 'shape_shown' : 'ignored' }),
            is_error: false,
          });
          return;
        }

        if (name === 'predict_task_reality') {
          const parsed = PredictTaskRealityToolArgsSchema.parse(rawArgs);
          const calculation = calculateTaskReality(parsed.taskText);
          pendingToolResultsRef.current.push({
            call_id: callId,
            result: JSON.stringify(calculation),
            is_error: false,
          });
          return;
        }

        if (name === 'brainstorm_starter_angles') {
          const parsed = BrainstormStarterAnglesToolArgsSchema.parse(rawArgs);
          const brainstorm = brainstormStarterAngles(parsed.taskText);
          pendingToolResultsRef.current.push({
            call_id: callId,
            result: JSON.stringify(brainstorm),
            is_error: false,
          });
          return;
        }

        if (name === 'synthesize_task_path') {
          const parsed = SynthesizeTaskPathToolArgsSchema.parse(rawArgs);
          const path = synthesizeTaskPath(parsed.taskText);
          pendingToolResultsRef.current.push({
            call_id: callId,
            result: JSON.stringify(path),
            is_error: false,
          });
          return;
        }

        pendingToolResultsRef.current.push({
          call_id: callId,
          result: JSON.stringify({ error: `Unknown tool: ${name}` }),
          is_error: true,
        });
      } catch (err) {
        pendingToolResultsRef.current.push({
          call_id: callId,
          result: JSON.stringify({
            error: err instanceof Error ? err.message : 'Invalid tool arguments',
          }),
          is_error: true,
        });
      }
    },
    [runAppAction]
  );

  /**
   * A typed message with no live voice goes to the same brain as the voice: the chat route (its safety gates, its answers about Stay, the
   * model) and the same app tool. Judge and user reviews, 4 Nov 2026: without this, typed turns went to a local command parser and a plan
   * template ("Morphed into Timer (7-Fold AI Morph)!", "yes" read as a game move, the person's own sentence pasted into a step). The reply is
   * shown, not spoken: someone who types at 11pm has not asked for sound.
   */
  const textHistoryRef = useRef<Array<{ role: 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: unknown[]; tool_call_id?: string }>>([]);
  const chatByText = useCallback(
    async (clean: string) => {
      const add = (t: string) => setTranscripts((prev) => [...prev, { id: `agent-${Date.now()}`, role: 'agent', text: t, timestamp: new Date().toISOString() }]);
      const memory = loadUserMemory();
      const context = {
        localHour: new Date().getHours(),
        personal: [learningsPromptLine(loadLearnings()), memoryLine(memory), styleLine()].filter(Boolean).join(' ').slice(0, 600),
      };
      const ask = async (withTools: boolean) => {
        const res = await fetch('/api/voice/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...byokHeaders() },
          body: JSON.stringify({ messages: fitHistory(textHistoryRef.current.slice(-16)), withTools, context }),
          signal: AbortSignal.timeout(20_000), // a stalled network ends in an honest message, not an endless "Thinking" (QA review, 4 Nov 2026)
        });
        if ((res.headers.get('content-type') || '').includes('application/json')) {
          const j = (await res.json().catch(() => ({}))) as { safety?: string; message?: string };
          return { safety: j.safety, text: typeof j.message === 'string' ? j.message : honestFailureMessage('unavailable'), call: null };
        }
        let text = '';
        const call = { id: '', name: '', args: '' };
        for (const line of (await res.text()).split('\n')) {
          if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
          try {
            const delta = (JSON.parse(line.slice(6)) as { choices?: Array<{ delta?: { content?: string | null; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> } }> }).choices?.[0]?.delta;
            if (delta?.content) text += delta.content;
            for (const tc of delta?.tool_calls ?? []) {
              call.id ||= tc.id ?? '';
              call.name ||= tc.function?.name ?? '';
              call.args += tc.function?.arguments ?? '';
            }
          } catch {
            // a line that is not JSON: skip it
          }
        }
        return { safety: undefined, text: stripThink(text).trim(), call: call.name ? call : null };
      };

      textHistoryRef.current = [...textHistoryRef.current, { role: 'user' as const, content: clean }].slice(-16);
      setVisualState('thinking');
      try {
        const first = await ask(true);
        if (first.safety === 'crisis' || first.safety === 'medication') {
          // the flagged words never travel to a reply model later; the server reads every unanswered message, so all of them go
          while (textHistoryRef.current.at(-1)?.role === 'user') textHistoryRef.current = textHistoryRef.current.slice(0, -1);
          return first.safety === 'crisis' ? optionsRef.current.onCrisisDetected?.(crisisMessage()) : add(MEDICAL_BOUNDARY_FIXED_MESSAGE);
        }
        let said = first.text;
        if (first.call && first.call.name === 'app') {
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(outcomeAsOpen(first.call.args, clean) ?? (first.call.args || '{}')) as Record<string, unknown>;
          } catch {
            args = {};
          }
          const result = runAppAction(args as unknown as AppActionArgs);
          const id = first.call.id || `call-${Date.now()}`;
          textHistoryRef.current = [
            ...textHistoryRef.current,
            { role: 'assistant' as const, content: null, tool_calls: [{ id, type: 'function', function: { name: 'app', arguments: JSON.stringify(args) } }] },
            { role: 'tool' as const, tool_call_id: id, content: JSON.stringify(result).slice(0, 1500) },
          ].slice(-16);
          const resultSay = typeof result.say === 'string' ? result.say : '';
          if (!said) said = resultSay || quickConfirmation(args.action, JSON.stringify(result), 'english') || (await ask(false)).text;
        }
        if (!said) said = honestFailureMessage('unavailable');
        // a failure line is shown but never kept in the history, so the model does not copy it next turn
        if (said !== honestFailureMessage('unavailable') && !/too many requests/i.test(said)) {
          textHistoryRef.current = [...textHistoryRef.current, { role: 'assistant' as const, content: said }].slice(-16);
        }
        add(said);
      } catch {
        add(honestFailureMessage('timeout'));
      } finally {
        setVisualState('idle');
      }
    },
    [runAppAction],
  );

  /** The newest frame of a shared screen or camera, passed to the live voice so a spoken "what do you see" can use it. */
  const setVisionFrame = useCallback((frame: string | null) => {
    visionFrameRef.current = frame;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && sessionReadyRef.current) ws.send(JSON.stringify({ type: 'input.image', image: frame }));
  }, []);

  /** A message with a picture while voice is not live (or a quiet glance): the vision model looks, the answer lands in the chat. */
  const askAboutPicture = useCallback(async (text: string, image: string, opts: { glance?: boolean } = {}) => {
    const add = (t: string) => setTranscripts((prev) => [...prev, { id: `agent-${Date.now()}`, role: 'agent', text: t, timestamp: new Date().toISOString() }]);
    const turns = transcriptsRef.current
      .filter((e) => e.role !== 'system')
      .slice(-6)
      .map((e) => ({ role: e.role === 'user' ? 'user' : 'assistant', content: e.text.slice(0, 400) }));
    const messages = opts.glance ? [...turns, { role: 'user', content: GLANCE_PROMPT }] : turns.at(-1)?.role === 'user' ? turns : [...turns, { role: 'user', content: text }];
    if (!opts.glance) setVisualState('thinking');
    try {
      const res = await fetch('/api/voice/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...byokHeaders(), 'x-stay-image': '1' },
        body: JSON.stringify({ messages, withTools: false, image, context: selectedLanguageRef.current === 'auto' ? undefined : { language: selectedLanguageRef.current } }),
      });
      if (!res.ok || !res.body) {
        // the server says why in plain words (see conversation/response.ts); show that, never an invented reply
        const msg = await res.json().then((j: { message?: unknown }) => (typeof j.message === 'string' ? j.message : '')).catch(() => '');
        throw new Error(msg || String(res.status));
      }
      // a safety gate answered instead of the model (crisis wording read from the picture, or an instruction about medication)
      if ((res.headers.get('content-type') || '').includes('application/json')) {
        const j = (await res.json().catch(() => ({}))) as { safety?: string };
        if (j.safety === 'crisis') return void optionsRef.current.onCrisisDetected?.(crisisMessage());
        if (j.safety === 'medication') return add(MEDICAL_BOUNDARY_FIXED_MESSAGE);
        if (!opts.glance) add(honestFailureMessage('vision'));
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let reply = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
          try {
            reply += JSON.parse(line.slice(6)).choices?.[0]?.delta?.content || '';
          } catch {
            // a partial line: the next read completes it
          }
        }
      }
      reply = stripThink(reply);
      if (opts.glance && (!reply || isQuietReply(reply))) return; // nothing to say: stay quiet
      add(reply || 'I could not make that out. Can you show me again?');
    } catch (e) {
      const said = (e as Error).message;
      if (!opts.glance) add(said && !/^\d+$/.test(said) ? said : honestFailureMessage('vision'));
    } finally {
      if (!opts.glance) setVisualState(wsRef.current ? 'listening' : 'idle');
    }
  }, []);
  askAboutPictureRef.current = askAboutPicture;

  const sendUserTextMessage = useCallback(
    (text: string, opts?: { skipLocalPlan?: boolean; image?: string }) => {
      const clean = text.trim();
      if (!clean) return false;

      // Prevent duplicate rapid submissions of the exact same message within 1200ms
      const now = Date.now();
      if (lastUserSaidRef.current === clean && (now - lastUserSaidTimeRef.current < 1200)) {
        return false;
      }
      lastUserSaidTimeRef.current = now;

      // 0. Safety first: crisis wording runs nothing else, no command, timer, memory or plan (safety review, 4 Nov 2026: "start a 5 minute
      // timer, I want to end my life" showed the help panel with a timer counting down behind it)
      if (detectCrisisSignal(clean).triggered) {
        lastUserSaidRef.current = clean;
        setTranscripts((prev) => [...prev, { id: `msg-${Date.now()}`, role: 'user', text: clean, timestamp: new Date().toISOString() }]);
        disconnectVoiceSession();
        optionsRef.current.onCrisisDetected?.(detectCrisisSignal(clean).message);
        return true;
      }

      askServerAboutRisk(clean); // commands, timers and a live voice below do not pass through the chat route

      // 0b. Paused: a typed "resume" or "hey stay" wakes listening (a bare "resume" means this only while paused)
      if (handsFreePausedRef.current && isResumePhrase(clean)) {
        handsFreePausedRef.current = false;
        setIsHandsFreePaused(false);
        setVisualState('listening');
        playEarcon('resume');
        return true;
      }

      // 1. Real-time multilingual auto-detection (Devanagari, Hangul, Romanized Hinglish/Korean, 32 languages)
      const autoDetectedLang = detectTextLanguage(clean, 'auto');
      const effectiveLang =
        selectedLanguageRef.current && selectedLanguageRef.current !== 'auto'
          ? selectedLanguageRef.current
          : autoDetectedLang;
      setDetectedLanguageCode(effectiveLang);
      if (selectedLanguageRef.current === 'auto' && autoDetectedLang !== 'en-GB' && speechRecRef.current) {
        try {
          speechRecRef.current.lang = autoDetectedLang;
        } catch {
          // ignore
        }
      }

      // 1b. A medication question gets the fixed boundary before any command or plan runs (same review)
      const medFirst = detectMedicationAdviceRequest(clean);
      if (medFirst.triggered) {
        lastUserSaidRef.current = clean;
        medicationSuppressionRef.current = true;
        stopPlaybackQueue();
        optionsRef.current.onMedicalBoundaryDetected?.(medFirst.message);
        setTranscripts((prev) => [
          ...prev,
          { id: `msg-${Date.now()}`, role: 'user', text: clean, timestamp: new Date().toISOString() },
          { id: `med-boundary-${Date.now()}`, role: 'agent', text: medFirst.message, timestamp: new Date().toISOString() },
        ]);
        speakDeterministicBoundary(medFirst.message, effectiveLang, true);
        return true;
      }

      // 2. Extract long-term memory from typed/spoken text
      lastUserSaidRef.current = clean;
      const { profile: updatedMemory, extractedFact } = extractMemoriesFromUtterance(clean);
      if (extractedFact) {
        setUserMemory(updatedMemory);
      }

      // 3. Detect topic-reactive dynamic shape & 1-Billion-Shape AI synthesis
      const genSpec = synthesizeGenerativeShape(clean);
      const topic = detectTopicShape(clean);
      if (genSpec && topic === 8) {
        setGenerativeShape(genSpec);
        setTopicShape(8);
      } else if (topic > 0) {
        setTopicShape(topic);
      }

      // 4. Multi-Intent Human Conversational Parser (executes simultaneous commands + task context)
      // a message that already carries a picture is a question about it: never read it as a command ("look at my screen" would reopen the panel)
      const multi = opts?.image ? { commands: [], conversationalContext: null, isMultiContext: false } : parseMultiIntentUtterance(clean);
      // Handled here, instantly and offline: a short "pause"/"resume", corrections ("scratch that"), and plain screen/panel asks ("show my
      // history"). Everything else goes to the model and its app tool, typed or spoken, so it is one brain (reviews, 4 Nov 2026: locally
      // parsed orb, game and timer commands turned "make it smaller" into an orb morph and "yes" into a game move, and "hold on, let me
      // think" paused the call).
      const shortCommand = clean.split(/\s+/).length <= 4;
      const liveNow = !!wsRef.current && wsRef.current.readyState === WebSocket.OPEN && sessionReadyRef.current;
      const hasPauseResume = multi.commands.some((c) => c.type === 'pause_listening' || c.type === 'resume_listening');
      const allSafeLocal = multi.commands.length > 0 && multi.commands.every((c) => LOCAL_SAFE_COMMANDS.has(c.type));
      if (multi.commands.length > 0 && allSafeLocal && (hasPauseResume ? shortCommand : !liveNow || multi.commands.some((c) => c.type === 'scratch_that' || c.type === 'change_that_to'))) {
        const isCorrection = multi.commands.some((c) => c.type === 'scratch_that' || c.type === 'change_that_to');
        if (!isCorrection) {
          setTranscripts((prev) => [
            ...prev,
            {
              id: `msg-${Date.now()}`,
              role: 'user',
              text: clean,
              timestamp: new Date().toISOString(),
            },
          ]);
        }

        const executedReplies: string[] = [];
        let shouldReturnEarly = !multi.conversationalContext;

        for (const cmd of multi.commands) {
          optionsRef.current.onVoiceCommandDetected?.(cmd);

          if (cmd.type === 'pause_listening') {
            handsFreePausedRef.current = true;
            setIsHandsFreePaused(true);
            setVisualState('idle');
            playEarcon('pause');
            return true;
          } else if (cmd.type === 'resume_listening') {
            handsFreePausedRef.current = false;
            setIsHandsFreePaused(false);
            setVisualState('listening');
            playEarcon('resume');
            return true;
          } else if (cmd.type === 'start_timer') {
            optionsRef.current.onStartTimerRequested?.(cmd.minutes, clean);
            playEarcon('chime');
            executedReplies.push(`Started a ${cmd.minutes}-minute timer.`);
          } else if (cmd.type === 'stop_timer') {
            playEarcon('pause');
            return true;
          } else if (cmd.type === 'record_outcome') {
            optionsRef.current.onOutcomeRecorded?.(cmd.outcome);
            playEarcon('chime');
            return true;
          } else if (cmd.type === 'change_voice') {
            setSelectedVoice(cmd.voiceId);
            playEarcon('chime');
            executedReplies.push(`Voice changed to ${cmd.voiceId}.`);
          } else if (cmd.type === 'change_language') {
            setSelectedLanguage(cmd.langCode);
            playEarcon('chime');
            executedReplies.push(`Language changed to ${cmd.langName}.`);
          } else if (cmd.type === 'open_voice_menu') {
            optionsRef.current.onChangeVoiceRequested?.();
            playEarcon('chime');
            return true;
          } else if (cmd.type === 'show_memory') {
            optionsRef.current.onShowMemoryRequested?.();
            playEarcon('chime');
            return true;
          } else if (cmd.type === 'show_history') {
            optionsRef.current.onShowHistoryRequested?.();
            playEarcon('chime');
            return true;
          } else if (cmd.type === 'show_panel') {
            optionsRef.current.onShowPanelRequested?.(cmd.panel);
            playEarcon('chime');
            return true;
          } else if (cmd.type === 'open_training') {
            optionsRef.current.onOpenTrainingRequested?.();
            playEarcon('chime');
            return true;
          } else if (cmd.type === 'close_modals') {
            optionsRef.current.onCloseModalsRequested?.();
            playEarcon('pause');
            return true;
          } else if (cmd.type === 'switch_view') {
            optionsRef.current.onSwitchViewRequested?.(cmd.mode);
            playEarcon('chime');
            return true;
          } else if (cmd.type === 'navigate') {
            optionsRef.current.onNavigateRequested?.(cmd.path, cmd.label);
            playEarcon('chime');
            return true;
          } else if (cmd.type === 'open_grounding') {
            optionsRef.current.onGroundingRequested?.();
            playEarcon('chime');
            return true;
          } else if (cmd.type === 'toggle_quiet_mode') {
            optionsRef.current.onToggleQuietModeRequested?.();
            playEarcon('chime');
            return true;
          } else if (cmd.type === 'start_game') {
            playEarcon('chime');
            setTopicShape(5);
            setActiveGame(cmd.game);
            if (cmd.difficulty) setGameDifficulty(cmd.difficulty);
            const gameTitle =
              cmd.game === 'gonogo'
                ? 'Go and stop'
                : cmd.game === 'wordrally'
                ? 'Word chain'
                : 'Pattern memory';
            executedReplies.push(
              cmd.difficulty
                ? `${gameTitle}, ${cmd.difficulty}. Watch the orb.`
                : `${gameTitle} is on the orb. Easy, medium or hard?`
            );
          } else if (cmd.type === 'set_game_difficulty') {
            playEarcon('chime');
            setTopicShape(5);
            setGameDifficulty(cmd.difficulty);
            executedReplies.push(
              `Difficulty set to ${cmd.difficulty}.`
            );
          } else if (cmd.type === 'game_action') {
            optionsRef.current.onVoiceCommandDetected?.(cmd);
            playEarcon('chime');
            executedReplies.push('Done.');
            shouldReturnEarly = true;
          } else if (cmd.type === 'change_orb_color') {
            playEarcon('chime');
            setOrbColorTheme(cmd.colorTheme);
            executedReplies.push(`Orb colour set to ${cmd.colorTheme}.`);
          } else if (cmd.type === 'change_orb_shape') {
            playEarcon('chime');
            setTopicShape(cmd.shapeId);
            executedReplies.push(`Orb shape changed to ${cmd.shapeLabel}.`);
          } else if (cmd.type === 'synthesize_billion_shape') {
            playEarcon('chime');
            const synthesized =
              synthesizeGenerativeShape(cmd.concept) ||
              buildProceduralBillionShape(cmd.concept, cmd.concept);
            setGenerativeShape(synthesized);
            optionsRef.current.onShapeRequested?.(cmd.concept);
            // Keep topicShape 5 if start_game was also triggered in the same sentence, otherwise set 8
            if (!multi.commands.some((c) => c.type === 'start_game')) {
              setTopicShape(8);
            }
            executedReplies.push(
              `Orb shape changed to ${synthesized.label}.`
            );
          } else if (cmd.type === 'web_research') {
            playEarcon('chime');
            setTopicShape(6);
            optionsRef.current.onWebResearchRequested?.(cmd.query);
            executedReplies.push(
              'I cannot search the web yet.'
            );
          } else if (cmd.type === 'calculate_time') {
            playEarcon('chime');
            const calculation = calculateTaskReality(clean);
            executedReplies.push(calculation.spokenSummary);
            shouldReturnEarly = true;
          } else if (cmd.type === 'brainstorm_angles') {
            playEarcon('chime');
            const brainstorm = brainstormStarterAngles(clean);
            executedReplies.push(
              'Three ways in:\n\n' +
                brainstorm.angles
                  .map((a, i) => `${i + 1}. ${a.name} (about ${a.timeSeconds} seconds)\n${a.prompt}`)
                  .join('\n\n')
            );
            shouldReturnEarly = true;
          } else if (cmd.type === 'synthesize_path') {
            playEarcon('chime');
            const path = synthesizeTaskPath(clean);
            executedReplies.push(
              `A path in three parts, about ${path.totalSprintMinutes} minutes in all:\n\n` +
                path.phases
                  .map((p) => `${p.phase}. ${p.name} (${p.durationMinutes} min)\n${p.action}`)
                  .join('\n\n')
            );
            shouldReturnEarly = true;
          } else if (cmd.type === 'clear_chat') {
            optionsRef.current.onClearChatRequested?.();
            setTranscripts([]);
            return true;
          } else if (cmd.type === 'scratch_that') {
            playEarcon('pause');
            setTranscripts((prev) => {
              const lastUserIdx = prev.map((p) => p.role).lastIndexOf('user');
              if (lastUserIdx !== -1) {
                return prev.slice(0, lastUserIdx);
              }
              return [];
            });
            executedReplies.push('Scratched that.');
            shouldReturnEarly = true;
          } else if (cmd.type === 'change_that_to') {
            playEarcon('chime');
            const newText = cmd.newText;
            lastUserSaidRef.current = newText;
            setTranscripts((prev) => {
              const lastUserIdx = prev.map((p) => p.role).lastIndexOf('user');
              const base = lastUserIdx !== -1 ? prev.slice(0, lastUserIdx) : prev;
              return [
                ...base,
                { id: `edit-${Date.now()}`, role: 'user', text: newText, timestamp: new Date().toISOString() }
              ];
            });
            const newPlan = buildDeterministicCoachPlan({ taskText: newText });
            const localized = buildLocalizedStayResponse(newText, effectiveLang, newPlan);
            optionsRef.current.onPlanProposed?.({ ...newPlan, spokenResponse: localized });
            executedReplies.push(`Changed to: ${newText}. ${localized}`);
            shouldReturnEarly = true;
          } else if (cmd.type === 'repeat_last') {
            playEarcon('chime');
            const lastAgentMsg = [...transcripts].reverse().find((t) => t.role === 'agent');
            const toRepeat = lastAgentMsg ? lastAgentMsg.text : 'I have not said anything yet.';
            executedReplies.push(`Here is what I said: ${toRepeat}`);
            shouldReturnEarly = true;
          } else if (cmd.type === 'show_what_heard') {
            playEarcon('chime');
            const heard = lastUserSaidRef.current || 'I have not heard anything recently.';
            executedReplies.push(`I heard: "${heard}".`);
            shouldReturnEarly = true;
          }
        }

        // If the user ALSO spoke about a real-world task/context in the same breath, address both like a human!
        if (!shouldReturnEarly && multi.conversationalContext && !opts?.skipLocalPlan) {
          const instantLocalPlan = buildDeterministicCoachPlan({ taskText: clean });
          const localizedSpoken = buildLocalizedStayResponse(clean, effectiveLang, instantLocalPlan);
          const combinedReply =
            executedReplies.length > 0
              ? `${executedReplies.join(' ')} ${localizedSpoken}`
              : localizedSpoken;
          const optimisticPlan: CoachPlanProposal = {
            ...instantLocalPlan,
            spokenResponse: combinedReply,
          };
          optionsRef.current.onPlanProposed?.(optimisticPlan);
          setTranscripts((prev) => [
            ...prev,
            {
              id: `multi-${Date.now()}`,
              role: 'agent',
              text: combinedReply,
              timestamp: new Date().toISOString(),
            },
          ]);
          speakDeterministicBoundary(combinedReply, effectiveLang);
          return true;
        }

        if (executedReplies.length > 0) {
          const combined = executedReplies.join(' ');
          setTranscripts((prev) => [
            ...prev,
            {
              id: `cmd-${Date.now()}`,
              role: 'agent',
              text: combined,
              timestamp: new Date().toISOString(),
            },
          ]);
          speakDeterministicBoundary(combined, effectiveLang);
          return true;
        }
      }

      setTranscripts((prev) => [
        ...prev,
        {
          id: `msg-${Date.now()}`,
          role: 'user',
          text: clean,
          timestamp: new Date().toISOString(),
          ...(opts?.image ? { imageUrl: opts.image } : {}),
        },
      ]);

      const crisis = detectCrisisSignal(clean);
      if (crisis.triggered) {
        disconnectVoiceSession();
        optionsRef.current.onCrisisDetected?.(crisis.message);
        return true;
      }

      const medBoundary = detectMedicationAdviceRequest(clean);
      if (medBoundary.triggered) {
        medicationSuppressionRef.current = true;
        stopPlaybackQueue();
        optionsRef.current.onMedicalBoundaryDetected?.(medBoundary.message);
        setTranscripts((prev) => [
          ...prev,
          {
            id: `med-boundary-${Date.now()}`,
            role: 'agent',
            text: medBoundary.message,
            timestamp: new Date().toISOString(),
          },
        ]);
        speakDeterministicBoundary(medBoundary.message, effectiveLang, true);
        return true;
      }

      if (dumpApiRef.current.handleUtterance(clean)) return true; // typed while a dump is open: it joins the dump

      // a question about Stay itself, typed without a live voice: the straight answer now (a live voice gets it from the chat route)
      if (!opts?.image && !(wsRef.current && wsRef.current.readyState === WebSocket.OPEN && sessionReadyRef.current)) {
        const about = answerAboutStay(clean);
        if (about) {
          setTranscripts((prev) => [...prev, { id: `about-${Date.now()}`, role: 'agent', text: about, timestamp: new Date().toISOString() }]);
          speakDeterministicBoundary(about, effectiveLang);
          return true;
        }
      }

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && sessionReadyRef.current) {
        ws.send(JSON.stringify({ type: 'conversation.message', role: 'user', content: clean, ...(opts?.image ? { image: opts.image } : {}) }));
        ws.send(JSON.stringify({ type: 'reply.create' }));
        return true;
      }

      // no live voice, but a picture came with the message: look at it and answer in the chat
      if (opts?.image) {
        void askAboutPictureRef.current?.(clean, opts.image);
        return true;
      }

      // The caller (the app screen) already makes the plan card for a typed task: a second reply would race it
      if (opts?.skipLocalPlan) return true;

      // A bare greeting: answered at once, free, no model call
      const isGreeting =
        /\b(?:hi|hello|hey|hiya|namaste|hola|bonjour|hallo|sup)\b/i.test(clean) ||
        /\b(?:how\s+are\s+you|how\s+are\s+you\s+doing|how's\s+it\s+going|what's\s+up|good\s+(?:morning|afternoon|evening))\b/i.test(clean);
      const isChoreTask = /\b(?:work|clean|email|write|read|study|tax|dishes|doc|report|homework|laundry|tidy|pay|call|send|finish|start|draft|fix|buy)\b/i.test(clean);
      if (isGreeting && !isChoreTask && clean.split(/\s+/).length <= 6) {
        const greetingReply = "Hey. Good to hear from you. What's on your mind?";
        setTranscripts((prev) => [...prev, { id: `agent-${Date.now()}`, role: 'agent', text: greetingReply, timestamp: new Date().toISOString() }]);
        speakDeterministicBoundary(greetingReply, effectiveLang);
        return true;
      }

      // no live voice: the same brain as the voice, in text (see chatByText)
      void chatByText(clean);
      return true;
    },
    [disconnectVoiceSession, stopPlaybackQueue, speakDeterministicBoundary, playEarcon, chatByText]
  );

  /** No ears at all: close what is open (the microphone included), and say so in words, so nobody waits at "Connecting". */
  const giveUpVoice = useCallback(
    (message: string) => {
      // a socket that is failing has its own close handling, and all-day mode reconnects there: only say what happened
      const ws = wsRef.current;
      if (ws && ws.readyState !== WebSocket.OPEN) return setErrorMessage(message);
      disconnectVoiceSession();
      setErrorMessage(message);
      setVisualState('error');
    },
    [disconnectVoiceSession],
  );

  const startNativeSpeechRecognition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const SpeechRecognition =
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any })
        .SpeechRecognition ||
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any })
        .webkitSpeechRecognition;

    if (!SpeechRecognition) {
      giveUpVoice('Live speech recognition is unavailable in this browser. You can type in the box below.');
      return;
    }

    try {
      if (speechRecRef.current) {
        try {
          speechRecRef.current.abort();
        } catch {
          // ignore
        }
      }

      const rec = new SpeechRecognition();
      speechRecRef.current = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang =
        selectedLanguageRef.current && selectedLanguageRef.current !== 'auto'
          ? selectedLanguageRef.current
          : typeof navigator !== 'undefined' && navigator.language
          ? navigator.language
          : 'en-US';

      // some browsers accept start() and then say nothing at all
      let started = false;
      // only once the microphone is already allowed: before that, the person may still be reading the browser's question
      const watchdog = !mediaStreamRef.current ? 0 : window.setTimeout(() => {
        if (!started && speechRecRef.current === rec) giveUpVoice(VOICE_UNAVAILABLE);
      }, 10_000);

      rec.onstart = () => {
        started = true;
        window.clearTimeout(watchdog);
        sessionReadyRef.current = true;
        setIsConnected(true);
        setVisualState('listening');
        playEarcon('resume');
      };

      rec.onresult = (event: any) => {
        if (handsFreePausedRef.current) return;
        let interim = '';
        let final = '';

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            final += event.results[i][0].transcript;
          } else {
            interim += event.results[i][0].transcript;
          }
        }

        const cleanInterim = interim.trim();
        const cleanFinal = final.trim();

        // 1. ACOUSTIC ECHO SUPPRESSION: If assistant is actively speaking, ignore mic capture of speaker output
        // UNLESS the user explicitly utters a deliberate barge-in command (e.g. "stop", "wait", "hold on", "pause", "quiet", "stay")
        if (isAssistantSpeakingRef.current) {
          const isExplicitBargeIn = /\b(?:stop|pause|wait|quiet|shh|hold\s+on|shut\s+up|stay|chup|ruko)\b/i.test(
            cleanInterim || cleanFinal
          );
          const heard = cleanInterim || cleanFinal;
          if (detectCrisisSignal(heard).triggered) return void sendUserTextMessage(heard); // never dropped as echo
          if (!isExplicitBargeIn) {
            // Echo bleed from Stay's own voice: silently drop to prevent self-interruption!
            return;
          }
          // Explicit barge-in requested by user
          if ('speechSynthesis' in window && window.speechSynthesis.speaking) {
            window.speechSynthesis.cancel();
          }
          isAssistantSpeakingRef.current = false;
        }

        if (interim) {
          if (backchannelTimerRef.current) {
            clearTimeout(backchannelTimerRef.current);
            backchannelTimerRef.current = null;
          }
          setPartialUserTranscript(interim);
          // No mic metering in browser-engine mode: derive a deterministic pulse from words recognised so far.
          const energy = 0.22 + (interim.trim().split(/\s+/).length % 5) * 0.05;
          setAudioEnergy(energy);
          setAudioBands({
            low: energy * 0.95,
            mid: energy * 0.7,
            high: energy * 0.45,
            overall: energy,
          });
          setVisualState('listening');
          const analysis = analyzeStreamingUtterance(interim);
          setStreamingAnalysis(analysis);
          const topic = detectTopicShape(interim);
          if (topic > 0) setTopicShape(topic);

          // ChatGPT-style listening interjection if user pauses mid-sentence (visual only)
          if (interim.length > 15 && !handsFreePausedRef.current) {
            backchannelTimerRef.current = setTimeout(() => {
              triggerConversationalBackchannel();
            }, 1400);
          }
        }

        if (cleanFinal) {
          if (backchannelTimerRef.current) {
            clearTimeout(backchannelTimerRef.current);
            backchannelTimerRef.current = null;
          }

          // ADHD Conversational Turn Debouncing:
          // Adults with ADHD pause mid-sentence, trail off with conjunctions ("and", "um", "also"),
          // or deliver thoughts in bursts. Accumulate and debounce before dispatching to prevent premature cutoffs!
          const accumulated = (speechAccumulatorRef.current + ' ' + cleanFinal).trim();
          speechAccumulatorRef.current = accumulated;

          if (speechFinalizeTimerRef.current) {
            clearTimeout(speechFinalizeTimerRef.current);
          }

          const hasHesitation = /\b(?:and|or|um|uh|like|also|with|to|because|so|but|wait|मतलब|और)$/i.test(
            accumulated
          );
          const delayMs = hasHesitation ? 1100 : 650;

          speechFinalizeTimerRef.current = setTimeout(() => {
            const dispatchText = speechAccumulatorRef.current.trim();
            speechAccumulatorRef.current = '';
            speechFinalizeTimerRef.current = null;

            if (dispatchText) {
              setPartialUserTranscript('');
              setAudioEnergy(0.05);
              setAudioBands({ low: 0, mid: 0, high: 0, overall: 0.05 });
              sendUserTextMessage(dispatchText);
            }
          }, delayMs);
        }
      };

      rec.onerror = (e: any) => {
        if (e.error === 'no-speech') return;
        if (e.error === 'not-allowed') {
          window.clearTimeout(watchdog);
          giveUpVoice('Microphone access was denied. Please allow microphone permissions, or type below.');
          return;
        }
        // these do not get better by trying again; a network fault does, once listening has started
        if (['service-not-allowed', 'audio-capture', 'language-not-supported'].includes(e.error) || (e.error === 'network' && !started)) {
          window.clearTimeout(watchdog);
          giveUpVoice(VOICE_UNAVAILABLE);
        }
      };

      rec.onend = () => {
        if (sessionReadyRef.current && !handsFreePausedRef.current) {
          try {
            rec.start();
          } catch {
            // ignore
          }
        }
      };

      rec.start();
    } catch {
      giveUpVoice('Browser speech recognition unavailable. You can type in the box below.');
    }
  }, [playEarcon, sendUserTextMessage, giveUpVoice]);

  const startVoiceSessionInner = useCallback(async () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
    setErrorMessage(null);
    setVisualState('connecting');
    dispatchVoiceEvent({ type: 'connect_start' });

    const chosenLang = selectedLanguageRef.current;
    if (chosenLang !== 'auto' && !isAgentVerifiedLanguage(chosenLang)) {
      // The live agent misheard or ignored this language in testing: use the browser's speech recognition.
      startNativeSpeechRecognition();
      return;
    }

    try {
      // 1. Request microphone with hardware echo cancellation, noise suppression, single-channel isolation, and auto gain at 16 kHz
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: { ideal: 16000 },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      // 2. Initialize default-rate AudioContext & load AudioWorkletProcessor
      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const outGain = audioCtx.createGain();
      outGain.connect(audioCtx.destination);
      playbackGainRef.current = outGain;
      nextPlaybackTimeRef.current = audioCtx.currentTime;

      // Real-time 3-band FFT AnalyserNode for vocal visemes & lip-sync deformation
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.75;
      analyserRef.current = analyser;

      await audioCtx.audioWorklet.addModule('/pcm-processor.js');

      const pcmPlayer = new ContinuousPcmPlayer();
      await pcmPlayer.init(audioCtx, {
        analyser,
        destinationNode: outGain,
        onAudioRendered: (float32, rate) => {
          lipSyncBus.attachClock(audioCtx);
          lipSyncBus.pushChunk(audioCtx.currentTime, float32, rate);
        },
        onTelemetry: (t) => {
          pushAudioLevels(Math.min(1, t.rms * 3.8));
          if ((window as unknown as { __stayFastDebug?: boolean }).__stayFastDebug) {
            (window as unknown as { __stayPlayback?: unknown }).__stayPlayback = { underflows: t.underflowCount, prebufferMs: t.prebufferMs, bufferedMs: t.bufferedMs, state: t.state };
          }
          // The player's position counts every sample since the call began, so the reply's own clock is measured from where its first
          // sample sits. Using the raw position made every reply after the first reveal its words seconds early (field test, 2 Nov 2026:
          // "the full sentences came in one go"), and more so the longer the call went on.
          const intoReplyMs = pcmPlayer.getPlaybackPositionMs() - replyStartPositionMsRef.current;
          if (t.state === 'PLAYING' && !playbackClockLockedRef.current && speechAudioStartTimeRef.current > 0 && intoReplyMs >= 0) {
            speechAudioStartTimeRef.current = performance.now() - intoReplyMs;
            playbackClockLockedRef.current = true;
          }
          if (t.state === 'STOPPED' || (t.state === 'BUFFERING' && t.bufferedMs === 0)) {
            setAudioEnergy(0.05);
            setAudioBands({ low: 0, mid: 0, high: 0, overall: 0.05 });
          }
          // The reply is complete and the player has nothing left to play: the turn is over, whatever the count of expected audio says.
          // That count also adds late chunks from a cancelled reply, which the player rightly drops, so after an interruption the screen
          // stayed on "Speaking" for about 13 s of silence (real call, 3 Nov 2026). Two quiet reports in a row (about 100 ms) end it.
          if (t.state === 'STOPPED' && replyDoneReceivedRef.current && speechAudioStartTimeRef.current > 0 && captionTickerRef.current) {
            stoppedReportsRef.current += 1;
            if (stoppedReportsRef.current >= 2) {
              stoppedReportsRef.current = 0;
              clearInterval(captionTickerRef.current);
              captionTickerRef.current = null;
              const finalText = fullReplyTextRef.current || pendingSpeechTextRef.current;
              if (finalText) {
                liveSpokenTextRef.current = finalText;
                setLiveSpokenText(finalText);
              }
              setVisualState((prev) => (prev === 'speaking' ? 'listening' : prev));
              dispatchVoiceEvent({ type: 'assistant_stopped', reason: 'finished' });
            }
          } else {
            stoppedReportsRef.current = 0;
          }
        },
      });
      // T2.1: the moment the first sample of each reply was actually output (epoch ms), kept only when the test harness asks for it
      pcmPlayer.onPlayStart((playedAt) => {
        const w = window as unknown as { __stayFastDebug?: boolean; __stayPlayStarts?: number[] };
        if (w.__stayFastDebug) (w.__stayPlayStarts ??= []).push(Math.round(performance.timeOrigin + playedAt));
      });
      pcmPlayerRef.current = pcmPlayer;

      // 3. Mint ephemeral AssemblyAI tokens from our server routes
      // Fast voice understands six languages. On auto, the browser's language decides; anything else uses the managed agent,
      // which detects the spoken language itself.
      const uiLang = selectedLanguageRef.current === 'auto' ? (typeof navigator !== 'undefined' ? navigator.language : 'en') : selectedLanguageRef.current;
      const fastLangBase = (uiLang || 'en').split('-')[0].toLowerCase();
      // Hindi is heard by the fast path too (2 Nov 2026, live: 3 of 3 Hindi sentences transcribed correctly, first audio about 1.3 to 1.5 s,
      // against about 3.3 s through the managed agent). The voice cannot speak Hindi, so replies come as Hinglish in the English voice.
      const fastHears = Boolean(FAST_TTS_LANGUAGE[fastLangBase]) || FAST_HEARS_ONLY.has(fastLangBase);
      const useFast = fastVoiceRef.current && fastHears;
      const speech = planSpeech(selectedVoiceRef.current, FAST_TTS_LANGUAGE[fastLangBase] ? fastLangBase : 'en', cachedTtsCaps());
      const longQuery = companionRef.current ? '?long=1' : '';
      const tokenRes = await fetch(`/api/voice/${useFast ? 'fast-token' : 'token'}${longQuery}`, {
        method: 'POST',
        headers: byokHeaders(),
      });
      if (!tokenRes.ok) {
        const errBody = await tokenRes.json().catch(() => ({}));
        setTransportInfo((prev) => ({
          ...prev,
          mode: 'text_only',
          label: 'Text only',
          reason: String(errBody.code || 'token_unavailable'),
        }));
        throw new Error(
          errBody.error ||
            'Voice session token unavailable. You can continue immediately in Quiet Text Mode.'
        );
      }
      const tokenJson = (await tokenRes.json()) as { token?: string; agentId?: string; wsUrl?: string; sttToken?: string; ttsToken?: string };

      const resolvedTtsLang = FAST_TTS_LANGUAGE[fastLangBase] || 'english';
      const resolvedVoiceId = useFast
        ? toAssemblyVoiceId(speech.assemblyVoice, resolvedTtsLang)
        : agentVoiceFor(selectedVoiceRef.current);

      if (useFast) {
        if (speech.ref.engine === 'assemblyai') {
          setTransportInfo({
            mode: 'assemblyai',
            label: speech.fellBack ? `AssemblyAI voice (${speech.fellBack})` : 'AssemblyAI voice',
            reason: speech.fellBack,
            sttModel: 'universal-3-6-pro',
            ttsModel: 'assemblyai-tts-1',
            voiceId: resolvedVoiceId,
            sttSampleRate: 16000,
            ttsSampleRate: 24000,
            lastCloseCode: null,
          });
        } else if (speech.ref.engine === 'browser') {
          setTransportInfo({
            mode: 'device',
            label: `Device voice (${speech.ref.locale || uiLang})`,
            sttModel: 'universal-3-6-pro',
            ttsModel: 'window.speechSynthesis',
            voiceId: speech.browserVoiceName || speech.ref.locale,
            sttSampleRate: 16000,
            ttsSampleRate: 24000,
            lastCloseCode: null,
          });
        } else {
          setTransportInfo({
            mode: 'backup',
            label: `Backup voice: Azure (${speech.ref.locale})`,
            sttModel: 'universal-3-6-pro',
            ttsModel: 'azure-neural',
            voiceId: speech.ref.voice,
            sttSampleRate: 16000,
            ttsSampleRate: 24000,
            lastCloseCode: null,
          });
        }
      } else {
        setTransportInfo({
          mode: 'backup',
          label: 'Backup voice: Managed agent',
          sttModel: 'universal-3-6-pro',
          ttsModel: 'assemblyai-agent',
          voiceId: resolvedVoiceId,
          sttSampleRate: 16000,
          ttsSampleRate: 24000,
          lastCloseCode: null,
        });
      }

      // 4. Connect: either the managed Voice Agent socket (when explicitly selected in E2E), or fast voice (default)
      const socket: WebSocket = useFast
        ? (new FastSocket({ sttToken: tokenJson.sttToken || '', ttsToken: tokenJson.ttsToken || '', recall: (() => { let files: ReturnType<typeof buildVault> | null = null; return (text: string) => { try { files ??= buildVault({ memory: loadUserMemory(), learnings: loadLearnings(), sessions: getLocalSessions(), list: loadToday().map((i) => ({ text: i.text, bucket: i.bucket, done: i.done })) }); return relevantNotes(text, files); } catch { return []; } }; })(), freshTtsToken: async () => String(((await (await fetch('/api/voice/fast-token', { method: 'POST', headers: byokHeaders() })).json()) as { ttsToken?: string }).ttsToken || ''), freshSttToken: async () => { const r = await fetch(`/api/voice/fast-token${longQuery}`, { method: 'POST', headers: byokHeaders() }); if (!r.ok) throw new Error(`fast-token ${r.status}`); return String(((await r.json()) as { sttToken?: string }).sttToken || ''); }, keyterms: appKeyterms(), holdFor: currentHoldMs, onHold: (e) => recordHold(e.kind, e.afterMs), autoLanguage: selectedLanguageRef.current === 'auto', ttsConnect: speech.ref.engine === 'assemblyai' ? undefined : () => createTtsConnection(speech.ref, speech.browserVoiceName)! }) as unknown as WebSocket)
        : new WebSocket(`${tokenJson.wsUrl}?token=${encodeURIComponent(tokenJson.token || '')}`);
      setVoiceEngine(useFast ? 'fast' : 'agent');
      wsRef.current = socket;

      socket.onopen = () => {
        const memory = loadUserMemory();
        const persona = personaById(selectedVoiceRef.current);
        const warmHumanPrompt = buildSystemPrompt(persona, memory, { style: styleBlock(loadInstructions()), learned: learningsPromptLine(loadLearnings()) });
        const greetLang = useFast ? fastLangBase : 'en';
        // the first session of a day opens with the calm daily greeting (English; other languages keep their short native hello)
        const dailyGreeting = !renewingRef.current && greetLang === 'en' ? optionsRef.current.getDailyGreetingSpoken?.() ?? null : null;
        const opening = dailyGreeting ?? buildGreeting(persona, memory, renewingRef.current, greetLang);
        // T0.7: the first session on this device says it is an AI before anything else (a renewed session is the same call)
        const disclosure = renewingRef.current ? null : peekAiDisclosure(greetLang, typeof window === 'undefined' ? null : window.localStorage);
        disclosurePendingRef.current = disclosure !== null;
        const greeting = disclosure ? `${disclosure} ${opening}` : opening;
        renewingRef.current = false;

        const langBase = selectedLanguageRef.current !== 'auto' && isAgentVerifiedLanguage(selectedLanguageRef.current) ? selectedLanguageRef.current.split('-')[0].toLowerCase() : null;
        socket.send(
          JSON.stringify({
            type: 'session.update',
            session: {
              system_prompt: warmHumanPrompt,
              // the fast path builds its prompt on the server: it gets what Stay learned (evidence-based, editable in Memory) and the memory line as data
              personal: [learningsPromptLine(loadLearnings()), memoryLine(memory), styleLine()].filter(Boolean).join(' '),
              offer: learnedOffer(loadLearnings()),
              greeting,
              // No turn_detection block: sending any turn_detection object overrides the provider's tuned defaults and
              // measurably doubled reply lag (about 1.4 s to 3.5 s). Voice agent sessions use the defaults.
              input: {
                keyterms: appKeyterms(),
                voice_focus: 'near-field',
                ...(langBase ? { language_codes: [langBase] } : {}),
              },
              tools: [APP_TOOL],
              output: {
                voice: useFast ? speech.assemblyVoice : agentVoiceFor(selectedVoiceRef.current),
              },
              ...(socket instanceof FastSocket ? { tts_language: FAST_TTS_LANGUAGE[fastLangBase] || 'english' } : {}),
            },
          })
        );
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        // A session that is no longer the current one (replaced, or closed on purpose) must not speak, show text or move shared state.
        if (wsRef.current !== socket) {
          try { socket.close(); } catch { /* already closed */ }
          return;
        }
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        const type = msg.type as string;

        if (!(socket instanceof FastSocket) && replyHoldRef.current.offer(type, () => socket.onmessage?.(event))) return;

        if (type === 'session.ready') {
          sessionReadyRef.current = true;
          if (disclosurePendingRef.current) {
            disclosurePendingRef.current = false;
            markAiDisclosed(window.localStorage);
          }
          renewAttemptsRef.current = 0;
          setIsConnected(true);
          setVisualState('listening');
          connectRetriesRef.current = 0;
          if (visionFrameRef.current) socket.send(JSON.stringify({ type: 'input.image', image: visionFrameRef.current }));
          if (handsFreePausedRef.current && socket instanceof FastSocket) socket.send(JSON.stringify({ type: 'listening.pause', on: true })); // a new session starts out paused too
          dispatchVoiceEvent({ type: 'session_ready' });

          // Start streaming microphone audio now that session.ready has fired
          const source = audioCtx.createMediaStreamSource(stream);
          mediaStreamSourceRef.current = source;
          const worklet = new AudioWorkletNode(audioCtx, 'pcm-processor');
          workletNodeRef.current = worklet;

          worklet.port.onmessage = (e) => {
            const payload = e.data;
            if (!payload) return;

            if (payload.type === 'energy') {
              signalBus.setInput(payload.rms); // the real microphone level, for the Signal visuals (module state, no render)
              if (payload.rms > 0.08) {
                lastLoudAtRef.current = performance.now();
                // test pages only: when the microphone was loud, to tell where the person's speech really ended (T2.8)
                const w = window as unknown as { __stayFastDebug?: boolean; __stayLoud?: number[] };
                if (w.__stayFastDebug) {
                  const loud = (w.__stayLoud ??= []);
                  if (loud.length > 20000) loud.splice(0, 5000);
                  loud.push(Date.now());
                }
              }
              pushAudioLevels(payload.rms);
              // T2.3: the person starts talking over Stay -> Stay gets quiet within a couple of frames, without waiting about 0.8 s for
              // the server. This only ducks (the worklet's -18 dB); cancelling is decided later from words, and the duck lifts by itself.
              const bargeCommand = localBargeInRef.current.feed(payload.rms, Boolean(pcmPlayerRef.current?.isAudible()), performance.now());
              if (bargeCommand) duckPlayback(bargeCommand === 'duck');
              return;
            }

            if (
              payload.type === 'pcm' &&
              sessionReadyRef.current &&
              socket.readyState === WebSocket.OPEN
            ) {
              // Suppress mic audio chunks when hands-free listening is paused or gated by VAD silence saver. The fast socket keeps hearing while
              // paused (it drops everything but "hey stay" / "resume"); the managed agent cannot filter, so it hears nothing.
              if (handsFreePausedRef.current && !(socket instanceof FastSocket)) return;

              const b64 = arrayBufferToBase64(payload.buffer);
              socket.send(
                JSON.stringify({
                  type: 'input.audio',
                  audio: b64,
                })
              );
            }
          };

          source.connect(analyser);
          source.connect(worklet);
          return;
        }

        if (type === 'input.speech.started') {
          stopPlaybackQueue();
          dispatchVoiceEvent({ type: 'user_audio_started', at: Date.now() });
          if (duckTimerRef.current) clearTimeout(duckTimerRef.current);
          playbackGainRef.current?.gain.setTargetAtTime(1, audioCtxRef.current?.currentTime ?? 0, 0.01);
          if (backchannelTimerRef.current) {
            clearTimeout(backchannelTimerRef.current);
            backchannelTimerRef.current = null;
          }
          speechStartTimeRef.current = Date.now();
          medicationSuppressionRef.current = false;
          if (Date.now() - interruptedAtRef.current < 2500) {
            setVisualState('interrupted');
          } else if (!handsFreePausedRef.current) {
            setVisualState('listening');
          }
          setStreamingAnalysis(null);
          return;
        }

        if (type === 'transcript.user.delta') {
          // Per AssemblyAI docs: text is the full partial transcript so far — replace, never append
          const text = String(msg.text || '');
          setPartialUserTranscript(text);
          if (text) dispatchVoiceEvent({ type: 'user_partial', text });

          if (text.length > 4) {
            const analysis = analyzeStreamingUtterance(text);
            setStreamingAnalysis(analysis);
            const genSpec = synthesizeGenerativeShape(text);
            const topic = detectTopicShape(text);
            if (genSpec && topic === 8) {
              setGenerativeShape(genSpec);
              setTopicShape(8);
            } else if (topic > 0) {
              setTopicShape(topic);
            }
          }

          if (backchannelTimerRef.current) {
            clearTimeout(backchannelTimerRef.current);
            backchannelTimerRef.current = null;
          }
          if (text.length > 15 && !handsFreePausedRef.current) {
            backchannelTimerRef.current = setTimeout(() => {
              triggerConversationalBackchannel();
            }, 1400);
          }

          // safety first: "I want to end my life, stop listening" must not only stop listening
          const crisis = detectCrisisSignal(text);
          if (crisis.triggered) {
            disconnectVoiceSession();
            optionsRef.current.onCrisisDetected?.(crisis.message);
            return;
          }

          // Hands-free voice command interception in streaming delta
          const cmd = detectVoiceCommand(text);
          if (cmd) {
            askServerAboutRisk(text); // a command returns early, so the server reads these words now
            optionsRef.current.onVoiceCommandDetected?.(cmd);
            if (cmd.type === 'pause_listening' && !handsFreePausedRef.current) {
              handsFreePausedRef.current = true;
              setIsHandsFreePaused(true);
              setVisualState('idle');
              stopPlaybackQueue();
              playEarcon('pause');
              return;
            }
            if (cmd.type === 'resume_listening' && handsFreePausedRef.current) {
              handsFreePausedRef.current = false;
              setIsHandsFreePaused(false);
              setVisualState('listening');
              playEarcon('resume');
              return;
            }
          }

          const medBoundary = detectMedicationAdviceRequest(text);
          if (medBoundary.triggered) {
            medicationSuppressionRef.current = true;
            stopPlaybackQueue();
          }
          return;
        }

        if (type === 'input.speech.stopped') {
          interruptedAtRef.current = 0;
          speechStoppedAtRef.current = lastLoudAtRef.current || performance.now(); // the last moment the mic heard you, not when the server noticed
          if (backchannelTimerRef.current) {
            clearTimeout(backchannelTimerRef.current);
            backchannelTimerRef.current = null;
          }
          setVisualState('thinking');
          dispatchVoiceEvent({ type: 'user_turn_final', text: '', turnId: String(Date.now()) });
          return;
        }

        if (type === 'transcript.user') {
          const text = String(msg.text || '').trim();
          setPartialUserTranscript('');
          if (text) {
            setTranscripts((prev) => [
              ...prev,
              {
                id: String(msg.item_id || `u-${Date.now()}`),
                role: 'user',
                text,
                timestamp: new Date().toISOString(),
              },
            ]);

            // Autonomous Long-term memory extraction from spoken utterance
            lastUserSaidRef.current = text;
            const { profile: updatedMemory, extractedFact } = extractMemoriesFromUtterance(text);
            if (extractedFact) {
              setUserMemory(updatedMemory);
            }

            // Topic shape & 1-Billion-Shape AI detection on finalized turn
            const genSpec = synthesizeGenerativeShape(text);
            const topic = detectTopicShape(text);
            if (genSpec && topic === 8) {
              setGenerativeShape(genSpec);
              setTopicShape(8);
            } else if (topic > 0) {
              setTopicShape(topic);
            }

            // Safety first, before any command can return: the device rules, then the server's check
            const crisis = detectCrisisSignal(text);
            if (crisis.triggered) {
              disconnectVoiceSession();
              optionsRef.current.onCrisisDetected?.(crisis.message);
              return;
            }

            askServerAboutRisk(text);

            // Only pause/resume are local and instant. Everything else is done by the agent with its single app tool,
            // so there is exactly one executor and one voice per turn.
            const localCmd = detectVoiceCommand(text);
            if (localCmd?.type === 'pause_listening') {
              handsFreePausedRef.current = true;
              setIsHandsFreePaused(true);
              setVisualState('idle');
              stopPlaybackQueue();
              playEarcon('pause');
              return;
            }
            if (localCmd?.type === 'resume_listening') {
              handsFreePausedRef.current = false;
              setIsHandsFreePaused(false);
              setVisualState('listening');
              playEarcon('resume');
              return;
            }
            // Tell the model which language to answer in: a pinned language wins; Auto follows what AssemblyAI heard.
            const heardBase = typeof msg.language === 'string' ? msg.language : '';
            const spokenCode = (selectedLanguageRef.current === 'auto' ? heardBase || detectTextLanguage(text, 'auto') : selectedLanguageRef.current).split('-')[0].toLowerCase();
            if (spokenCode !== lastReplyLangRef.current && text.length > 3) {
              lastReplyLangRef.current = spokenCode;
              const ws = wsRef.current;
              if (ws && ws.readyState === WebSocket.OPEN && sessionReadyRef.current) {
                const label = SUPPORTED_LANGUAGES.find((l) => l.code.split('-')[0] === spokenCode)?.label;
                ws.send(JSON.stringify({ type: 'conversation.message', role: 'system', content: replyLanguageInstruction(spokenCode, label) }));
              }
            }
            const medBoundary = detectMedicationAdviceRequest(text);
            if (medBoundary.triggered) {
              // Explicit safety gate: suppress any agent speech/audio from model for this turn
              medicationSuppressionRef.current = true;
              stopPlaybackQueue();
              optionsRef.current.onMedicalBoundaryDetected?.(medBoundary.message);
              setTranscripts((prev) => [
                ...prev,
                {
                  id: `med-boundary-${Date.now()}`,
                  role: 'agent',
                  text: medBoundary.message,
                  timestamp: new Date().toISOString(),
                },
              ]);
              // Genuinely audible and deterministic speech path:
              // speak the exact clinical boundary without requesting an LLM reply
              speakDeterministicBoundary(medBoundary.message, undefined, true);
            } else if (dumpApiRef.current.handleUtterance(text)) {
              return; // a brain dump is open (or was just asked for): this sentence belongs to it, and nothing else answers it
            }
          }
          return;
        }

        if (type === 'word.boundaries' && Array.isArray(msg.words)) {
          wordBoundariesRef.current = [
            ...wordBoundariesRef.current,
            ...(msg.words as WordBoundary[]),
          ];
          return;
        }

        if (type === 'reply.text') {
          const chunk = String(msg.text || '');
          if (chunk) {
            pendingSpeechTextRef.current += (pendingSpeechTextRef.current ? ' ' : '') + chunk;
            dispatchVoiceEvent({ type: 'assistant_text_delta', text: chunk });
          }
          if (!medicationSuppressionRef.current && !dumpApiRef.current.isAgentMuted()) lipSyncBus.pushText(chunk);
          return;
        }

        if (type === 'reply.started') {
          recordReply(); // learning: how often the person cuts in (replyStyle.ts)
          replyEpochRef.current += 1;
          lipSyncBus.clearText();
          pendingToolResultsRef.current = [];
          wordBoundariesRef.current = [];
          pendingSpeechTextRef.current = '';
          fullReplyTextRef.current = '';
          speechAudioStartTimeRef.current = 0;
          expectedAudioDurationMsRef.current = 0;
          replyDoneReceivedRef.current = false;
          playbackClockLockedRef.current = false;
          if (captionTickerRef.current) {
            clearInterval(captionTickerRef.current);
            captionTickerRef.current = null;
          }
          setLiveSpokenText('');
          liveSpokenTextRef.current = '';
          heldSinceRef.current = 0; // a new reply starts unpaused (a pause on the old one ended with its cancel)
          if (!medicationSuppressionRef.current && !dumpApiRef.current.isAgentMuted()) {
            setVisualState('speaking');
            dispatchVoiceEvent({ type: 'assistant_started' });
          }
          return;
        }

        if (type === 'reply.audio') {
          if (speechStoppedAtRef.current) {
            const ms = Math.round(performance.now() - speechStoppedAtRef.current);
            speechStoppedAtRef.current = 0;
            setReplyTimes((prev) => [...prev.slice(-19), ms]);
          }
          if (medicationSuppressionRef.current || dumpApiRef.current.isAgentMuted()) {
            // Drop raw audio chunks from model to prevent any spoken dosing advice (or any reply during a brain dump)
            return;
          }
          const b64 = String(msg.data || '');
          if (b64) {
            setVisualState('speaking');
            dispatchVoiceEvent({ type: 'assistant_started' });
            const chunkDurationMs = (b64.length * 0.75) / 48; // 24kHz 16-bit mono = 48 bytes per ms
            if (speechAudioStartTimeRef.current === 0 && pcmPlayerRef.current) {
              // this reply starts after whatever is still queued from before
              replyStartPositionMsRef.current = pcmPlayerRef.current.getPlaybackPositionMs() + pcmPlayerRef.current.getBufferedMs();
            }
            expectedAudioDurationMsRef.current += chunkDurationMs;
            scheduleAgentPcmChunk(b64);

            if (speechAudioStartTimeRef.current === 0) {
              const prebufferOffsetMs =
                pcmPlayerRef.current && !pcmPlayerRef.current.isFallback() ? 120 : 20;
              speechAudioStartTimeRef.current = performance.now() + prebufferOffsetMs;
              const activeEpoch = replyEpochRef.current;
              if (captionTickerRef.current) clearInterval(captionTickerRef.current);
              captionTickerRef.current = setInterval(() => {
                if (replyEpochRef.current !== activeEpoch || speechAudioStartTimeRef.current === 0) return;
                const elapsedMs = performance.now() - speechAudioStartTimeRef.current;
                const res = computeProgressiveCaption({
                  elapsedMs,
                  wordBoundaries: wordBoundariesRef.current,
                  fallbackText: fullReplyTextRef.current || pendingSpeechTextRef.current,
                  expectedAudioDurationMs: expectedAudioDurationMsRef.current,
                  replyDoneReceived: replyDoneReceivedRef.current,
                });
                if (res.text && res.text !== liveSpokenTextRef.current) {
                  liveSpokenTextRef.current = res.text;
                  setLiveSpokenText(res.text);
                }
                if (res.finished) {
                  if (captionTickerRef.current) {
                    clearInterval(captionTickerRef.current);
                    captionTickerRef.current = null;
                  }
                  setVisualState((prev) => (prev === 'speaking' ? 'listening' : prev));
                  dispatchVoiceEvent({ type: 'assistant_stopped', reason: 'finished' });
                }
              }, 40);
            }
          }
          return;
        }

        if (type === 'transcript.agent') {
          if (medicationSuppressionRef.current || dumpApiRef.current.isAgentMuted()) {
            // Drop model transcript turn in favor of deterministic medical boundary turn
            return;
          }
          const text = String(msg.text || '').trim();
          fullReplyTextRef.current = text;
          if (!pendingSpeechTextRef.current) pendingSpeechTextRef.current = text;
          // self-check: the words just spoken must match what the last tool really did; if not, say the true line
          const tool = lastToolRef.current;
          if (text && tool && !tool.checked && Date.now() - tool.at < 20_000) {
            tool.checked = true;
            const verdict = verifySpoken(tool, text);
            (globalThis as { __stayToolChecks?: unknown[] }).__stayToolChecks = [...((globalThis as { __stayToolChecks?: unknown[] }).__stayToolChecks ?? []).slice(-49), { action: tool.action, ok: verdict.ok, issue: verdict.issue, spoken: text.slice(0, 120) }];
            if (!verdict.ok && verdict.correction) {
              setTranscripts((prev) => [...prev, { id: `fix-${Date.now()}`, role: 'agent', text: verdict.correction as string, timestamp: new Date().toISOString() }]);
              const ws = wsRef.current;
              if (ws && ws.readyState === WebSocket.OPEN) {
                const body = (ws as unknown) instanceof FastSocket ? { type: 'reply.say', text: verdict.correction } : { type: 'reply.create', instructions: `Say exactly this, word for word, and nothing else: ${verdict.correction}` };
                ws.send(JSON.stringify(body));
              }
            }
          }
          if (text) {
            setTranscripts((prev) => [
              ...prev,
              {
                id: String(msg.item_id || `a-${Date.now()}`),
                role: 'agent',
                text,
                timestamp: new Date().toISOString(),
              },
            ]);
          }
          return;
        }

        if (type === 'tool.call') {
          if (medicationSuppressionRef.current || dumpApiRef.current.isAgentMuted()) {
            // Drop any tool call emitted by model during medication suppression
            return;
          }
          const callId = String(msg.call_id || '');
          const name = String(msg.name || '');
          const args = (msg.arguments as Record<string, unknown>) || {};
          if (callId && name) {
            handleClientToolCall(callId, name, args);
          }
          return;
        }

        if (type === 'playback.duck') {
          // the speech-to-text service heard the person start (about 0.8 s after they did): quiet Stay now, lift after the hold
          duckPlayback(Boolean(msg.ducked));
          return;
        }

        if (type === 'safety.blocked') {
          // the server saw a crisis the app did not (in a picture, or with its second look): same screen as when the words trigger it here
          disconnectVoiceSession();
          optionsRef.current.onCrisisDetected?.(crisisMessage());
          return;
        }

        if (type === 'reply.done') {
          medicationSuppressionRef.current = false;
          const status = String(msg.status || 'completed');
          if (status === 'interrupted') {
            interruptedAtRef.current = Date.now();
            pendingToolResultsRef.current = [];
            stopPlaybackQueue();
            setVisualState('interrupted');
            recordCutIn();
            dispatchVoiceEvent({ type: 'assistant_stopped', reason: 'barge_in' });
            return;
          }

          replyDoneReceivedRef.current = true;
          pcmPlayerRef.current?.markReplyEnd();

          if (
            pendingToolResultsRef.current.length > 0 &&
            socket.readyState === WebSocket.OPEN
          ) {
            for (const item of pendingToolResultsRef.current) {
              socket.send(
                JSON.stringify({
                  type: 'tool.result',
                  call_id: item.call_id,
                  result: item.result,
                  is_error: item.is_error,
                })
              );
            }
            pendingToolResultsRef.current = [];
          }

          const finalText = fullReplyTextRef.current || pendingSpeechTextRef.current;
          const elapsedMs =
            speechAudioStartTimeRef.current > 0
              ? performance.now() - speechAudioStartTimeRef.current
              : 0;
          const lastBoundaryEnd =
            wordBoundariesRef.current[wordBoundariesRef.current.length - 1]?.end ?? 0;
          const totalPlayMs = Math.max(expectedAudioDurationMsRef.current, lastBoundaryEnd);
          const remainingMs = totalPlayMs - Math.max(0, elapsedMs);

          // Only finalize captions and transition out of 'speaking' immediately if playback has already finished (or no audio was queued).
          // Otherwise, captionTickerRef continues revealing words in lockstep with audio playback until totalPlayMs elapses.
          if (remainingMs <= 60 || speechAudioStartTimeRef.current === 0 || !captionTickerRef.current) {
            if (captionTickerRef.current) {
              clearInterval(captionTickerRef.current);
              captionTickerRef.current = null;
            }
            if (finalText) {
              liveSpokenTextRef.current = finalText;
              setLiveSpokenText(finalText);
            }
            setVisualState('listening');
            dispatchVoiceEvent({ type: 'assistant_stopped', reason: 'finished' });
          }
          return;
        }

        if (type === 'tts.reconnecting') {
          setTransportInfo((prev) => ({
            ...prev,
            mode: 'backup',
            label: `Backup voice: reconnecting TTS (${String(msg.attempt || 1)}/3)`,
            lastCloseCode: Number(msg.code ?? 1006),
          }));
          return;
        }

        if (type === 'tts.reconnected') {
          setTransportInfo((prev) => ({
            ...prev,
            mode: 'assemblyai',
            label: 'AssemblyAI voice',
            reason: undefined,
          }));
          return;
        }

        // The speech-to-text socket dropped and is being replaced (the call, the history and the voice carry on): a calm "Reconnecting",
        // and an error only if both tries fail (the session.error below).
        if (type === 'stt.reconnecting') {
          setVisualState('reconnecting');
          return;
        }

        if (type === 'stt.reconnected') {
          setVisualState((prev) => (prev === 'reconnecting' ? 'listening' : prev));
          return;
        }

        // "Hey Stay" / "resume" was heard while paused: the fast socket already dropped the phrase (it is not an utterance to answer or save)
        if (type === 'listening.resumed') {
          if (handsFreePausedRef.current) {
            handsFreePausedRef.current = false;
            setIsHandsFreePaused(false);
            setVisualState('listening');
            playEarcon('resume');
          }
          return;
        }

        if (type === 'tts.unavailable') {
          const closeCode = Number(msg.code ?? 1006);
          if (isStrictTransportEnabled()) {
            setTransportInfo((prev) => ({
              ...prev,
              mode: 'text_only',
              label: 'Text only',
              reason: `TTS closed (${closeCode})`,
              lastCloseCode: closeCode,
            }));
            setErrorMessage(`AssemblyAI TTS connection closed (${closeCode}) in strict transport mode.`);
            disconnectVoiceSession();
            return;
          }
          setTransportInfo((prev) => ({
            ...prev,
            mode: 'device',
            label: `Backup voice: TTS closed (${closeCode})`,
            reason: String(msg.message || 'AssemblyAI TTS unavailable'),
            lastCloseCode: closeCode,
          }));
          return;
        }

        if (type === 'session.error' && socket instanceof FastSocket) {
          const code = String(msg.code || 'connection_failed');
          if (!sessionReadyRef.current && connectRetriesRef.current < 2) {
            connectRetriesRef.current += 1;
            console.warn('AssemblyAI voice connection failed before it was ready; trying again', msg.message);
            disconnectVoiceSession();
            setVisualState('connecting');
            window.setTimeout(() => void startVoiceSession(), 700 * connectRetriesRef.current);
            return;
          }
          connectRetriesRef.current = 0;
          setTransportInfo((prev) => ({
            ...prev,
            mode: 'text_only',
            label: 'Text only',
            reason: code,
          }));
          setErrorMessage(`AssemblyAI voice connection interrupted (${code}). Text mode is ready, or tap Talk to reconnect.`);
          disconnectVoiceSession();
          setVisualState('error');
          return;
        }

        if (type === 'session.error') {
          const code = String(msg.code || msg.error_code || '');
          if (FATAL_SESSION_ERRORS.has(code) || !sessionReadyRef.current) {
            if (isStrictTransportEnabled()) {
              setTransportInfo((prev) => ({ ...prev, mode: 'text_only', label: 'Text only', reason: code }));
              setErrorMessage(`Voice session failed (${code}).`);
              disconnectVoiceSession();
              setVisualState('error');
              return;
            }
            setTransportInfo((prev) => ({
              ...prev,
              mode: 'device',
              label: `Device voice (${selectedLanguageRef.current === 'auto' ? 'browser' : selectedLanguageRef.current})`,
              reason: code,
            }));
            if (!speechRecRef.current) startNativeSpeechRecognition();
          } else {
            console.warn('AssemblyAI non-fatal session error ignored', code, msg.message);
          }
          return;
        }

        if (type === 'session.ended') {
          const renew = wsRef.current === socket && companionRef.current && renewAttemptsRef.current < 4;
          disconnectVoiceSession();
          if (renew) {
            renewAttemptsRef.current += 1;
            renewingRef.current = true;
            window.setTimeout(() => restartVoiceRef.current?.(), 600);
          }
        }
      };

      socket.onerror = () => {
        console.warn('AssemblyAI WebSocket error, activating native speech recognition fallback');
        if (!speechRecRef.current) startNativeSpeechRecognition();
      };

      socket.onclose = () => {
        if (wsRef.current !== socket) return; // closed on purpose or replaced: the session that replaced it owns the shared flags
        const unexpected = wsRef.current === socket; // we set wsRef to null before closing on purpose
        sessionReadyRef.current = false;
        setIsConnected(false);
        if (unexpected && companionRef.current && renewAttemptsRef.current < 4) {
          renewAttemptsRef.current += 1;
          renewingRef.current = true;
          disconnectVoiceSession();
          window.setTimeout(() => restartVoiceRef.current?.(), 1500);
        }
      };
    } catch (err) {
      console.warn('AssemblyAI voice session startup failed, falling back to browser speech recognition', err);
      startNativeSpeechRecognition();
    }
  }, [
    disconnectVoiceSession,
    handleClientToolCall,
    scheduleAgentPcmChunk,
    stopPlaybackQueue,
    startNativeSpeechRecognition,
  ]);

  /**
   * Start a voice session, once. A second start while one is connecting or live is ignored: the "connected" flag only turns true
   * when the session is ready (seconds after the tap), so a second tap, the call ring timer and a retry could each start their own
   * session, and the first, no longer tracked, kept speaking into the same player. Field test, 2 Nov 2026: two or three voices at once.
   */
  const startingRef = useRef(false);
  const startVoiceSession = useCallback(async () => {
    if (startingRef.current || wsRef.current) return;
    startingRef.current = true;
    try {
      await startVoiceSessionInner();
    } finally {
      startingRef.current = false; // from here on wsRef marks a live or connecting session
    }
  }, [startVoiceSessionInner]);

  // Restart cleanly (used when something immutable changes mid-session, like the voice).
  useEffect(() => {
    restartVoiceRef.current = () => {
      disconnectVoiceSession();
      window.setTimeout(() => {
        void startVoiceSession();
      }, 450);
    };
    return () => {
      restartVoiceRef.current = null;
    };
  }, [disconnectVoiceSession, startVoiceSession]);

  /** Make the agent speak without a user utterance (documented `reply.create` or `reply.say`). */
  /** `mode` says what the text is: words to say (said exactly) or an instruction for the model (never spoken). See proactive.ts. */
  const sendProactive = useCallback(
    (mode: ProactiveMode, text: string) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && sessionReadyRef.current) {
        ws.send(JSON.stringify(proactiveFrame(mode, text, ws instanceof FastSocket)));
        return true;
      }
      // no live voice: only words to say can be spoken (by the browser); an instruction has nobody to carry it out
      if (mode === 'say' && !looksLikeInstruction(text)) speakDeterministicBoundary(text);
      return mode === 'say';
    },
    [speakDeterministicBoundary]
  );
  const speakProactively = useCallback((words: string) => sendProactive('say', words), [sendProactive]);
  const instructProactively = useCallback((instructions: string) => sendProactive('instruct', instructions), [sendProactive]);

  /** Seed context without triggering a reply (documented `conversation.message`). */
  const injectContext = useCallback((content: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !sessionReadyRef.current) return false;
    ws.send(JSON.stringify({ type: 'conversation.message', role: 'system', content }));
    return true;
  }, []);

  // Continuous Web Audio 3-band FFT formant spectrum analyzer loop
  useEffect(() => {
    if (!isConnected) return;
    let rafId: number;
    const freqData = new Uint8Array(128);

    const sample = () => {
      const analyser = analyserRef.current;
      if (analyser) {
        analyser.getByteFrequencyData(freqData);

        // Bins 0-6 (~0-700 Hz): Low band (fundamental vowels, formants) -> core swell & mouth contour
        let lowSum = 0;
        for (let i = 0; i <= 6; i++) lowSum += freqData[i];
        const low = lowSum / (7 * 255);

        // Bins 7-16 (~700-1500 Hz): Mid band (consonants, transitions) -> fluid wave displacement & currents
        let midSum = 0;
        for (let i = 7; i <= 16; i++) midSum += freqData[i];
        const mid = midSum / (10 * 255);

        // Bins 17-64 (~1500+ Hz): High band (sibilants, plosives, fricatives) -> surface ripples & starlight glints
        let highSum = 0;
        for (let i = 17; i <= 64; i++) highSum += freqData[i];
        const high = highSum / (48 * 255);

        const overall = Math.min(1, (low * 0.5 + mid * 0.3 + high * 0.2) * 2.2);

        if (overall > 0.02) {
          pushAudioLevels(overall, { low, mid, high });
        } else {
          pushAudioLevels(0, { low: 0, mid: 0, high: 0 }); // scene release-easing handles the decay
        }
      }
      rafId = requestAnimationFrame(sample);
    };

    rafId = requestAnimationFrame(sample);
    return () => cancelAnimationFrame(rafId);
  }, [isConnected]);

  useEffect(() => {
    const onPageHide = () => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ type: 'session.end' }));
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      disconnectVoiceSession();
    };
  }, [disconnectVoiceSession]);

  return {
    visualState,
    conversationState,
    setVisualState,
    isConnected,
    audioEnergy,
    audioBands,
    partialUserTranscript,
    transcripts,
    errorMessage,
    streamingAnalysis,
    isHandsFreePaused,
    toggleHandsFreeMute,
    selectedLanguage,
    setSelectedLanguage,
    detectedLanguageCode,
    supportedLanguages: SUPPORTED_LANGUAGES,
    selectedVoice,
    setSelectedVoice,
    companionMode,
    setCompanionMode,
    replyTimes,
    fastVoice,
    setFastVoice,
    voiceEngine,
    transportInfo,
    availableVoices: AVAILABLE_VOICES,
    topicShape,
    setTopicShape,
    generativeShape,
    setGenerativeShape,
    synthesizeShapeByConcept,
    orbColorTheme,
    setOrbColorTheme,
    activeGame,
    setActiveGame,
    gameDifficulty,
    setGameDifficulty,
    userMemory,
    refreshUserMemory: () => setUserMemory(loadUserMemory()),
    dump: dumpCapture.dump,
    startDump: () => void dumpCapture.start(),
    finishDump: dumpCapture.finish,
    cancelDump: dumpCapture.cancel,
    dismissDump: dumpCapture.dismiss,
    playEarcon,
    startVoiceSession,
    disconnectVoiceSession,
    speakProactively,
    instructProactively,
    injectContext,
    sendUserTextMessage,
    setVisionFrame,
    askAboutPicture,
    liveSpokenText,
    clearTranscripts: () => {
      setTranscripts([]);
      setLiveSpokenText('');
      liveSpokenTextRef.current = '';
      setPartialUserTranscript('');
      fullReplyTextRef.current = '';
      pendingSpeechTextRef.current = '';
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
      }
      stopPlaybackQueue();
      const liveWs = wsRef.current;
      if (liveWs) {
        try {
          if (typeof (liveWs as any).clear === 'function') {
            (liveWs as any).clear();
          }
          if (liveWs.readyState === WebSocket.OPEN) {
            liveWs.send(JSON.stringify({ type: 'session.clear' }));
          }
        } catch { /* ignore */ }
      }
      const isWsLive = Boolean(liveWs && liveWs.readyState === WebSocket.OPEN && sessionReadyRef.current);
      setVisualState(isWsLive ? 'listening' : 'idle');
      saveActiveSession({ transcripts: [], plan: null, step: 'input', avoidedTask: null, smallestNextAction: null });
    },
  };
}

export type UseVoiceAgentReturn = ReturnType<typeof useVoiceAgent>;

