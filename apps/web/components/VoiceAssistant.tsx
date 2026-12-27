"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Mic, MicOff, Volume2, VolumeX, X, Zap } from "lucide-react";
import { useAuth } from "./AuthProvider";
import { LavenderVoiceOrb, type OrbMode } from "./LavenderVoiceOrb";
import {
  apiFetch,
  formatINR,
  type CartView,
  type OrderPreview,
  type OrderRecord,
  type RestaurantCardData,
} from "@/lib/api";

interface VoiceLog {
  id: string;
  role: "user" | "bot";
  text: string;
}

type SpeechRecognitionCtor = new () => {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort?: () => void;
  onstart: (() => void) | null;
  onresult: ((e: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

type VoiceLangMode = "hinglish" | "hi-IN" | "en-IN";

const CITIES: Array<[string, RegExp]> = [
  ["Bengaluru", /bengaluru|bangalore|बेंगलुरु/i],
  ["Mumbai", /mumbai|bombay|मुंबई/i],
  ["Delhi", /delhi|dilli|दिल्ली/i],
  ["Hyderabad", /hyderabad|हैदराबाद/i],
  ["Chennai", /chennai|चेन्नई/i],
  ["Pune", /pune|पुणे/i],
];
const ALLERGEN_ALIASES: Array<[string, RegExp]> = [
  ["peanut", /peanuts?|groundnuts?|moongphali|moongfali|मूंगफली/i],
  ["dairy", /dairy|milk|lactose|cheese|butter|paneer|doodh|dudh|दूध|पनीर/i],
  ["gluten", /gluten|wheat|maida|gehu|गेहूं/i],
  ["soy", /\bsoy\b|\bsoya\b|tofu|सोया/i],
  ["tree_nut", /tree ?nuts?|cashews?|almonds?|walnuts?|pistachios?|kaju|badam|काजू|बादाम/i],
  ["egg", /\beggs?\b|anda|ande|अंडा|अंडे/i],
  ["shellfish", /shellfish|prawns?|shrimps?|crab|lobster|jhinga|झींगा/i],
];

const CUISINE_ALIASES: Array<[string, RegExp]> = [
  ["Biryani", /biryani|बिरयानी/i],
  ["South Indian", /south indian|dosa|idli|uttapam|vada|sambar|डोसा|इडली/i],
  ["North Indian", /north indian|paneer|paratha|dal|naan|chole|thali|पनीर|दाल|पराठा/i],
  ["Chinese", /chinese|noodles|fried rice|manchurian|schezwan|चाइनीज|नूडल्स/i],
  ["Street Food", /street food|chaat|pani puri|pav bhaji|vada pav|bhel|चाट|पाव भाजी/i],
  ["Healthy", /healthy|salad|khichdi|quinoa|sprouts|सलाद|खिचड़ी/i],
  ["Seafood", /seafood|fish|prawn|crab|मछली|झींगा/i],
  ["Desserts", /meetha|mitha|mittha|desserts?|sweets?|mithai|gulab jamun|rasmalai|brownie|custard|kheer|halwa|kulfi|ice cream|cake|मीठा|मिठाई|गुलाब जामुन/i],
];

function detectHinglish(text: string, mode: VoiceLangMode): boolean {
  if (mode === "hi-IN") return true;
  if (/[\u0900-\u097F]/.test(text)) return true;
  return /\b(karo|kardo|kar do|mangwa|mangwao|chahiye|dikhao|batao|haan|han|pakka|theek|thik|nahi|nai|mat|rehne|band|ruk|mera|meri|kahan|kitna|hua|hai|hoon|hu|main|mai|mujhe|andar|neeche|kam|mein|me|teekha|tikha|chatpata|halka|do|teen|char|chaar|paanch|ek|aur|daal|pehla|dusra|doosra|teesra|pichla|wapas|badal|hata|hatao|nikal|khali|bhej|moongphali|doodh|khana|bhai|yaar)\b/i.test(
    text,
  );
}

function scoreVoice(v: SpeechSynthesisVoice, mode: VoiceLangMode): number {
  const name = (v.name || "").toLowerCase();
  const lang = (v.lang || "").toLowerCase();
  let score = 0;
  if (mode === "hi-IN") {
    if (lang === "hi-in" || lang === "hi_in") score += 60;
    else if (lang === "en-in" || lang === "en_in") score += 32;
    else if (lang.startsWith("en")) score += 12;
    else return -100;
  } else {
    if (lang === "en-in" || lang === "en_in") score += 45;
    else if (lang === "hi-in" || lang === "hi_in") score += 28;
    else if (lang.startsWith("en-gb") || lang.startsWith("en-us")) score += 24;
    else if (lang.startsWith("en")) score += 16;
    else return -100;
  }
  if (/natural|neural|online|premium|enhanced|studio/i.test(name)) score += 35;
  if (/google/i.test(name)) score += 24;
  if (/neerja|veena|lekha|prabhat|swara|madhur|aria|samantha|ava|zoe|karen|moira|tessa/i.test(name)) score += 18;
  if (/compact|espeak|albert|bells|boing|bubbles|cellos|deranged|fred|hysterical|organ|whisper|zarvox/i.test(name)) score -= 60;
  return score;
}

function cleanReplyText(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\|\s*(?:#|dish|restaurant|price(?:\s*\([^)]*\))?|eta(?:\s*\([^)]*\))?|rating|time|item|option|:?-{2,}:?)\s*(?=\|)/gi, " ")
    .replace(/\|(?:\s*:?-{2,}:?\s*\|)+/g, " ")
    .replace(/\|\s*\|\s*/g, ". ")
    .replace(/\s*\|\s*/g, " · ")
    .replace(/^#+\s*/gm, "")
    .replace(/\s*#(?=\s|$)/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/-{3,}/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u2B50\uFE0F]+/gu, "")
    .replace(/(?:·\s*)+/g, "· ")
    .replace(/([.:!?])\s*·\s*/g, "$1 ")
    .replace(/\s*·\s*([.:!?])/g, "$1")
    .replace(/^\s*·\s*|\s*·\s*$/g, "")
    .replace(/\.{2,}/g, ".")
    .replace(/[ \t\r\n]+/g, " ")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/,\s*$/g, "")
    .trim();
}

function humanizeSpeech(raw: string): string {
  return cleanReplyText(raw)
    .replace(/₹\s*(\d+(?:\.\d{1,2})?)/g, "$1 rupees")
    .replace(/\bETA\b/g, "delivery time")
    .replace(/(\d+)\s*-\s*(\d+)\s*(?:min|mins|m)\b/gi, "$1 to $2 minutes")
    .replace(/(\d+)\s*m\b/g, "$1 minutes")
    .replace(/\b(\d+(?:\.\d)?)\s*\/\s*5\b/g, "$1 out of 5")
    .replace(/[·#*_~`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface SpeechChunk {
  text: string;
  isQuestion: boolean;
  endsSentence: boolean;
  pauseMs: number;
}

function splitHumanChunks(raw: string): SpeechChunk[] {
  const clean = humanizeSpeech(raw);
  if (!clean) return [];
  const parts = clean.match(/[^.!?,;:—]+[.!?,;:—]*/g) || [clean];
  const chunks: SpeechChunk[] = [];
  for (const part of parts) {
    const piece = part.trim();
    if (!piece) continue;
    const tail = piece.slice(-1);
    const endsSentence = tail === "." || tail === "!" || tail === "?";
    const endsClause = tail === "," || tail === ";" || tail === ":" || tail === "—";
    const prev = chunks[chunks.length - 1];
    if (prev && !prev.endsSentence && prev.text.split(" ").length <= 2 && !endsSentence) {
      prev.text += ` ${piece}`;
      prev.pauseMs = endsClause ? 195 : 120;
      prev.endsSentence = endsSentence;
    } else {
      chunks.push({
        text: piece,
        isQuestion: tail === "?",
        endsSentence,
        pauseMs: endsSentence ? 380 : endsClause ? 195 : 120,
      });
    }
  }
  return chunks;
}

function parseBudget(text: string): number | null {
  const m1 = /(?:under|below|within|less than|budget(?: of| to)?|max(?:imum)?|andar|neeche|kam)\s*(?:rs\.?|inr|₹|rupees|rupaye|rupe)?\s*(\d{2,5})/i.exec(text);
  if (m1 && m1[1]) return Number(m1[1]);
  const m2 = /(\d{2,5})\s*(?:rs|rupees|rupaye|rupe|inr|₹)?\s*(?:ke\s*andar|ke\s*neeche|ke\s*niche|se\s*kam|tak|के\s*अंदर|के\s*नीचे|से\s*कम|तक)/i.exec(text);
  if (m2 && m2[1]) return Number(m2[1]);
  const r = /(\d{2,5})\s*(?:rs|rupees|rupaye|rupe|inr|₹|रुपये|रुपए)/i.exec(text);
  return r && r[1] ? Number(r[1]) : null;
}

function parseEta(text: string): number | null {
  const m1 = /(?:within|under|in|less than)\s*(\d{1,3})\s*(?:min|mins|minutes|मिनट)/i.exec(text);
  if (m1 && m1[1]) return Number(m1[1]);
  const m2 = /(\d{1,3})\s*(?:min|mins|minutes|मिनट)\s*(?:mein|me|ke\s*andar|में|के\s*अंदर)/i.exec(text);
  return m2 && m2[1] ? Number(m2[1]) : null;
}

const QUICK_COMPLETE_RE =
  /^(yes|yeah|yep|yup|confirm|confirm order|place it|place order|go ahead|no|nope|cancel|stop|stop listening|checkout|check out|preview|preview order|open cart|close cart|clear cart|empty cart|track order|track my order|where is my order|show orders|go home|make it two|double it|remove|undo|thank you|thanks|cash on delivery|cod|online payment|haan|han|ha|pakka|theek hai|thik hai|nahi|nai|band karo|ruk jao|chup|order confirm|confirm karo|bhej do|cart dikhao|cart kholo|bill kitna|bill batao|total batao|do kar do|double kar do|shukriya|dhanyavad|हाँ|हां|नहीं|कन्फर्म|पक्का|ठीक है|रुक जाओ|बंद करो|धन्यवाद|शुक्रिया)$/i;
const INCOMPLETE_TAIL_RE =
  /(?:,|—|-|\b(?:and|or|but|with|without|under|below|within|in|into|to|for|from|of|at|on|by|no|not|dont|don't|a|an|the|my|your|some|any|make|order|get|add|want|need|give|show|find|search|allergic|less|more|very|really|please|also|plus|that|which|who|i|am|i'm|is|eat|something|have|aur|ya|bina|ke|se|ko|ki|ka|mein|me|nahi|nai|mat|kuch|mujhe|main|mai|ek|do|teen|char|chaar|paanch|thoda|bahut|wala|wali|pe|par))\s*$/i;

function getSmartSilenceMs(text: string): number {
  const clean = text.replace(/[.!?]+$/g, "").trim();
  if (!clean) return 2400;
  if (QUICK_COMPLETE_RE.test(clean)) return 1100;
  if (INCOMPLETE_TAIL_RE.test(clean)) return 3400;
  return 2400;
}

function parseQty(text: string): number {
  const scrubbed = text
    .replace(/(?:under|below|within|less than|budget(?:\s+of|\s+to)?|max(?:imum)?|up\s+to)\s*(?:rs\.?|inr|₹|rupees|rupaye|rupe)?\s*\d+/gi, " ")
    .replace(/₹\s*\d+(?:\.\d{1,2})?/gi, " ")
    .replace(/\d+\s*(?:rs\.?|rupees|rupaye|rupe|inr|₹|रुपये|रुपए|ke\s*andar|ke\s*neeche|ke\s*niche|se\s*kam|tak|min|mins|minutes|मिनट)/gi, " ")
    .replace(/\b(?:within|in|under)\s+\d+\s*(?:m|min|mins|minutes)?\b/gi, " ")
    .replace(/\b(?:rating|rated|above|over|stars?)\s*\d+(?:\.\d+)?\b/gi, " ")
    .replace(/\b(?:first|1st|second|2nd|third|3rd|option|number)\s*\d*\b/gi, " ");
  const explicit = /\b(\d{1,2})\s*(?:plates?|bowls?|items?|pieces?|pcs|servings?|orders?|x|times|qty|quantity|nos?|biryanis?|dosas?|parathas?|rolls?|momos?|burgers?|pizzas?|curries?|thalis?)\b/i.exec(scrubbed);
  if (explicit && explicit[1]) return Math.min(20, Math.max(1, parseInt(explicit[1], 10)));
  const digit = /\b(\d{1,2})\b/.exec(scrubbed);
  if (digit && digit[1]) return Math.min(20, Math.max(1, parseInt(digit[1], 10)));
  if (/\b(two|double|do)\b|दो/i.test(scrubbed)) return 2;
  if (/\b(three|triple|teen|tin)\b|तीन/i.test(scrubbed)) return 3;
  if (/\b(four|char|chaar)\b|चार/i.test(scrubbed)) return 4;
  if (/\b(five|paanch|panch)\b|पांच|पाँच/i.test(scrubbed)) return 5;
  return 1;
}

export function VoiceAssistant() {
  const router = useRouter();
  const { user, refreshProfile, refreshCart } = useAuth();
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [handsFree, setHandsFree] = useState(true);
  const [muted, setMuted] = useState(false);
  const [status, setStatus] = useState("Tap mic & speak");
  const [logs, setLogs] = useState<VoiceLog[]>([]);
  const [typed, setTyped] = useState("");
  const [interimText, setInterimText] = useState("");
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceURI, setVoiceURI] = useState("");
  const [speed, setSpeed] = useState(0.98);
  const [langMode, setLangMode] = useState<VoiceLangMode>("hinglish");
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  const [optionCards, setOptionCards] = useState<Array<{ id: string; name: string; restName: string; restId: string; total: number; eta: number; spiceLevel: number }>>([]);
  const [paymentMethod, setPaymentMethod] = useState<"COD" | "ONLINE" | null>(null);
  const [activePairing, setActivePairing] = useState<{ dishId: string; name: string; restName: string; price: number; isSameRestaurant: boolean } | null>(null);

  const recRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);
  const lastBotSpokenRef = useRef("");
  const lastBotEndedAtRef = useRef(0);
  const convStageRef = useRef<"idle" | "browsing" | "offered_pairing" | "offered_coupon" | "awaiting_payment" | "awaiting_confirm" | "awaiting_high_value">("idle");
  const voiceConvIdRef = useRef<string | null>(null);
  const llmAvailableRef = useRef<boolean | null>(null);
  const pendingPairingRef = useRef<{ dishId: string; name: string; restName: string; price: number; isSameRestaurant: boolean } | null>(null);
  const suggestedCouponRef = useRef<{ code: string; title: string } | null>(null);
  const paymentMethodRef = useRef<"COD" | "ONLINE" | null>(null);
  const recSilenceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recManualStopRef = useRef(false);
  const recDispatchedRef = useRef(false);
  const recFinalRef = useRef("");
  const recInterimRef = useRef("");
  const recNoSpeechRef = useRef(0);
  const recLangRef = useRef<string>("en-IN");
  const speechRunRef = useRef(0);
  const speechPauseRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewRef = useRef<OrderPreview | null>(null);
  const awaitingConfirmRef = useRef(false);
  const awaitingHVRef = useRef(false);
  const lastDishesRef = useRef<Array<{ id: string; name: string; restName: string; restId?: string; spiceLevel: number }>>([]);
  const lastAddedRef = useRef<{ id: string; name: string; restName: string; restId?: string; spiceLevel: number } | null>(null);
  const backupDishRef = useRef<{ id: string; name: string; restName: string; restId?: string; spiceLevel: number } | null>(null);
  const cmdStartRef = useRef(0);
  const cacheRef = useRef<Map<string, { ts: number; data: { restaurants: RestaurantCardData[] } }>>(new Map());
  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs, interimText]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setVoiceURI(localStorage.getItem("twiggy_voice_uri") || "");
    const savedLang = localStorage.getItem("twiggy_voice_lang") as VoiceLangMode | null;
    if (savedLang === "hinglish" || savedLang === "hi-IN" || savedLang === "en-IN") setLangMode(savedLang);
    const savedSpeed = Number(localStorage.getItem("twiggy_voice_speed") || "0.98");
    if (Number.isFinite(savedSpeed) && savedSpeed >= 0.8 && savedSpeed <= 1.15) setSpeed(savedSpeed);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const loadVoices = () => {
      const sorted = window.speechSynthesis
        .getVoices()
        .filter((v) => /^(en|hi)/i.test(v.lang))
        .sort((a, b) => scoreVoice(b, langMode) - scoreVoice(a, langMode));
      setVoices(sorted.slice(0, 12));
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }, [langMode]);

  const appendLog = useCallback((role: "user" | "bot", text: string) => {
    setLogs((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, role, text }]);
  }, []);

  const isLikelyEcho = useCallback((heard: string) => {
    const bot = lastBotSpokenRef.current;
    if (!bot || !heard) return false;
    if (Date.now() - lastBotEndedAtRef.current > 2200) return false;
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0900-\u097F\s]/g, " ").replace(/\s+/g, " ").trim();
    const hWords = norm(heard).split(" ").filter((w) => w.length > 2);
    const bSet = new Set(norm(bot).split(" ").filter((w) => w.length > 2));
    if (hWords.length < 3 || bSet.size === 0) return false;
    return hWords.filter((w) => bSet.has(w)).length / hWords.length >= 0.65;
  }, []);

  const dispatchCaptured = useCallback((phraseOverride?: string) => {
    const clean = (
      phraseOverride !== undefined ? phraseOverride : `${recFinalRef.current} ${recInterimRef.current}`
    )
      .replace(/\s+/g, " ")
      .trim();
    if (recSilenceRef.current) {
      clearTimeout(recSilenceRef.current);
      recSilenceRef.current = null;
    }
    if (!clean || recDispatchedRef.current) return;
    if (isLikelyEcho(clean)) {
      recFinalRef.current = "";
      recInterimRef.current = "";
      setInterimText("");
      return;
    }
    recDispatchedRef.current = true;
    recManualStopRef.current = true;
    recFinalRef.current = "";
    recInterimRef.current = "";
    setInterimText("");
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    setListening(false);
    setStatus("Processing…");
    void runCommandRef.current?.(clean);
  }, [isLikelyEcho]);

  const stopListening = useCallback(() => {
    if (recSilenceRef.current) {
      clearTimeout(recSilenceRef.current);
      recSilenceRef.current = null;
    }
    if (recRetryRef.current) {
      clearTimeout(recRetryRef.current);
      recRetryRef.current = null;
    }
    recManualStopRef.current = true;
    recFinalRef.current = "";
    recInterimRef.current = "";
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    setListening(false);
    setInterimText("");
  }, []);

  const startListening = useCallback(() => {
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) {
      appendLog("bot", "Voice recognition is unavailable in this browser (try Chrome, Edge, or Safari).");
      return;
    }
    if (speechPauseRef.current) {
      clearTimeout(speechPauseRef.current);
      speechPauseRef.current = null;
    }
    if (recRetryRef.current) {
      clearTimeout(recRetryRef.current);
      recRetryRef.current = null;
    }
    speechRunRef.current++;
    window.speechSynthesis?.cancel(); // instant barge-in
    recManualStopRef.current = false;
    recDispatchedRef.current = false;

    const targetLang = langMode === "hi-IN" ? "hi-IN" : "en-IN";
    if (recRef.current && recLangRef.current !== targetLang) {
      try {
        recRef.current.abort?.();
      } catch {
        // ignore
      }
      recRef.current = null;
    }

    if (!recRef.current) {
      const rec = new Ctor();
      rec.lang = targetLang;
      recLangRef.current = targetLang;
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        recDispatchedRef.current = false;
        recManualStopRef.current = false;
        recFinalRef.current = "";
        recInterimRef.current = "";
        if (recSilenceRef.current) clearTimeout(recSilenceRef.current);
        setListening(true);
        setStatus("Listening… speak your full command");
      };

      rec.onresult = (event) => {
        if (recDispatchedRef.current || recManualStopRef.current) return;
        recNoSpeechRef.current = 0;

        // Accumulate EVERY segment from index 0 so earlier final parts are never dropped
        const finalParts: string[] = [];
        const interimParts: string[] = [];
        for (let i = 0; i < event.results.length; i++) {
          const item = event.results[i];
          if (!item || !item[0]) continue;
          const tr = (item[0].transcript || "").trim();
          if (!tr) continue;
          if (item.isFinal) finalParts.push(tr);
          else interimParts.push(tr);
        }

        recFinalRef.current = finalParts.join(" ").replace(/\s+/g, " ").trim();
        recInterimRef.current = interimParts.join(" ").replace(/\s+/g, " ").trim();
        const fullText = `${recFinalRef.current} ${recInterimRef.current}`.trim();
        if (!fullText) return;

        setInterimText(fullText);
        if (recSilenceRef.current) clearTimeout(recSilenceRef.current);
        const waitMs = getSmartSilenceMs(fullText);
        setStatus(
          waitMs >= 2200
            ? "Listening… keep going"
            : waitMs <= 900
              ? "Got it…"
              : "Listening… pause when done",
        );
        recSilenceRef.current = setTimeout(() => dispatchCaptured(fullText), waitMs);
      };

      rec.onerror = (ev) => {
        if (recSilenceRef.current) clearTimeout(recSilenceRef.current);
        if (ev.error === "aborted" && (recDispatchedRef.current || recManualStopRef.current)) return;
        if (ev.error === "no-speech") {
          setInterimText("");
          setListening(false);
          if (handsFree && !recManualStopRef.current && recNoSpeechRef.current < 4) {
            recNoSpeechRef.current++;
            setStatus("Didn't catch that — listening again…");
            recRetryRef.current = setTimeout(() => {
              if (!recManualStopRef.current) startListening();
            }, 320);
            return;
          }
          setStatus("Tap mic & speak");
          return;
        }
        setInterimText("");
        setListening(false);
        setStatus(ev.error === "not-allowed" ? "Mic blocked" : "Ready");
      };

      rec.onend = () => {
        if (recSilenceRef.current) clearTimeout(recSilenceRef.current);
        setListening(false);
        const leftover = `${recFinalRef.current} ${recInterimRef.current}`.trim();
        if (!recDispatchedRef.current && !recManualStopRef.current && leftover.length >= 2) {
          dispatchCaptured(leftover);
          return;
        }
        setInterimText("");
      };
      recRef.current = rec;
    }

    try {
      recRef.current.start();
    } catch {
      recRetryRef.current = setTimeout(() => {
        if (!recManualStopRef.current) {
          try {
            recRef.current?.start();
          } catch {
            // ignore
          }
        }
      }, 220);
    }
  }, [appendLog, langMode, handsFree, dispatchCaptured]);

  const cancelSpeech = useCallback(() => {
    speechRunRef.current++;
    if (speechPauseRef.current) {
      clearTimeout(speechPauseRef.current);
      speechPauseRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const speak = useCallback(
    (text: string, listenAfter = false) => {
      if (cmdStartRef.current > 0) {
        setLatencyMs(Math.max(1, Math.round(performance.now() - cmdStartRef.current)));
        cmdStartRef.current = 0;
      }
      appendLog("bot", text);
      lastBotSpokenRef.current = text;
      cancelSpeech();
      if (muted || typeof window === "undefined" || !("speechSynthesis" in window)) {
        lastBotEndedAtRef.current = Date.now();
        if (listenAfter && handsFree) {
          speechPauseRef.current = setTimeout(() => startListening(), 650);
        }
        return;
      }
      const chunks = splitHumanChunks(text);
      if (!chunks.length) {
        lastBotEndedAtRef.current = Date.now();
        if (listenAfter && handsFree) {
          speechPauseRef.current = setTimeout(() => startListening(), 650);
        }
        return;
      }
      const runId = ++speechRunRef.current;
      const chosen = voiceURI ? voices.find((v) => v.voiceURI === voiceURI) : voices[0];
      let i = 0;

      const playNext = () => {
        if (runId !== speechRunRef.current) return;
        const chunk = chunks[i++];
        if (!chunk) {
          lastBotEndedAtRef.current = Date.now();
          setStatus(listenAfter ? "Ready — listening shortly…" : "Tap orb & speak");
          if (listenAfter && handsFree) {
            speechPauseRef.current = setTimeout(() => {
              if (runId === speechRunRef.current) startListening();
            }, 700);
          }
          return;
        }
        const utter = new SpeechSynthesisUtterance(chunk.text);
        utter.rate = speed;
        utter.pitch = chunk.isQuestion ? 1.04 : 1.0;
        if (chosen) {
          utter.voice = chosen;
          utter.lang = chosen.lang;
        } else {
          utter.lang = "en-IN";
        }
        utter.onstart = () => {
          if (runId === speechRunRef.current) setStatus("Speaking…");
        };
        utter.onend = () => {
          if (runId !== speechRunRef.current) return;
          if (i < chunks.length && chunk.pauseMs > 0) {
            speechPauseRef.current = setTimeout(playNext, chunk.pauseMs);
          } else {
            playNext();
          }
        };
        utter.onerror = () => {
          if (runId === speechRunRef.current) setStatus("Ready");
        };
        window.speechSynthesis.speak(utter);
      };

      playNext();
    },
    [appendLog, cancelSpeech, muted, handsFree, speed, voiceURI, voices, startListening],
  );

  const runCommand = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || isLikelyEcho(text)) return;
      cmdStartRef.current = performance.now();
      appendLog("user", text);
      const low = text.toLowerCase().trim();
      const cleanedSocial = low.replace(/[.!?,]+/g, "").trim();
      const isHi = detectHinglish(text, langMode);
      const say = (en: string, hi: string) => (isHi ? hi : en);

      const proceedToCouponOrPayment = async (prefix = "") => {
        const c = await apiFetch<CartView>("/api/cart");
        if (!c.items.length) {
          speak(say(`${prefix}Your cart is empty right now — what would you like to order?`, `${prefix}Aapka cart khali hai — kya order karna chahenge?`), true);
          return;
        }
        try {
          const promos = await apiFetch<{ promotions: Array<{ code: string; title: string; minOrderAmount: number; city: string | null; isAutoApply: boolean }> }>("/api/promotions");
          const city = c.restaurant?.city || user?.city || "Bengaluru";
          const manual = promos.promotions.find((p) => (!p.city || p.city.toLowerCase() === city.toLowerCase()) && c.pricing.subtotal >= p.minOrderAmount && !p.isAutoApply);
          if (manual && c.pricing.appliedCouponCode !== manual.code) {
            suggestedCouponRef.current = { code: manual.code, title: manual.title };
            convStageRef.current = "offered_coupon";
            speak(say(`${prefix}There's also an ongoing coupon ${manual.code} (${manual.title}). Want me to apply it before we pick Cash on Delivery or online payment?`, `${prefix}Abhi coupon ${manual.code} (${manual.title}) chal raha hai. Laga doon? Uske baad Cash on Delivery ya online payment choose kar sakte hain.`), true);
            return;
          }
        } catch {
          // ignore
        }
        const savedNote = c.pricing.appliedCouponCode ? say(` ${c.pricing.appliedCouponCode} already saved you ${formatINR(c.pricing.discountAmount)}!`, ` ${c.pricing.appliedCouponCode} se ${formatINR(c.pricing.discountAmount)} bach gaye!`) : "";
        if (!paymentMethodRef.current) {
          convStageRef.current = "awaiting_payment";
          speak(say(`${prefix}Your total is ${formatINR(c.pricing.finalPayable)}.${savedNote} How would you like to pay — Cash on Delivery or online payment?`, `${prefix}Total ${formatINR(c.pricing.finalPayable)} hai.${savedNote} Payment kaise karenge — Cash on Delivery ya online payment?`), true);
          return;
        }
        const prev = await apiFetch<OrderPreview>("/api/orders/preview", { method: "POST", body: {} });
        previewRef.current = prev;
        awaitingConfirmRef.current = true;
        awaitingHVRef.current = false;
        convStageRef.current = "awaiting_confirm";
        const payLbl = paymentMethodRef.current === "COD" ? "Cash on Delivery" : "Online Payment";
        speak(say(`${prefix}All set with ${payLbl}!${savedNote} Total ${formatINR(prev.pricing.finalPayable)}, ETA ${prev.eta?.totalEtaMinutes} mins. Should I place the order?`, `${prefix}${payLbl} ke saath taiyaar hai!${savedNote} Total ${formatINR(prev.pricing.finalPayable)}, ~${prev.eta?.totalEtaMinutes} min. Place kar doon?`), true);
      };

      const findPairing = async (restId: string | undefined, city: string, isSpicy: boolean) => {
        if (!isSpicy || !restId) return null;
        try {
          const des = await apiFetch<{ restaurants: RestaurantCardData[] }>(`/api/restaurants?city=${encodeURIComponent(city)}&cuisine=Desserts&limit=2`);
          const sr = des.restaurants[0];
          const sd = sr?.matchingDishes[0];
          if (sr && sd) return { dishId: sd.id, name: sd.name, restName: sr.name, price: sd.price, isSameRestaurant: sr.id === restId };
        } catch {
          // ignore
        }
        return null;
      };

      try {
        if (/\b(thank you|thanks|thank u|thx|tysm|shukriya|dhanyavad|dhanyawad|appreciate it)\b|धन्यवाद|शुक्रिया|थैंक यू/.test(low) && !/\b(order|add|apply|confirm|place|cod|cash|online)\b/.test(low)) {
          convStageRef.current = "idle";
          pendingPairingRef.current = null;
          setActivePairing(null);
          setOptionCards([]);
          speak(say("You're so welcome! Hope you love the food and our service. Tap the orb anytime you're craving something else!", "Aapka bahut shukriya! Ummeed hai aapko khana aur service pasand aayegi. Jab bhi kuch mangwana ho, bas orb dabaiye!"), false);
          return;
        }
        if (/^(hi|hello|hey|hey genie|hey jenny|hi genie|hi jenny|namaste|good morning|good afternoon|good evening)$/i.test(cleanedSocial)) {
          speak(say("Hey! I'm Genie, your Twiggy food assistant. I can find dishes safely matching your diet and allergies, suggest pairings, apply ongoing coupons, and check out with Cash on Delivery or online payment. What sounds good today?", "Namaste! Main Genie hoon, aapki Twiggy food assistant. Safe dishes, pairings, ongoing coupons aur Cash on Delivery ya online payment — sab handle karungi. Aaj kya khane ka mann hai?"), true);
          return;
        }
        if (/\b(who are you|what can you do|how do you work|help me)\b/.test(low)) {
          speak(say("I'm Genie! Tell me if you want something spicy, sweet (meetha), or a budget. I'll share my top pick plus the best safe options, suggest a pairing, check coupons, and ask if you'd like Cash on Delivery or online payment.", "Main Genie hoon! Bas batayiye — spicy, meetha, ya budget. Best pick, options, pairing, coupons, aur Cash on Delivery ya online payment sab pooch kar order karungi."), true);
          return;
        }
        if (/\b(cash on delivery|\bcod\b|pay by cash|pay on delivery|online payment|pay online|\bupi\b|gpay|phonepe|paytm|card)\b/i.test(low)) {
          const isCod = /\b(cash on delivery|\bcod\b|pay by cash|pay on delivery)\b/i.test(low);
          paymentMethodRef.current = isCod ? "COD" : "ONLINE";
          setPaymentMethod(isCod ? "COD" : "ONLINE");
          await proceedToCouponOrPayment(say(`${isCod ? "Cash on Delivery" : "Online Payment"} noted! `, `${isCod ? "Cash on Delivery" : "Online Payment"} note kar liya! `));
          return;
        }
        if (convStageRef.current === "offered_coupon" && suggestedCouponRef.current) {
          if (/\b(yes|yeah|sure|apply|haan|han|laga do|ok)\b|हाँ|लगा दो/.test(low) && !/\b(no|skip|nahi|mat)\b/.test(low)) {
            const code = suggestedCouponRef.current.code;
            suggestedCouponRef.current = null;
            await apiFetch("/api/cart", { method: "PATCH", body: { couponCode: code } });
            await refreshCart();
            await proceedToCouponOrPayment(say(`Applied ${code}! `, `${code} laga diya! `));
            return;
          }
          if (/\b(no|nope|skip|nahi|rehne do)\b/.test(low)) {
            suggestedCouponRef.current = null;
            await proceedToCouponOrPayment(say("No problem, skipping the coupon. ", "Theek hai, coupon skip kar diya. "));
            return;
          }
        }
        if (convStageRef.current === "offered_pairing" && pendingPairingRef.current) {
          if (/\b(yes|yeah|sure|add it|haan|han|daal do)\b/.test(low) && !/\b(no|skip|nahi|bas)\b/.test(low)) {
            const p = pendingPairingRef.current;
            pendingPairingRef.current = null;
            setActivePairing(null);
            if (p.isSameRestaurant) {
              await apiFetch("/api/cart/items", { method: "POST", body: { dishId: p.dishId, quantity: 1, replaceCart: false } });
              await refreshCart();
              await proceedToCouponOrPayment(say(`Added ${p.name}! `, `${p.name} add kar diya! `));
            } else {
              await proceedToCouponOrPayment(say(`Our cart orders from one restaurant at a time, so I kept your main dish safe and noted ${p.name} from ${p.restName} for next! `, `Ek cart mein ek hi restaurant se order hota hai, isliye main dish safe rakhi! `));
            }
            return;
          }
          if (/\b(no|nope|skip|only|just|nahi|bas)\b/.test(low)) {
            pendingPairingRef.current = null;
            setActivePairing(null);
            await proceedToCouponOrPayment(say("Got it, just your main dish! ", "Theek hai, bas aapki main dish! "));
            return;
          }
        }
        if (/\b(stop listening|bye|sleep|band karo|ruk jao|chup)\b|बंद करो|रुक जाओ/.test(low)) {
          stopListening();
          speak(say("Okay, I'll pause here. Tap the orb anytime!", "Theek hai, sunna band kar rahi hoon."), false);
          return;
        }

        // Primary Brain: Real Groq LLM + MCP Tools (via /api/chat SSE)
        try {
          if (llmAvailableRef.current === null) {
            const st = await apiFetch<{ llmConfigured: boolean }>("/api/chat/status");
            llmAvailableRef.current = Boolean(st?.llmConfigured);
          }
          if (llmAvailableRef.current) {
            setStatus("Thinking…");
            const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
            const token = typeof window !== "undefined" ? localStorage.getItem("twiggy_token") : null;
            if (token) {
              const res = await fetch(`${apiBase}/api/chat`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                  message: text,
                  ...(voiceConvIdRef.current ? { conversationId: voiceConvIdRef.current } : {}),
                }),
              });
              if (res.ok && res.body) {
                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                let buf = "";
                let evName = "";
                let finalReply = "";
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  buf += decoder.decode(value, { stream: true });
                  const lines = buf.split("\n");
                  buf = lines.pop() || "";
                  for (const rawLine of lines) {
                    const line = rawLine.trim();
                    if (!line) { evName = ""; continue; }
                    if (line.startsWith("event:")) { evName = line.slice(6).trim(); continue; }
                    if (!line.startsWith("data:")) continue;
                    let data: Record<string, unknown>;
                    try { data = JSON.parse(line.slice(5).trim()) as Record<string, unknown>; } catch { continue; }
                    if (evName === "conversation" && typeof data.conversationId === "string") voiceConvIdRef.current = data.conversationId;
                    else if (evName === "tool_call" && typeof data.toolName === "string") setStatus(`Using ${data.toolName.replace(/_/g, " ")}…`);
                    else if (evName === "tool_result" && data.entry && typeof data.entry === "object") {
                      const entry = data.entry as { toolName?: string; structured?: { restaurants?: RestaurantCardData[] } };
                      if (entry.toolName === "search_restaurants" && Array.isArray(entry.structured?.restaurants)) {
                        const found = entry.structured!.restaurants.flatMap((r) =>
                          r.matchingDishes.slice(0, 1).map((d) => ({
                            id: d.id, name: d.name, restName: r.name, restId: r.id, spiceLevel: d.spiceLevel,
                            total: d.estimatedTotalIfOrderedAlone, eta: d.estimatedEtaMinutes,
                          })),
                        );
                        if (found.length) {
                          lastDishesRef.current = found.slice(0, 3);
                          setOptionCards(found.slice(0, 3));
                          convStageRef.current = "browsing";
                        }
                      }
                    }
                    else if (evName === "cart_updated") void refreshCart();
                    else if (evName === "confirmation_required" && data.preview) {
                      previewRef.current = data.preview as OrderPreview;
                      awaitingConfirmRef.current = true;
                      void refreshCart();
                    } else if (evName === "done" && typeof data.reply === "string") finalReply = data.reply;
                  }
                }
                if (finalReply) {
                  const isBye = /\b(thank you|thanks|shukriya|dhanyavad)\b|धन्यवाद|शुक्रिया/.test(low);
                  speak(cleanReplyText(finalReply), !isBye);
                  return;
                }
              }
            }
          }
        } catch {
          // Graceful fallback to local conversational engine below
        }
        if (/\b(show|open|view|dikhao)\s*orders\b|orders?\s*dikhao|ऑर्डर\s*दिखाओ/.test(low)) {
          router.push("/orders");
          speak(say("Opening orders.", "Orders dikha rahi hoon."), false);
          return;
        }
        if (awaitingHVRef.current && previewRef.current) {
          if (/\b(yes|confirm|high value|proceed|go ahead|haan|han|pakka|theek hai|kar do|kardo)\b|हाँ|कन्फर्म|पक्का/.test(low) && !/\b(no|cancel|stop|nahi|mat)\b|नहीं/.test(low)) {
            const ord = await apiFetch<OrderRecord>("/api/orders", {
              method: "POST",
              body: { confirmationId: previewRef.current.confirmationId, highValueConfirmed: true },
            });
            awaitingConfirmRef.current = false;
            awaitingHVRef.current = false;
            previewRef.current = null;
            await refreshCart();
            router.push("/orders");
            speak(say(`Placed from ${ord.restaurantName}, ${formatINR(ord.finalPayable)}, ETA ${ord.estimatedEtaMinutes} mins.`, `Done! ${ord.restaurantName} se bada order place ho gaya, total ${formatINR(ord.finalPayable)}.`), false);
            return;
          }
          if (/\b(no|cancel|stop|nahi|mat karo|rehne do)\b|नहीं|कैंसल/.test(low)) {
            awaitingConfirmRef.current = false;
            awaitingHVRef.current = false;
            speak(say("Checkout cancelled.", "Checkout cancel kar diya."), true);
            return;
          }
        }
        if (awaitingConfirmRef.current && previewRef.current) {
          if (/\b(yes|confirm|place it|go ahead|sure|haan|han|pakka|theek hai|kar do|kardo|bhej do)\b|हाँ|कन्फर्म|पक्का|कर दो/.test(low) && !/\b(no|cancel|stop|nahi|mat|ruko)\b|नहीं/.test(low)) {
            if (previewRef.current.requiresHighValueConfirmation) {
              awaitingHVRef.current = true;
              speak(say(`Total is ${formatINR(previewRef.current.pricing.finalPayable)}, over ₹2,000. Say 'Confirm high value order'.`, `Yeh order ${formatINR(previewRef.current.pricing.finalPayable)} ka hai, 2000 se upar. Pakka karne ke liye boliye, 'Haan confirm high value order'.`), true);
              return;
            }
            const ord = await apiFetch<OrderRecord>("/api/orders", {
              method: "POST",
              body: { confirmationId: previewRef.current.confirmationId, highValueConfirmed: false },
            });
            awaitingConfirmRef.current = false;
            previewRef.current = null;
            await refreshCart();
            router.push("/orders");
            speak(say(`Order confirmed from ${ord.restaurantName}! ${formatINR(ord.finalPayable)}, ETA ${ord.estimatedEtaMinutes} mins.`, `Badhiya! ${ord.restaurantName} se order confirm ho gaya. Total ${formatINR(ord.finalPayable)}, lagbhag ${ord.estimatedEtaMinutes} minute.`), false);
            return;
          }
          if (/\b(no|cancel|stop|nahi|mat|rehne do|ruko)\b|नहीं|कैंसल/.test(low)) {
            awaitingConfirmRef.current = false;
            speak(say("Cancelled.", "Theek hai, order place nahi kiya."), true);
            return;
          }
        }
        if (/\b(cancel\s+(my\s+|the\s+)?order|order\s+cancel)\b|ऑर्डर\s*कैंसल/.test(low)) {
          const data = await apiFetch<{ orders: OrderRecord[] }>("/api/orders");
          const active = data.orders.find((o) => o.canCancel);
          if (!active) { speak(say("No cancellable order found.", "Abhi koi order cancel nahi ho sakta."), true); return; }
          await apiFetch(`/api/orders/${active.orderId}/cancel`, { method: "POST", body: { reason: "Cancelled by voice" } });
          router.push("/orders");
          speak(say(`Cancelled order from ${active.restaurantName}.`, `${active.restaurantName} wala order cancel kar diya.`), true);
          return;
        }
        if (/\b(track|where is|status|kahan hai|kahan tak|pahuncha)\b|कहाँ|कहां/.test(low)) {
          const data = await apiFetch<{ orders: OrderRecord[] }>("/api/orders");
          const latest = data.orders[0];
          if (!latest) { speak(say("No orders yet.", "Abhi tak koi order nahi hai."), true); return; }
          router.push("/orders");
          speak(say(`${latest.restaurantName} order is ${latest.status.replace(/_/g, " ").toLowerCase()}.`, `${latest.restaurantName} wala order abhi ${latest.status.replace(/_/g, " ").toLowerCase()} hai.`), true);
          return;
        }

        const spokenCityHit = CITIES.find(([, rx]) => rx.test(low));
        const spokenCity = spokenCityHit ? spokenCityHit[0] : undefined;
        const patch: Record<string, unknown> = {};
        if (spokenCity && /\b(switch|change|move|city|badlo|kar do|to)\b|बदलो/.test(low) && !/\b(order|find|search|mangwa|dikhao)\b|ऑर्डर/.test(low)) patch.city = spokenCity;
        if (/\b(i am|main|mai|set diet|switch to)\s*(vegetarian|veg|shakahari)\b|शाकाहारी|वेज/.test(low)) patch.diet = "veg";
        else if (/\b(i am|main|mai|set diet|switch to)\s*jain\b|जैन/.test(low)) patch.diet = "jain";
        else if (/\b(i am|main|mai|set diet|switch to)\s*eggetarian\b/.test(low)) patch.diet = "eggetarian";
        else if (/\b(i am|main|mai|set diet|switch to)\s*non[- ]?veg\b|नॉनवेज/.test(low)) patch.diet = "nonveg";
        const foundAllergens = ALLERGEN_ALIASES.filter(([, rx]) => rx.test(low)).map(([c]) => c);
        if (foundAllergens.length && /\b(allergic|allergy|no|without|avoid|nahi|bina)\b|एलर्जी|बिना/.test(low) && !/\b(order|find|show|mangwa|chahiye)\b/.test(low)) {
          patch.allergens = Array.from(new Set([...(user?.allergens ?? []), ...foundAllergens]));
        }
        if (Object.keys(patch).length > 0 && !/\b(order|find|show|get|want|mangwa|chahiye|dikhao)\b/.test(low)) {
          await apiFetch("/api/profile", { method: "PATCH", body: patch });
          cacheRef.current.clear();
          await Promise.all([refreshProfile(), refreshCart()]);
          speak(say("Profile updated.", "Aapka safety profile update kar diya."), true);
          return;
        }

        if (/\b(total|bill|check cart|kitna hua|bill kitna|total batao)\b|बिल|टोटल/.test(low)) {
          const c = await apiFetch<CartView>("/api/cart");
          speak(c.items.length ? say(`Total is ${formatINR(c.pricing.finalPayable)}. Say checkout to confirm.`, `Final total ${formatINR(c.pricing.finalPayable)} hai. Order ke liye boliye 'Confirm karo'.`) : say("Cart is empty.", "Cart abhi khali hai."), true);
          return;
        }
        if (/\b(preview|checkout|place\s+(the\s+|my\s+)?order|confirm\s+order|order\s+kar\s*do|confirm\s+kar\s*do)\b|चेकआउट/.test(low)) {
          const prev = await apiFetch<OrderPreview>("/api/orders/preview", { method: "POST", body: {} });
          previewRef.current = prev;
          awaitingConfirmRef.current = true;
          awaitingHVRef.current = false;
          const hvText = prev.requiresHighValueConfirmation ? say(" Over ₹2,000 — extra confirmation needed.", " Yeh 2000 se upar hai, ek aur confirmation chahiye.") : "";
          speak(say(`${prev.restaurant?.name}, ${formatINR(prev.pricing.finalPayable)}, ${prev.eta?.totalEtaMinutes} mins.${hvText} Say confirm to place.`, `${prev.restaurant?.name} se total ${formatINR(prev.pricing.finalPayable)}, lagbhag ${prev.eta?.totalEtaMinutes} minute.${hvText} Place karne ke liye boliye 'Haan confirm'.`), true);
          return;
        }
        if (/\b(make it|double it|double kar do|ek aur daal do)\b|\b(do|teen|char|chaar|paanch|two|three|four|five|\d+)\s*(kar do|kardo|कर दो)\b|दो\s*कर/.test(low)) {
          const c = await apiFetch<CartView>("/api/cart");
          const target = c.items[c.items.length - 1];
          if (!target) { speak(say("Cart is empty.", "Cart abhi khali hai."), true); return; }
          const qty = /\b(double|ek aur)\b/.test(low) ? (/\bek aur\b/.test(low) ? target.quantity + 1 : 2) : parseQty(low);
          const updated = await apiFetch<CartView>(`/api/cart/items/${target.id}`, { method: "PATCH", body: { quantity: qty } });
          await refreshCart();
          awaitingConfirmRef.current = false;
          speak(say(`Set ${target.name} to ${qty}. Total ${formatINR(updated.pricing.finalPayable)}.`, `${target.name} ko ${qty} kar diya. Naya total ${formatINR(updated.pricing.finalPayable)} hai.`), true);
          return;
        }
        if (/\b(keep the previous|undo|pichla wala|wapas)\b|पिछला/.test(low) && backupDishRef.current) {
          const restored = await apiFetch<CartView>("/api/cart/items", {
            method: "POST",
            body: { dishId: backupDishRef.current.id, quantity: 1, replaceCart: true },
          });
          await refreshCart();
          speak(say(`Restored ${backupDishRef.current.name}. Total ${formatINR(restored.pricing.finalPayable)}.`, `${backupDishRef.current.name} wapas add kar diya. Total ${formatINR(restored.pricing.finalPayable)}.`), true);
          return;
        }
        if (/\b(less spicy|milder|swap|kam teekha|kam tikha|badal do|halka)\b|कम तीखा|बदल/.test(low) && lastAddedRef.current) {
          const res = await apiFetch<{ restaurants: RestaurantCardData[] }>(
            `/api/restaurants?city=${encodeURIComponent(user?.city || "Bengaluru")}&maxSpiceLevel=2&limit=5`,
          );
          const alt = res.restaurants.flatMap((r) => r.matchingDishes.map((d) => ({ ...d, restName: r.name })))[0];
          if (!alt) { speak(say("No milder safe option found.", "Abhi koi kam teekha safe option nahi mila."), true); return; }
          backupDishRef.current = lastAddedRef.current;
          const updated = await apiFetch<CartView>("/api/cart/items", {
            method: "POST",
            body: { dishId: alt.id, quantity: 1, replaceCart: true },
          });
          lastAddedRef.current = alt;
          await refreshCart();
          speak(say(`Swapped to ${alt.name}, ${formatINR(updated.pricing.finalPayable)}.`, `${alt.name} se badal diya, total ${formatINR(updated.pricing.finalPayable)}.`), true);
          return;
        }

        const idx =
          /\b(first|1st|option one|option 1|pehla|pehle)\b|पहला/.test(low) ? 0
          : /\b(second|2nd|option two|option 2|dusra|doosra)\b|दूसरा/.test(low) ? 1
          : /\b(third|3rd|option three|option 3|teesra|tisra)\b|तीसरा/.test(low) ? 2 : -1;
        if (idx >= 0 && lastDishesRef.current[idx]) {
          const pick = lastDishesRef.current[idx]!;
          backupDishRef.current = lastAddedRef.current;
          const updated = await apiFetch<CartView>("/api/cart/items", {
            method: "POST",
            body: { dishId: pick.id, quantity: parseQty(low), replaceCart: true },
          });
          lastAddedRef.current = pick;
          await refreshCart();
          speak(say(`Added ${pick.name}, ${formatINR(updated.pricing.finalPayable)}. Say checkout.`, `${pick.name} add kar diya, total ${formatINR(updated.pricing.finalPayable)}. Order ke liye boliye 'Checkout'.`), true);
          return;
        }

        const budget = parseBudget(low);
        const eta = parseEta(low);
        const mild = /\b(not\s+spicy|less\s+spicy|non[- ]?spicy|mild|milder|light|no\s+spice|low\s+spice|kam\s+teekha|kam\s+tikha|halka|fika)\b|हल्का|कम\s*तीखा/.test(low);
        const spicy = !mild && /\bspicy|hot|fiery|tikha|teekha|teekhi|chatpata|mirchi\b|तीखा|चटपटा/.test(low);
        const sweet = /\b(meetha|mitha|mittha|mithai|sweet|sweets|desserts?|kheer|halwa|gulab jamun|rasmalai|brownie|custard|kulfi|ice cream|cake)\b|मीठा|मिठाई/.test(low);
        const cuisine = CUISINE_ALIASES.find(([, rx]) => rx.test(low))?.[0] || (sweet ? "Desserts" : undefined);
        const hasFoodIntent = Boolean(
          cuisine || spicy || mild || sweet || budget || eta || spokenCity ||
          /\b(order|eat|craving|want|hungry|find|search|show|suggest|recommend|food|dish|meal|mangwa|khana|chahiye|dikhao|batao)\b|ऑर्डर|खाना|चाहिए/.test(low),
        );
        if (!hasFoodIntent) {
          speak(say("I want to make sure I get that right! Are you looking for something spicy, sweet (meetha), a specific dish, coupons, or help with your order?", "Main sahi samajhna chahti hoon! Kya aap kuch spicy, meetha, koi dish, ya coupons ke baare mein pooch rahe hain?"), true);
          return;
        }
        let qClean = low
          .replace(/\b(hey|hi|hello|namaste|genie|can|could|would|you|please|order|find|get|give|me|my|show|search|list|suggest|recommend|want|need|like|add|buy|bring|something|anything|good|best|top|rated|nice|tasty|spicy|mild|milder|light|less|more|very|not|no|dont|don't|without|with|avoid|exclude|free|friendly|allergic|allergy|allergens?|vegetarian|veg|eggetarian|jain|food|dish|dishes|meal|item|items|plate|plates|bowl|bowls|restaurant|restaurants|place|near|nearby|fast|quick|deliver|delivered|delivery|arrives?|arriving|open|now|today|within|under|below|above|over|than|max|budget|upto|up|rupees?|rs|inr|rupaye|rupe|minutes?|mins?|min|and|or|but|also|that|which|is|am|are|it|a|an|the|some|any|for|from|in|to|of|at|on|peanuts?|groundnuts?|moongphali|dairy|milk|gluten|wheat|maida|soy|soya|tofu|tree|nuts?|cashews?|almonds?|kaju|eggs?|anda|shellfish|prawns?|bengaluru|bangalore|mumbai|bombay|delhi|dilli|hyderabad|chennai|pune|one|two|three|four|five|karo|kardo|kar|do|ek|teen|char|chaar|paanch|mangwa|mangwao|chahiye|dikhao|batao|kuch|ke|se|ka|ki|ko|mein|me|andar|neeche|kam|tak|wala|wali|teekha|tikha|chatpata|halka|aur|ya|bina|nahi|nai|mat|mujhe|main|mai|hoon|hai|khana|bhojan|nashta|bhai|yaar)\b/gi, " ")
          .replace(/[\u0900-\u097F]+/g, " ")
          .replace(/[^a-z\s]/gi, " ")
          .replace(/\s+/g, " ")
          .trim();
        if (cuisine) qClean = qClean.replace(new RegExp(cuisine, "ig"), "").trim();

        const baseParams = new URLSearchParams({ city: spokenCity || user?.city || "Bengaluru", limit: "6" });
        if (cuisine) baseParams.set("cuisine", cuisine);
        if (budget) baseParams.set("maxBudget", String(budget));
        if (eta) baseParams.set("maxEtaMinutes", String(eta));
        if (spicy) baseParams.set("minSpiceLevel", "3");
        if (mild) baseParams.set("maxSpiceLevel", "2");
        if (foundAllergens.length) baseParams.set("allergens", foundAllergens.join(","));

        const runSearch = async (p: URLSearchParams) => {
          const cacheKey = `${user?.diet}|${(user?.allergens ?? []).join(",")}|${p.toString()}`;
          const hit = cacheRef.current.get(cacheKey);
          if (hit && Date.now() - hit.ts < 30000) return hit.data;
          const res = await apiFetch<{ restaurants: RestaurantCardData[] }>(`/api/restaurants?${p.toString()}`);
          cacheRef.current.set(cacheKey, { ts: Date.now(), data: res });
          return res;
        };

        const params = new URLSearchParams(baseParams);
        if (qClean.length >= 3) params.set("query", qClean);
        let data = await runSearch(params);
        if (!data.restaurants.length && qClean.length >= 3) {
          data = await runSearch(baseParams);
        }

        const SWEET_DISH_RE = /rasmalai|fruit\s*custard|peanut\s*chikki|gulab\s*jamun|chocolate\s*brownie|sweet|dessert|mithai|kheer|halwa|ladoo|laddu|jalebi|barfi|kulfi|cake|pastry/i;
        const flat = data.restaurants.flatMap((r) =>
          r.matchingDishes
            .filter((d) => !sweet || r.cuisine === "Desserts" || SWEET_DISH_RE.test(d.name))
            .filter((d) => !spicy || d.spiceLevel >= 3)
            .slice(0, 1)
            .map((d) => ({
              id: d.id, name: d.name, restName: r.name, restId: r.id, spiceLevel: d.spiceLevel,
              total: d.estimatedTotalIfOrderedAlone, eta: d.estimatedEtaMinutes,
            })),
        );
        lastDishesRef.current = flat.slice(0, 3);
        setOptionCards(flat.slice(0, 3));
        if (!flat.length) { speak(say("No safe dishes matched.", "Is filter mein koi safe dish nahi mili."), true); return; }

        const top = flat[0]!;
        const others = flat.slice(1, 3);
        const othersTxt = others.length ? say(` Other great options: ${others.map((d, i) => `${i + 2}: ${d.name} (${formatINR(d.total)})`).join(", ")}.`, ` Baaki options: ${others.map((d, i) => `${i + 2}: ${d.name} (${formatINR(d.total)})`).join(", ")}.`) : "";
        const pairing = spicy ? await findPairing(top.restId, spokenCity || user?.city || "Bengaluru", true) : null;
        if (pairing) { pendingPairingRef.current = pairing; setActivePairing(pairing); } else setActivePairing(null);

        const explicitFullOrder = /\b(order|get me|buy|mangwa|mangwao|de do)\b|ऑर्डर|मंगवा/.test(low) && Boolean(budget || eta);
        if (explicitFullOrder) {
          backupDishRef.current = lastAddedRef.current;
          await apiFetch("/api/cart/items", {
            method: "POST",
            body: { dishId: top.id, quantity: parseQty(low), replaceCart: true, ...(budget ? { budget } : {}) },
          });
          lastAddedRef.current = top;
          await refreshCart();
          if (pairing) {
            convStageRef.current = "offered_pairing";
            speak(say(`My best pick is ${top.name} from ${top.restName} (${formatINR(top.total)}), added to your cart.${othersTxt} A cool beverage pairs great with spicy food — we don't have standalone drinks yet, though ${pairing.name} from ${pairing.restName} is a lovely sweet follow-up. Want to continue to coupons and payment?`, `Top pick ${top.name} add kar diya.${othersTxt} Spicy ke saath thanda beverage mast lagta hai — abhi drinks nahi hain, par ${pairing.name} achha sweet combo hai. Coupons aur payment par chalein?`), true);
            return;
          }
          await proceedToCouponOrPayment(say(`My best pick is ${top.name} from ${top.restName} (${formatINR(top.total)}), added to your cart.${othersTxt} `, `Top pick ${top.name} add kar diya.${othersTxt} `));
          return;
        }

        convStageRef.current = "browsing";
        const pairHint = spicy ? say(" A cool beverage also pairs really well with spicy food!", " Spicy ke saath kuch thanda peena bhi mast lagta hai!") : "";
        speak(say(`My top pick is ${top.name} from ${top.restName} at ${formatINR(top.total)} (~${top.eta} mins).${othersTxt}${pairHint} Want to go with my top pick, or pick another option below?`, `Meri best pick hai ${top.name}, ${top.restName} se (${formatINR(top.total)}).${othersTxt}${pairHint} Top pick add karoon ya neeche se koi aur?`), true);
      } catch (err) {
        speak(err instanceof Error ? err.message : say("Voice command failed.", "Maaf kijiye, kuch dikkat aa gayi."), true);
      }
    },
    [appendLog, stopListening, speak, router, user, langMode, refreshProfile, refreshCart, isLikelyEcho],
  );

  const runCommandRef = useRef<((raw: string) => Promise<void>) | null>(null);
  useEffect(() => {
    runCommandRef.current = runCommand;
  }, [runCommand]);

  const handleOpen = () => {
    if (!open) {
      setOpen(true);
      if (logs.length === 0) {
        const greet =
          langMode === "hi-IN"
            ? "नमस्ते! मैं Genie हूँ, आपकी Twiggy फ़ूड असिस्टेंट। मैं डाइट और एलर्जी के अनुसार सुरक्षित डिश ढूँढ सकती हूँ, कॉम्बिनेशन और कूपन बता सकती हूँ, और कैश ऑन डिलीवरी या ऑनलाइन पेमेंट से ऑर्डर करवा सकती हूँ। आज क्या खाने का मन है?"
            : langMode === "en-IN"
              ? "Hey! I'm Genie, your Twiggy food assistant. I can find safe dishes matching your diet and allergies, suggest pairings, apply ongoing coupons, and check out with Cash on Delivery or online payment. What are you in the mood for today?"
              : "Namaste! Main Genie hoon, aapki Twiggy food assistant. Main safe dishes, pairings, ongoing coupons aur Cash on Delivery ya online payment handle kar sakti hoon. Aaj kya khane ka mann hai?";
        speak(greet, true);
      } else {
        startListening();
      }
    } else if (listening) {
      stopListening();
    } else {
      startListening();
    }
  };

  const orbMode: OrbMode = listening
    ? "listening"
    : status.toLowerCase().includes("speak")
      ? "speaking"
      : status.toLowerCase().includes("process")
        ? "thinking"
        : "idle";

  const lastUserMsg = [...logs].reverse().find((l) => l.role === "user")?.text;
  const lastBotMsg = [...logs].reverse().find((l) => l.role === "bot")?.text;

  return (
    <>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Genie AI Voice Assistant"
          className="fixed inset-0 z-50 flex flex-col items-center justify-between p-5 text-[#f5f3ff]"
          style={{
            background: "radial-gradient(circle at 50% 42%, #1d1238 0%, #0d081d 58%, #06030e 100%)",
          }}
        >
          {/* Top Bar */}
          <div className="flex w-full max-w-[960px] items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="text-xl font-black italic tracking-tight text-white">
                twiggy<span className="text-[#c4b5fd]">.</span> genie
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-[#d8b4fe]/30 bg-[#7c5ce6]/20 px-2.5 py-1 text-[11px] font-bold text-[#ede9fe]">
                <Zap className="h-3 w-3" />
                {latencyMs !== null ? `${latencyMs}ms` : "Ready"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const order: VoiceLangMode[] = ["hinglish", "hi-IN", "en-IN"];
                  const next = order[(order.indexOf(langMode) + 1) % order.length]!;
                  setLangMode(next);
                  localStorage.setItem("twiggy_voice_lang", next);
                  if (recRef.current) {
                    try { recRef.current.abort?.(); } catch {}
                    recRef.current = null;
                  }
                  speak(
                    next === "hi-IN"
                      ? "हिंदी मोड चालू हो गया। बताइए क्या ऑर्डर करें?"
                      : next === "en-IN"
                        ? "English mode is on."
                        : "Hinglish mode on hai! Boliye kya mangwana hai?",
                    false,
                  );
                }}
                className="rounded-full border border-[#d8b4fe]/30 bg-[#7c5ce6]/20 px-3 py-1.5 text-[11px] font-bold text-[#ede9fe] hover:bg-[#a78bfa]/30"
              >
                {langMode === "hi-IN" ? "🌐 हिंदी" : langMode === "en-IN" ? "🌐 English" : "🌐 Hinglish"}
              </button>
              <button
                type="button"
                onClick={() => setHandsFree((v) => !v)}
                className="rounded-full border border-[#d8b4fe]/30 bg-[#7c5ce6]/20 px-3 py-1.5 text-[11px] font-bold text-[#ede9fe] hover:bg-[#a78bfa]/30"
              >
                {handsFree ? "Hands-Free: ON" : "Hands-Free: OFF"}
              </button>
              <button
                type="button"
                onClick={() => setMuted((v) => !v)}
                className="rounded-full border border-[#d8b4fe]/30 bg-[#7c5ce6]/20 p-2 text-[#ede9fe] hover:bg-[#a78bfa]/30"
                aria-label="Toggle voice output"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  stopListening();
                  cancelSpeech();
                  setOpen(false);
                }}
                className="grid h-9 w-9 place-items-center rounded-full border border-white/25 bg-white/10 text-white hover:bg-white/20"
                aria-label="Close voice assistant"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Center 3D Lavender Holographic Orb */}
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <LavenderVoiceOrb
              mode={orbMode}
              active={open}
              onClick={() => {
                if (listening) {
                  const captured = `${recFinalRef.current} ${recInterimRef.current}`.trim();
                  if (captured.length >= 2) dispatchCaptured(captured);
                  else stopListening();
                } else {
                  recNoSpeechRef.current = 0;
                  startListening();
                }
              }}
            />
            <div className="mt-1 text-xs font-bold uppercase tracking-widest text-[#c4b5fd]">
              {status}
            </div>
            <div className="mt-2.5 min-h-[40px] max-w-xl text-lg font-medium text-[#f5f3ff] sm:text-xl">
              {interimText
                ? interimText
                : lastUserMsg
                  ? `“${lastUserMsg}”`
                  : "“Order something spicy under ₹300…”"}
            </div>
            {listening && interimText.trim().length >= 2 && (
              <button
                type="button"
                onClick={() => dispatchCaptured(interimText)}
                className="mt-2 rounded-full border border-[#c4b5fd]/60 bg-[#7c5ce6]/80 px-4 py-1.5 text-xs font-bold text-white shadow-[0_4px_18px_rgba(124,92,230,0.45)] transition hover:scale-105 hover:bg-[#7c5ce6]"
              >
                Send Now ✓
              </button>
            )}
            {lastBotMsg && (
              <div className="mt-2 max-w-lg text-sm leading-relaxed text-[#ede9fe]/85">
                {lastBotMsg}
              </div>
            )}
            {paymentMethod && (
              <div className="mt-2 inline-flex items-center rounded-full border border-[#c4b5fd]/30 bg-[#7c5ce6]/25 px-3 py-1 text-[11px] font-bold text-[#ede9fe]">
                {paymentMethod === "COD" ? "💵 Cash on Delivery" : "💳 Online Payment"}
              </div>
            )}
            {(optionCards.length > 0 || activePairing) && (
              <div className="mt-3 flex max-w-2xl flex-wrap justify-center gap-2">
                {optionCards.map((opt, i) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void runCommand(i === 0 ? "add the first one" : i === 1 ? "add the second one" : "add the third one")}
                    className={`max-w-[205px] rounded-xl border px-3 py-2 text-left backdrop-blur-md transition hover:-translate-y-0.5 hover:bg-[#7c5ce6]/40 ${
                      i === 0 ? "border-[#d8b4fe] bg-[#7c5ce6]/30" : "border-[#c4b5fd]/30 bg-white/5"
                    }`}
                  >
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#ddd6fe]">
                      {i === 0 ? "✦ Top Pick" : `Option ${i + 1}`}
                    </div>
                    <div className="text-xs font-bold text-white">{opt.name}</div>
                    <div className="text-[11px] text-[#ddd6fe]/80">
                      {opt.restName} · {formatINR(opt.total)} · ~{opt.eta}m
                    </div>
                  </button>
                ))}
                {activePairing && (
                  <button
                    type="button"
                    onClick={() => void runCommand("yes add the pairing")}
                    className="max-w-[205px] rounded-xl border border-[#c4b5fd]/30 bg-white/5 px-3 py-2 text-left backdrop-blur-md transition hover:-translate-y-0.5 hover:bg-[#7c5ce6]/40"
                  >
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#ddd6fe]">
                      {activePairing.isSameRestaurant ? "🥤 Suggested Side" : "🍨 Sweet Pairing"}
                    </div>
                    <div className="text-xs font-bold text-white">{activePairing.name}</div>
                    <div className="text-[11px] text-[#ddd6fe]/80">
                      {activePairing.restName} · {formatINR(activePairing.price)}
                    </div>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Bottom Glass Controls */}
          <div className="flex w-full max-w-[600px] flex-col items-center gap-3">
            <div className="flex flex-wrap justify-center gap-2">
              {["order something spicy under 300", "make it two", "preview order", "confirm order", "track my order"].map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={() => void runCommand(cmd)}
                  className="rounded-full border border-[#c4b5fd]/30 bg-white/5 px-3 py-1.5 text-xs text-[#ede9fe] backdrop-blur-md hover:bg-[#7c5ce6]/35"
                >
                  “{cmd}”
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!typed.trim()) return;
                const cmd = typed.trim();
                setTyped("");
                void runCommand(cmd);
              }}
              className="flex w-full items-center gap-2 rounded-2xl border border-[#c4b5fd]/25 bg-white/5 p-2 backdrop-blur-md"
            >
              <button
                type="button"
                onClick={() => {
                if (listening) {
                  const captured = `${recFinalRef.current} ${recInterimRef.current}`.trim();
                  if (captured.length >= 2) dispatchCaptured(captured);
                  else stopListening();
                } else {
                  recNoSpeechRef.current = 0;
                  startListening();
                }
              }}
                className={`grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#8b5cf6] to-[#c084fc] text-white shadow-[0_0_24px_rgba(139,92,246,0.65)] transition hover:scale-105 ${
                  listening ? "animate-pulse" : ""
                }`}
                aria-label="Toggle microphone"
              >
                {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="Speak or type your food command…"
                className="flex-1 bg-transparent px-2 text-sm text-white outline-none placeholder:text-[#ddd6fe]/50"
              />
              <button type="submit" className="rounded-xl bg-[#c4b5fd]/25 px-4 py-2.5 text-xs font-bold text-white hover:bg-[#7c5ce6]">
                Go
              </button>
            </form>

            <div className="flex items-center gap-2">
              <select
                value={voiceURI}
                onChange={(e) => {
                  setVoiceURI(e.target.value);
                  localStorage.setItem("twiggy_voice_uri", e.target.value);
                  speak("Voice updated!", false);
                }}
                className="rounded-lg border border-[#c4b5fd]/30 bg-[#120c22] px-2.5 py-1.5 text-[11px] text-[#ede9fe] outline-none"
                title="Choose voice"
              >
                <option value="">Best Natural Voice (Auto)</option>
                {voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
              <select
                value={String(speed)}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setSpeed(n);
                  localStorage.setItem("twiggy_voice_speed", String(n));
                }}
                className="rounded-lg border border-[#c4b5fd]/30 bg-[#120c22] px-2 py-1.5 text-[11px] text-[#ede9fe] outline-none"
                title="Speech speed"
              >
                <option value="0.9">0.9×</option>
                <option value="0.98">Natural</option>
                <option value="1.05">1.05×</option>
                <option value="1.15">1.15×</option>
              </select>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={handleOpen}
        aria-label="Open AI Voice Assistant"
        className={`fixed bottom-5 right-5 z-40 inline-flex h-14 items-center gap-2.5 rounded-full bg-saffron-500 pl-3.5 pr-5 text-sm font-bold text-white shadow-lift transition hover:bg-saffron-600 ${
          listening ? "animate-pulse" : ""
        }`}
      >
        <span className="grid h-8 w-8 place-items-center rounded-full bg-white/20">
          <Mic className="h-4 w-4" />
        </span>
        Voice Order
      </button>
    </>
  );
}
