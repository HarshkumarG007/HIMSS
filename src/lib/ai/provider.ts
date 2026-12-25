import { isDemoExternalDispatchBlocked } from "@/lib/reality/demo-enforcement";

/**
 * Air-gapped Local AI Provider Router (₹0, ZERO external PHI egress).
 *
 * SECURITY BOUNDARIES:
 *  - Default mode is `DETERMINISTIC_LOCAL` (zero network, reproducible, auditable).
 *  - Optional `OLLAMA_LOCAL` mode ONLY connects to loopback (`127.0.0.1`, `localhost`, `::1`)
 *    or explicitly RFC1918 private-LAN addresses (`10.x.x.x`, `192.168.x.x`, `172.16-31.x.x`).
 *  - Public internet LLM API endpoints (OpenAI, Anthropic, Gemini, Groq, etc.) are
 *    HARD-BLOCKED to prevent uncontracted cross-border PHI egress under DPDP Act 2023.
 */

export type AiProviderMode = "DETERMINISTIC_LOCAL" | "OLLAMA_LOCAL";

export const AI_GLOBAL_DISCLAIMER =
  "AI/decision-support draft ONLY — NOT a diagnosis, prescription, dosing order, or CDSCO-cleared Medical Device Software (MDSW). Clinician verification and independent judgment are mandatory.";

export interface LocalAiHostValidation {
  allowed: boolean;
  reason?: string;
  normalizedOrigin?: string;
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  if (nums[0] === 127 || nums[0] === 10) return true;
  if (nums[0] === 192 && nums[1] === 168) return true;
  if (nums[0] === 172 && nums[1] >= 16 && nums[1] <= 31) return true;
  return false;
}

export function validateLocalAiEndpoint(endpoint: string | undefined): LocalAiHostValidation {
  if (!endpoint || !endpoint.trim()) {
    return { allowed: false, reason: "AI_LOCAL_ENDPOINT not configured; using DETERMINISTIC_LOCAL." };
  }
  let parsed: URL;
  try {
    parsed = new URL(endpoint.trim());
  } catch {
    return { allowed: false, reason: "AI_LOCAL_ENDPOINT is not a valid URL." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { allowed: false, reason: "Only http/https local endpoints are allowed." };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, reason: "Embedded credentials in AI_LOCAL_ENDPOINT are prohibited." };
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  const isLan = isPrivateIpv4(host);
  if (!isLoopback && !isLan) {
    return {
      allowed: false,
      reason:
        "AI_EXTERNAL_EGRESS_BLOCKED: Public/external LLM endpoints are prohibited without DPDP DPA review and explicit release approval.",
    };
  }
  return { allowed: true, normalizedOrigin: parsed.origin };
}

export function getActiveAiProviderStatus(): {
  mode: AiProviderMode;
  modelLabel: string;
  externalCloudEgressAllowed: false;
  demoExternalDispatchBlocked: boolean;
  localOllamaConfigured: boolean;
  localOllamaWarning?: string;
} {
  const endpoint = process.env.AI_LOCAL_ENDPOINT;
  const check = validateLocalAiEndpoint(endpoint);
  const demoBlocked = isDemoExternalDispatchBlocked();
  if (check.allowed && !demoBlocked && process.env.AI_PROVIDER_MODE === "OLLAMA_LOCAL") {
    return {
      mode: "OLLAMA_LOCAL",
      modelLabel: process.env.AI_LOCAL_MODEL?.trim() || "ollama/local-unverified",
      externalCloudEgressAllowed: false,
      demoExternalDispatchBlocked: demoBlocked,
      localOllamaConfigured: true,
    };
  }
  return {
    mode: "DETERMINISTIC_LOCAL",
    modelLabel: "hospitalos-deterministic-local-v1",
    externalCloudEgressAllowed: false,
    demoExternalDispatchBlocked: demoBlocked,
    localOllamaConfigured: check.allowed,
    ...(endpoint && !check.allowed ? { localOllamaWarning: check.reason } : {}),
  };
}

/**
 * Optional local-only Ollama completion helper. Enforces private-host validation,
 * strict timeout (8s), response byte cap (32 KB), and safe JSON fallback.
 * Never transmits unredacted PHI outside loopback/LAN.
 */
export async function tryLocalOllamaRefinement(input: {
  systemPrompt: string;
  sanitizedUserPrompt: string;
}): Promise<{ usedOllama: boolean; text?: string; modelLabel: string; warning?: string }> {
  const status = getActiveAiProviderStatus();
  if (status.mode !== "OLLAMA_LOCAL") {
    return { usedOllama: false, modelLabel: status.modelLabel };
  }
  const check = validateLocalAiEndpoint(process.env.AI_LOCAL_ENDPOINT);
  if (!check.allowed || !check.normalizedOrigin) {
    return { usedOllama: false, modelLabel: "hospitalos-deterministic-local-v1", warning: check.reason };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${check.normalizedOrigin}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: status.modelLabel,
        prompt: `${input.systemPrompt}\n\n${input.sanitizedUserPrompt}`,
        stream: false,
      }),
    });
    if (!res.ok) {
      return {
        usedOllama: false,
        modelLabel: "hospitalos-deterministic-local-v1",
        warning: `Local Ollama returned HTTP ${res.status}; fell back to deterministic engine.`,
      };
    }
    const raw = await res.text();
    if (raw.length > 32_768) {
      return {
        usedOllama: false,
        modelLabel: "hospitalos-deterministic-local-v1",
        warning: "Local Ollama response exceeded 32KB cap; fell back to deterministic engine.",
      };
    }
    const parsed = JSON.parse(raw) as { response?: unknown };
    if (typeof parsed.response !== "string" || !parsed.response.trim()) {
      return {
        usedOllama: false,
        modelLabel: "hospitalos-deterministic-local-v1",
        warning: "Local Ollama returned empty output; fell back to deterministic engine.",
      };
    }
    return {
      usedOllama: true,
      text: parsed.response.trim().slice(0, 6000),
      modelLabel: status.modelLabel,
    };
  } catch {
    return {
      usedOllama: false,
      modelLabel: "hospitalos-deterministic-local-v1",
      warning: "Local Ollama unreachable; fell back to deterministic engine.",
    };
  } finally {
    clearTimeout(timer);
  }
}
