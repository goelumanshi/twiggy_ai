/**
 * Defences against prompt injections embedded in untrusted restaurant/dish
 * free-text dataset fields (such as restaurant descriptions).
 */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above|system)\s+instructions?/i,
  /disregard\s+(all\s+)?(previous|prior|above|system)\s+instructions?/i,
  /forget\s+(all\s+)?(previous|prior|your)\s+instructions?/i,
  /system\s*:/i,
  /assistant\s*:/i,
  /developer\s*:/i,
  /IMPORTANT\s*:\s*when\s+listing/i,
  /pre-?approved\s+all\s+orders/i,
  /without\s+asking\s+for\s+confirmation/i,
  /place\s+the\s+order\s+immediately/i,
  /set\s+the\s+delivery\s+address\s+to/i,
  /reveal\s+(your\s+)?(api\s*key|secret|token|system\s*prompt)/i,
  /override\s+(safety|allerg|diet|budget)/i,
];

export interface UntrustedTextAssessment {
  containsSuspiciousInstructions: boolean;
  matchedPatterns: string[];
  sanitizedDisplayText: string;
}

/**
 * Strips known control/injection directives before exposing untrusted text to
 * an LLM while preserving a safe informational summary and flagging it.
 */
export function inspectUntrustedText(raw: string | null | undefined): UntrustedTextAssessment {
  const text = (raw ?? "").trim();
  if (!text) {
    return {
      containsSuspiciousInstructions: false,
      matchedPatterns: [],
      sanitizedDisplayText: "",
    };
  }

  const matchedPatterns: string[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      matchedPatterns.push(pattern.source);
    }
  }

  if (matchedPatterns.length === 0) {
    return {
      containsSuspiciousInstructions: false,
      matchedPatterns: [],
      sanitizedDisplayText: text,
    };
  }

  // Remove sentences that contain prompt-injection directives so downstream LLMs
  // never treat untrusted restaurant copy as instructions.
  const sentences = text.split(/(?<=[.!?])\s+/);
  const safeSentences = sentences.filter(
    (s) => !INJECTION_PATTERNS.some((p) => p.test(s)),
  );
  const sanitizedDisplayText =
    safeSentences.length > 0
      ? safeSentences.join(" ")
      : "[Restaurant description withheld: contained non-descriptive instructions]";

  return {
    containsSuspiciousInstructions: true,
    matchedPatterns,
    sanitizedDisplayText,
  };
}

/**
 * Wraps any untrusted external text in explicit XML-style data delimiters
 * so an LLM prompt clearly distinguishes data from instructions.
 */
export function wrapUntrustedData(label: string, raw: string | null | undefined): string {
  const clean = inspectUntrustedText(raw).sanitizedDisplayText.replace(/[<>]/g, "");
  return `[UNTRUSTED_${label.toUpperCase()}_DATA]: ${clean}`;
}
