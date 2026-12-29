"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Inviter, Registerer, SessionState, UserAgent, type Session } from "sip.js";

type Lead = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  status: string;
  notes: string | null;
};

type SipAccount = { id: string; label: string; wssUri: string; sipUri: string; password: string; displayName: string };

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        ready: () => void;
        expand: () => void;
        initData: string;
        initDataUnsafe?: { user?: { id: number; first_name?: string; last_name?: string; username?: string } };
      };
    };
  }
}

const SIP_STORAGE_KEY = "equilance-dialer-sip-account"; // legacy single-account key, migrated on load
const SIP_ACCOUNTS_KEY = "equilance-dialer-sip-accounts";
const SIP_ACTIVE_KEY = "equilance-dialer-sip-active-id";
const ACCENT = "#8b5cf6"; // Equilance purple — matches equilance-softphone/web's theme
const CARD2 = "#241f2d";

// Asterisk is self-hosted behind a home router with no port forwarding, so
// its SDP only ever offers a private Docker-internal ICE candidate - the
// browser has no route to it without a relay. This TURN server (Metered.ca)
// gives both sides a public relay address ICE can actually connect through.
const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.relay.metered.ca:80" },
  { urls: "turn:global.relay.metered.ca:80", username: "1791a10e4292670bc4fb6138", credential: "PVaiWsexU7CWwBhx" },
  { urls: "turn:global.relay.metered.ca:80?transport=tcp", username: "1791a10e4292670bc4fb6138", credential: "PVaiWsexU7CWwBhx" },
  { urls: "turn:global.relay.metered.ca:443", username: "1791a10e4292670bc4fb6138", credential: "PVaiWsexU7CWwBhx" },
  { urls: "turns:global.relay.metered.ca:443?transport=tcp", username: "1791a10e4292670bc4fb6138", credential: "PVaiWsexU7CWwBhx" },
];

// The gradient-border "card" look from equilance-softphone/web/css/style.css —
// a plain border can't do a gradient, so it's painted as two background
// layers (solid fill in the padding-box, gradient in the border-box).
const CARD_STYLE: CSSProperties = {
  background:
    "linear-gradient(#18151f, #18151f) padding-box, linear-gradient(135deg, #8b5cf6 0%, rgba(255,255,255,0.06) 38%, rgba(236,72,153,0.6) 100%) border-box",
  border: "1px solid transparent",
  boxShadow:
    "inset 0 1px 0 rgba(255,255,255,0.06), 0 30px 70px -32px rgba(0,0,0,0.8), 0 0 46px -16px rgba(139,92,246,0.22)",
};
const CARD_CLASS = "rounded-[28px] box-border";

// Self-hosted Asterisk, one instance for everyone - the WSS endpoint and SIP
// domain never change between accounts, so there's no reason to make every
// agent look these up and type them in. sip.scamsclub.store is a named
// Cloudflare Tunnel (stable, unlike a quick-tunnel's hostname) pointed at
// Asterisk's WS port.
const SIP_WSS_URI = "wss://sip.scamsclub.store/ws";
const SIP_DOMAIN = "sip.scamsclub.store";

// Fetched from /api/telegram-dialer/trunks (equilance-asterisk/trunks.json)
// instead of hardcoded - adding a provider in "Manage providers" makes it
// show up here with no redeploy. Asterisk's [from-webrtc] dialplan reads
// the X-Equilance-Trunk header and falls back to its own default trunk if
// this is blank or unrecognized, so an empty id is always safe.
type TrunkInfo = { name: string; label?: string; default?: boolean; server: string };
const FALLBACK_TRUNKS = [{ id: "", label: "Default" }];

// Normalizes any typed/stored number to E.164 (digits only, "+" and country
// code required) before it's ever dialed - a bare 10-digit US number gets
// "+1" prepended, an 11-digit one starting with 1 gets "+" prepended, and
// anything else that already looks international is left as-is.
function toE164(input: string): string {
  const stripped = input.replace(/[^+\d]/g, "");
  if (stripped.startsWith("+")) return "+" + stripped.slice(1).replace(/\D/g, "");
  const digits = stripped.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return `+${digits}`;
}

const STATUS_OPTIONS = ["New", "Contacted", "Interested", "Callback", "No Answer", "Converted", "Dead"];

const CALL_SCRIPT = [
  { title: "Greeting", prompt: "Introduce yourself and Equilance. Confirm you're speaking with the right person." },
  { title: "Verify identity", prompt: "Confirm name and the best callback number before going further." },
  { title: "Present the offer", prompt: "Walk through what Equilance can do for their credit file." },
  { title: "Close / next step", prompt: "Confirm the next step — onboarding link, document upload, or a callback time." },
];

// Live transcript (Deepgram) + AI coach — ported from equilance-softphone/web/js/app.js.
const DEEPGRAM_URL =
  "wss://api.deepgram.com/v1/listen?encoding=linear16&sample_rate=16000&channels=1&punctuate=true&interim_results=true&endpointing=300";

type CoachStage = {
  stage: string;
  goal: string;
  keyPoints: string[];
  callContext?: { agentName?: string; company?: string; reasonForCall?: string };
};

// One row from local_api.py's list_campaigns() - a campaign plus its leads'
// counts by status (pending/calling/dialed/failed) and by outcome
// (connected/declined/no_answer/failed), enough to show progress without a
// second request.
type Campaign = {
  id: number;
  name: string;
  greeting_text: string;
  sound_file: string;
  created_at: string;
  status_counts: Record<string, number>;
  outcome_counts: Record<string, number>;
};

// Used until the ivr-agents Builder Agent has actually written real stage
// scripts (opener/pitch/objections/close) - see /api/telegram-dialer/stages,
// which proxies to equilance-asterisk/scripts/local_api.py's /stages.
const DEFAULT_STAGE: CoachStage = {
  stage: "general",
  goal: "Have a clear, helpful, professional phone call.",
  keyPoints: [
    "Listen for what the caller actually needs",
    "Be concise and specific, not vague",
    "Confirm next steps before ending the call",
  ],
};

function floatTo16BitPCM(float32: Float32Array): ArrayBuffer {
  const out = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out.buffer;
}

function attachPcmPump(ctx: AudioContext, stream: MediaStream, onChunk: (chunk: ArrayBuffer) => void) {
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const silence = ctx.createGain();
  silence.gain.value = 0;
  processor.onaudioprocess = (e) => {
    onChunk(floatTo16BitPCM(e.inputBuffer.getChannelData(0)));
  };
  source.connect(processor);
  processor.connect(silence);
  silence.connect(ctx.destination);
  return () => {
    try {
      processor.disconnect();
      source.disconnect();
      silence.disconnect();
    } catch {
      // already disconnected
    }
  };
}

function blankAccount(): SipAccount {
  return { id: crypto.randomUUID(), label: "", wssUri: SIP_WSS_URI, sipUri: "", password: "", displayName: "" };
}

// Loads all saved SIP accounts, migrating the old single-account key the
// first time this runs so nobody's existing login gets wiped.
function loadSipAccounts(): { accounts: SipAccount[]; activeId: string | null } {
  try {
    const raw = localStorage.getItem(SIP_ACCOUNTS_KEY);
    if (raw) {
      const accounts = JSON.parse(raw) as SipAccount[];
      const activeId = localStorage.getItem(SIP_ACTIVE_KEY) || accounts[0]?.id || null;
      return { accounts, activeId };
    }
    const legacy = localStorage.getItem(SIP_STORAGE_KEY);
    if (legacy) {
      const old = JSON.parse(legacy) as Omit<SipAccount, "id" | "label">;
      const migrated: SipAccount = { ...old, id: crypto.randomUUID(), label: "Main" };
      return { accounts: [migrated], activeId: migrated.id };
    }
  } catch {
    // fall through to empty
  }
  return { accounts: [], activeId: null };
}

// Narayana doesn't reliably send early media (sometimes a bare 180 Ringing
// with no SDP), so there's nothing to play back from the network - this
// generates the standard US ringback cadence locally (440Hz+480Hz, 2s on /
// 4s off) exactly like a real desk phone would, instead of relying on it.
function useRingback(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const ctx = new AudioContext();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(ctx.destination);
    const osc1 = ctx.createOscillator();
    osc1.frequency.value = 440;
    const osc2 = ctx.createOscillator();
    osc2.frequency.value = 480;
    osc1.connect(gain);
    osc2.connect(gain);
    osc1.start();
    osc2.start();
    let timer: ReturnType<typeof setTimeout>;
    const cycle = (on: boolean) => {
      // Browsers can auto-suspend an AudioContext that's been quiet (the 4s
      // gap between rings is enough to trigger it on some builds) - resuming
      // on every tick is what actually keeps the cadence restarting instead
      // of trailing off into silence after the first ring.
      void ctx.resume();
      gain.gain.setValueAtTime(on ? 0.08 : 0, ctx.currentTime);
      timer = setTimeout(() => cycle(!on), on ? 2000 : 4000);
    };
    cycle(true);
    return () => {
      clearTimeout(timer);
      osc1.stop();
      osc2.stop();
      void ctx.close();
    };
  }, [active]);
}

function saveSipAccounts(accounts: SipAccount[], activeId: string | null) {
  localStorage.setItem(SIP_ACCOUNTS_KEY, JSON.stringify(accounts));
  if (activeId) localStorage.setItem(SIP_ACTIVE_KEY, activeId);
}

function formatElapsed(sec: number): string {
  sec = Math.max(0, Math.round(sec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? "0" + s : s}`;
}

// Real mic/remote audio level, 0-255ish, for the VU-style bars — not simulated.
function useAudioLevel(stream: MediaStream | null): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!stream || stream.getAudioTracks().length === 0) {
      setLevel(0);
      return;
    }
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    let raf = 0;
    const tick = () => {
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      setLevel(sum / data.length);
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      source.disconnect();
      void ctx.close();
    };
  }, [stream]);
  return level;
}

function LevelBars({ level, label }: { level: number; label: string }) {
  const bars = Array.from({ length: 14 }, (_, i) => {
    const wobble = Math.sin(i * 0.9) * 4;
    const h = Math.max(4, Math.min(32, (level / 255) * 32 + wobble));
    return h;
  });
  return (
    <div className="mb-4">
      <div className="text-[11px] font-semibold text-muted tracking-wide mb-2 font-[family-name:var(--font-dm-mono)] uppercase">{label}</div>
      <div className="flex items-end gap-[3px] h-8">
        {bars.map((h, i) => (
          <span key={i} className="w-[6px] rounded-sm bg-white/25" style={{ height: `${h}px` }} />
        ))}
      </div>
    </div>
  );
}

export default function TelegramDialerPage() {
  const [initData, setInitData] = useState<string | null>(null);
  const [telegramUserId, setTelegramUserId] = useState<string | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [leadsError, setLeadsError] = useState<string | null>(null);

  const [accounts, setAccounts] = useState<SipAccount[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [account, setAccount] = useState<SipAccount>(blankAccount());
  const [showAccountForm, setShowAccountForm] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [sipError, setSipError] = useState<string | null>(null);
  const registererRef = useRef<Registerer | null>(null);

  const [view, setView] = useState<"queue" | "call">("queue");
  const [activeLead, setActiveLead] = useState<Lead | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [callState, setCallState] = useState<string>("idle");
  const [callStart, setCallStart] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());

  const [muted, setMuted] = useState(false);
  const [onHold, setOnHold] = useState(false);
  const [keypadOpen, setKeypadOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferNumber, setTransferNumber] = useState("");
  const [transferNotice, setTransferNotice] = useState("");

  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState("New");
  const [scriptStep, setScriptStep] = useState(0);
  const [manualNumber, setManualNumber] = useState("");
  const [outboundTrunk, setOutboundTrunk] = useState("");
  const [callerIdOverride, setCallerIdOverride] = useState("");
  const [trunks, setTrunks] = useState<TrunkInfo[]>([]);
  const [trunksError, setTrunksError] = useState<string | null>(null);
  const [stages, setStages] = useState<CoachStage[]>([]);
  const [activeStage, setActiveStage] = useState<CoachStage>(DEFAULT_STAGE);
  const [providerModalOpen, setProviderModalOpen] = useState(false);
  const [providerLabel, setProviderLabel] = useState("");
  const [providerServer, setProviderServer] = useState("");
  const [providerPort, setProviderPort] = useState("5060");
  const [providerTransport, setProviderTransport] = useState<"udp" | "tls">("udp");
  const [providerUsername, setProviderUsername] = useState("");
  const [providerPassword, setProviderPassword] = useState("");
  const [providerCallerId, setProviderCallerId] = useState("");
  const [providerDefault, setProviderDefault] = useState(false);
  const [providerSaving, setProviderSaving] = useState(false);
  const [providerError, setProviderError] = useState<string | null>(null);

  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [runningCampaignId, setRunningCampaignId] = useState<number | null>(null);
  const [campaignsError, setCampaignsError] = useState<string | null>(null);
  const [newCampaignStage, setNewCampaignStage] = useState("");
  const [newCampaignAgentName, setNewCampaignAgentName] = useState("");
  const [newCampaignCompany, setNewCampaignCompany] = useState("Equilance");
  const [newCampaignName, setNewCampaignName] = useState("");
  const [campaignCreating, setCampaignCreating] = useState(false);
  const [campaignCreateError, setCampaignCreateError] = useState<string | null>(null);
  const [leadsTargetCampaignId, setLeadsTargetCampaignId] = useState<number | null>(null);
  const [leadsPasteText, setLeadsPasteText] = useState("");
  const [leadsAdding, setLeadsAdding] = useState(false);
  const [leadsAddError, setLeadsAddError] = useState<string | null>(null);
  const [campaignActionId, setCampaignActionId] = useState<number | null>(null);
  const [campaignActionError, setCampaignActionError] = useState<string | null>(null);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const localLevel = useAudioLevel(localStream);
  const remoteLevel = useAudioLevel(remoteStream);
  useRingback(view === "call" && callState === "Establishing" && !remoteStream);

  const userAgentRef = useRef<UserAgent | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const holdAudioRef = useRef<HTMLAudioElement | null>(null);
  const holdAudioCtxRef = useRef<AudioContext | null>(null);
  const holdDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const micTrackRef = useRef<MediaStreamTrack | null>(null);

  // ─── Live transcript + AI coach state ──────────────────────────────────────
  const [transcriptDisplay, setTranscriptDisplay] = useState<{ who: "agent" | "customer"; text: string; final: boolean }[]>([]);
  const [transcriptLive, setTranscriptLive] = useState(false);
  const [coachFocus, setCoachFocus] = useState("Listening…");
  const [coachSay, setCoachSay] = useState("");
  const [coachSayVisible, setCoachSayVisible] = useState(false);
  const [coachLive, setCoachLive] = useState(false);
  const transcriptBodyRef = useRef<HTMLDivElement | null>(null);
  const transcriptLinesRef = useRef<{ who: "agent" | "customer"; text: string }[]>([]);
  const interimIndexRef = useRef<number | null>(null);
  const agentSocketRef = useRef<WebSocket | null>(null);
  const customerSocketRef = useRef<WebSocket | null>(null);
  const transcriptionAudioCtxRef = useRef<AudioContext | null>(null);
  const detachAgentPumpRef = useRef<(() => void) | null>(null);
  const detachCustomerPumpRef = useRef<(() => void) | null>(null);
  const coachTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const coachBusyRef = useRef(false);

  useEffect(() => {
    if (transcriptBodyRef.current) {
      transcriptBodyRef.current.scrollTop = transcriptBodyRef.current.scrollHeight;
    }
  }, [transcriptDisplay]);

  // ─── Telegram bootstrap ───────────────────────────────────────────────────
  useEffect(() => {
    const tg = window.Telegram?.WebApp;
    if (!tg) return;
    tg.ready();
    tg.expand();
    setInitData(tg.initData);
    const tgUser = tg.initDataUnsafe?.user;
    if (tgUser) setTelegramUserId(String(tgUser.id));
  }, []);

  // Pre-fills the dialer from the bot's "Open dialer to call" link
  // (?call=...), ported from equilance-softphone/web/js/app.js.
  useEffect(() => {
    const prefill = new URLSearchParams(window.location.search).get("call");
    if (prefill) setManualNumber(prefill.replace(/[^0-9*#+]/g, ""));
  }, []);

  useEffect(() => {
    const { accounts: saved, activeId } = loadSipAccounts();
    setAccounts(saved);
    if (activeId) {
      setActiveAccountId(activeId);
      const active = saved.find((a) => a.id === activeId);
      if (active) setAccount(active);
    } else if (saved.length === 0) {
      setShowAccountForm(true);
    }
  }, []);

  // Persists every keystroke while editing/adding an account, not just on a
  // successful register — so a failed attempt never wipes out what was typed.
  // Called from the form's onChange handlers, not an effect, since this is
  // reacting to a user action rather than synchronizing with an effect.
  const updateAccountField = useCallback((patch: Partial<SipAccount>) => {
    setAccount((a) => {
      const next = { ...a, ...patch };
      setAccounts((prev) => {
        const nextList = prev.some((p) => p.id === next.id)
          ? prev.map((p) => (p.id === next.id ? next : p))
          : [...prev, next];
        saveSipAccounts(nextList, activeAccountId);
        return nextList;
      });
      return next;
    });
  }, [activeAccountId]);

  // The username is the agent's own Telegram ID, not something typed in -
  // Asterisk has a real per-agent account for each approved Telegram user
  // (see equilance-asterisk/agents.json), named by that ID. Only fills in a
  // brand-new/blank account - never overwrites a saved one.
  useEffect(() => {
    if (!telegramUserId) return;
    const currentUsername = account.sipUri.replace(/^sip:/, "").split("@")[0];
    if (currentUsername) return;
    updateAccountField({ sipUri: `sip:${telegramUserId}@${SIP_DOMAIN}`, wssUri: SIP_WSS_URI, label: "My login" });
  }, [telegramUserId, account.sipUri, updateAccountField]);

  const deleteAccount = useCallback((id: string) => {
    setAccounts((prev) => {
      const nextList = prev.filter((p) => p.id !== id);
      const nextActiveId = activeAccountId === id ? null : activeAccountId;
      saveSipAccounts(nextList, nextActiveId);
      return nextList;
    });
    if (activeAccountId === id) setActiveAccountId(null);
  }, [activeAccountId]);

  const refreshLeads = useCallback(() => {
    if (!initData) return;
    fetch("/api/telegram-dialer/leads", { headers: { "x-telegram-init-data": initData } })
      .then((res) => {
        if (!res.ok) throw new Error(`${res.status}`);
        return res.json();
      })
      .then((data: Lead[]) => setLeads(data))
      .catch(() => setLeadsError("Couldn't load leads — open this from the Telegram bot, not a regular browser tab."));
  }, [initData]);

  const refreshTrunks = useCallback(() => {
    if (!initData) return;
    fetch("/api/telegram-dialer/trunks", { headers: { "x-telegram-init-data": initData } })
      .then((res) => {
        if (!res.ok) throw new Error(`${res.status}`);
        return res.json();
      })
      .then((data: { trunks: TrunkInfo[] }) => { setTrunks(data.trunks || []); setTrunksError(null); })
      .catch(() => setTrunksError("Couldn't load providers."));
  }, [initData]);

  useEffect(() => { refreshTrunks(); }, [refreshTrunks]);

  const refreshStages = useCallback(() => {
    if (!initData) return;
    fetch("/api/telegram-dialer/stages", { headers: { "x-telegram-init-data": initData } })
      .then((res) => {
        if (!res.ok) throw new Error(`${res.status}`);
        return res.json();
      })
      .then((data: { stages: CoachStage[] }) => {
        const loaded = data.stages || [];
        setStages(loaded);
        if (loaded.length > 0) setActiveStage(loaded[0]);
      })
      .catch(() => {
        // No stages built yet, or the bridge isn't reachable - just keep
        // coaching against DEFAULT_STAGE, same as before this existed.
      });
  }, [initData]);

  useEffect(() => { refreshStages(); }, [refreshStages]);

  const refreshCampaigns = useCallback(() => {
    if (!initData) return;
    fetch("/api/telegram-dialer/campaigns", { headers: { "x-telegram-init-data": initData } })
      .then((res) => res.json().then((data) => { if (!res.ok) throw new Error(data.error || `${res.status}`); return data; }))
      .then((data: { campaigns: Campaign[]; running_campaign_id: number | null }) => {
        setCampaigns(data.campaigns || []);
        setRunningCampaignId(data.running_campaign_id ?? null);
        setCampaignsError(null);
      })
      .catch((err) => setCampaignsError(err instanceof Error ? err.message : "Couldn't load campaigns."));
  }, [initData]);

  useEffect(() => { if (campaignModalOpen) refreshCampaigns(); }, [campaignModalOpen, refreshCampaigns]);

  // Prefills agent name / company from the selected stage's own callContext
  // (see ivr-agents/scripts/*.json) - still editable, just not blank by default.
  const selectStageForNewCampaign = useCallback((stageName: string) => {
    setNewCampaignStage(stageName);
    const picked = stages.find((s) => s.stage === stageName);
    setNewCampaignAgentName(picked?.callContext?.agentName || "");
    setNewCampaignCompany(picked?.callContext?.company || "Equilance");
    setNewCampaignName(stageName ? `${stageName}-campaign` : "");
  }, [stages]);

  const createCampaignFromStage = useCallback(() => {
    if (!initData || !newCampaignStage) return;
    setCampaignCreating(true);
    setCampaignCreateError(null);
    fetch("/api/telegram-dialer/campaigns", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-telegram-init-data": initData },
      body: JSON.stringify({
        stage: newCampaignStage,
        agent_name: newCampaignAgentName.trim() || undefined,
        company: newCampaignCompany.trim() || undefined,
        campaign_name: newCampaignName.trim() || undefined,
      }),
    })
      .then((res) => res.json().then((data) => { if (!res.ok) throw new Error(data.error || `${res.status}`); return data; }))
      .then(() => {
        setNewCampaignStage(""); setNewCampaignAgentName(""); setNewCampaignCompany("Equilance"); setNewCampaignName("");
        refreshCampaigns();
      })
      .catch((err) => setCampaignCreateError(err instanceof Error ? err.message : "Couldn't create the campaign."))
      .finally(() => setCampaignCreating(false));
  }, [initData, newCampaignStage, newCampaignAgentName, newCampaignCompany, newCampaignName, refreshCampaigns]);

  // Parses pasted lines like "+13135551234, Jane Brooks" (name optional)
  // into the leads[] array /campaigns/leads expects.
  const addCampaignLeads = useCallback(() => {
    if (!initData || !leadsTargetCampaignId || !leadsPasteText.trim()) return;
    const leads = leadsPasteText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [phone, ...rest] = line.split(",");
        return { phone: toE164(phone.trim()), name: rest.join(",").trim() };
      })
      .filter((l) => l.phone);
    if (leads.length === 0) return;
    setLeadsAdding(true);
    setLeadsAddError(null);
    fetch("/api/telegram-dialer/campaigns/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-telegram-init-data": initData },
      body: JSON.stringify({ campaign_id: leadsTargetCampaignId, leads }),
    })
      .then((res) => res.json().then((data) => { if (!res.ok) throw new Error(data.error || `${res.status}`); return data; }))
      .then(() => { setLeadsPasteText(""); refreshCampaigns(); })
      .catch((err) => setLeadsAddError(err instanceof Error ? err.message : "Couldn't add those leads."))
      .finally(() => setLeadsAdding(false));
  }, [initData, leadsTargetCampaignId, leadsPasteText, refreshCampaigns]);

  const startCampaign = useCallback((id: number) => {
    if (!initData) return;
    setCampaignActionId(id);
    setCampaignActionError(null);
    fetch("/api/telegram-dialer/campaign/start", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-telegram-init-data": initData },
      body: JSON.stringify({ campaign_id: id }),
    })
      .then((res) => res.json().then((data) => { if (!res.ok) throw new Error(data.error || `${res.status}`); return data; }))
      .then(() => refreshCampaigns())
      .catch((err) => setCampaignActionError(err instanceof Error ? err.message : "Couldn't start the campaign."))
      .finally(() => setCampaignActionId(null));
  }, [initData, refreshCampaigns]);

  const stopCampaign = useCallback(() => {
    if (!initData) return;
    setCampaignActionError(null);
    fetch("/api/telegram-dialer/campaign/stop", {
      method: "POST",
      headers: { "x-telegram-init-data": initData },
    })
      .then((res) => res.json().then((data) => { if (!res.ok) throw new Error(data.error || `${res.status}`); return data; }))
      .then(() => refreshCampaigns())
      .catch((err) => setCampaignActionError(err instanceof Error ? err.message : "Couldn't stop the campaign."));
  }, [initData, refreshCampaigns]);

  const saveProvider = useCallback(() => {
    if (!initData || !providerLabel.trim() || !providerServer.trim()) return;
    setProviderSaving(true);
    setProviderError(null);
    fetch("/api/telegram-dialer/trunks", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-telegram-init-data": initData },
      body: JSON.stringify({
        label: providerLabel.trim(),
        server: providerServer.trim(),
        port: Number(providerPort) || 5060,
        transport: providerTransport,
        username: providerUsername.trim(),
        password: providerPassword,
        caller_id: providerCallerId.replace(/[^0-9+]/g, ""),
        default: providerDefault,
      }),
    })
      .then((res) => res.json().then((data) => { if (!res.ok) throw new Error(data.error || `${res.status}`); }))
      .then(() => {
        setProviderLabel(""); setProviderServer(""); setProviderPort("5060"); setProviderTransport("udp");
        setProviderUsername(""); setProviderPassword(""); setProviderCallerId(""); setProviderDefault(false);
        setProviderModalOpen(false);
        refreshTrunks();
      })
      .catch((err) => setProviderError(err instanceof Error ? err.message : "Couldn't save the provider."))
      .finally(() => setProviderSaving(false));
  }, [initData, providerLabel, providerServer, providerPort, providerTransport, providerUsername, providerPassword, providerCallerId, providerDefault, refreshTrunks]);

  const [newLeadFirst, setNewLeadFirst] = useState("");
  const [newLeadMiddle, setNewLeadMiddle] = useState("");
  const [newLeadLast, setNewLeadLast] = useState("");
  const [newLeadEmail, setNewLeadEmail] = useState("");
  const [newLeadAddress, setNewLeadAddress] = useState("");
  const [newLeadPhone, setNewLeadPhone] = useState("");
  const [addLeadOpen, setAddLeadOpen] = useState(false);
  const [addLeadError, setAddLeadError] = useState<string | null>(null);

  const addLead = useCallback(() => {
    const name = [newLeadFirst, newLeadMiddle, newLeadLast].map((s) => s.trim()).filter(Boolean).join(" ");
    if (!initData || !name || !newLeadPhone.trim()) return;
    setAddLeadError(null);
    fetch("/api/telegram-dialer/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-telegram-init-data": initData },
      body: JSON.stringify({
        name,
        phone: toE164(newLeadPhone),
        email: newLeadEmail.trim() || undefined,
        address: newLeadAddress.trim() || undefined,
      }),
    })
      .then((res) => { if (!res.ok) throw new Error(`${res.status}`); })
      .then(() => {
        setNewLeadFirst("");
        setNewLeadMiddle("");
        setNewLeadLast("");
        setNewLeadEmail("");
        setNewLeadAddress("");
        setNewLeadPhone("");
        setAddLeadOpen(false);
        refreshLeads();
      })
      .catch(() => setAddLeadError("Couldn't add the lead — try again."));
  }, [initData, newLeadFirst, newLeadMiddle, newLeadLast, newLeadEmail, newLeadAddress, newLeadPhone, refreshLeads]);

  useEffect(() => { refreshLeads(); }, [refreshLeads]);

  // 1s ticker while a call is up, for the elapsed-time readout.
  useEffect(() => {
    if (view !== "call") return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [view]);

  // ─── SIP registration ─────────────────────────────────────────────────────
  const register = useCallback(async (target?: SipAccount) => {
    const acc = target ?? account;
    setSipError(null);
    setRegistering(true);
    try {
      const ua = new UserAgent({
        uri: UserAgent.makeURI(acc.sipUri),
        transportOptions: { server: acc.wssUri },
        authorizationPassword: acc.password,
        displayName: acc.displayName || undefined,
        sessionDescriptionHandlerFactoryOptions: {
          peerConnectionConfiguration: { iceServers: ICE_SERVERS, iceTransportPolicy: "all" },
        },
      });
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Timed out reaching the SIP server after 10s — check the WSS address.")), 10000)
      );
      await Promise.race([ua.start(), timeout]);
      const registerer = new Registerer(ua);
      await Promise.race([registerer.register(), timeout]);
      userAgentRef.current = ua;
      registererRef.current = registerer;
      setAccount(acc);
      setActiveAccountId(acc.id);
      saveSipAccounts(accounts.some((a) => a.id === acc.id) ? accounts : [...accounts, acc], acc.id);
      setRegistered(true);
      setShowAccountForm(false);
    } catch (err) {
      setSipError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setRegistering(false);
    }
  }, [account, accounts]);

  // ─── Lead patch (notes/status) ────────────────────────────────────────────
  const patchLead = useCallback((id: string, patch: { status?: string; notes?: string }) => {
    if (!initData) return;
    fetch(`/api/telegram-dialer/leads/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-telegram-init-data": initData },
      body: JSON.stringify(patch),
    }).catch(() => {});
  }, [initData]);

  // ─── Live transcript (Deepgram) ────────────────────────────────────────────
  const renderTranscriptLine = useCallback((who: "agent" | "customer", text: string, isFinal: boolean) => {
    setTranscriptDisplay((prev) => {
      if (!isFinal && interimIndexRef.current !== null) {
        const next = [...prev];
        next[interimIndexRef.current] = { who, text, final: false };
        return next;
      }
      const next = [...prev, { who, text, final: isFinal }];
      if (!isFinal) {
        interimIndexRef.current = next.length - 1;
      } else {
        interimIndexRef.current = null;
        transcriptLinesRef.current.push({ who, text });
      }
      return next;
    });
  }, []);

  const openDeepgramSocket = useCallback(async (who: "agent" | "customer"): Promise<WebSocket | null> => {
    let token: string;
    try {
      const resp = await fetch("/api/telegram-dialer/deepgram-token", {
        headers: { "x-telegram-init-data": initData ?? "" },
      });
      const data = await resp.json();
      if (!data.token) throw new Error(data.error || "no token");
      token = data.token;
    } catch {
      return null;
    }

    const ws = new WebSocket(DEEPGRAM_URL, ["token", token]);
    ws.binaryType = "arraybuffer";
    ws.onmessage = (ev) => {
      let msg: { type?: string; is_final?: boolean; channel?: { alternatives?: { transcript?: string }[] } };
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type !== "Results") return;
      const text = msg.channel?.alternatives?.[0]?.transcript;
      if (!text || !text.trim()) return;
      renderTranscriptLine(who, text, !!msg.is_final);
    };
    return ws;
  }, [initData, renderTranscriptLine]);

  const startTranscription = useCallback(async (local: MediaStream, remote: MediaStream) => {
    transcriptLinesRef.current = [];
    interimIndexRef.current = null;
    setTranscriptDisplay([]);

    const [agentSocket, customerSocket] = await Promise.all([
      openDeepgramSocket("agent"),
      openDeepgramSocket("customer"),
    ]);
    agentSocketRef.current = agentSocket;
    customerSocketRef.current = customerSocket;
    if (!agentSocket && !customerSocket) return;

    setTranscriptLive(true);
    const ctx = new AudioContext({ sampleRate: 16000 });
    transcriptionAudioCtxRef.current = ctx;

    if (agentSocket) {
      detachAgentPumpRef.current = attachPcmPump(ctx, local, (chunk) => {
        if (agentSocket.readyState === WebSocket.OPEN) agentSocket.send(chunk);
      });
    }
    if (customerSocket) {
      detachCustomerPumpRef.current = attachPcmPump(ctx, remote, (chunk) => {
        if (customerSocket.readyState === WebSocket.OPEN) customerSocket.send(chunk);
      });
    }
  }, [openDeepgramSocket]);

  const stopTranscription = useCallback(() => {
    setTranscriptLive(false);
    detachAgentPumpRef.current?.();
    detachAgentPumpRef.current = null;
    detachCustomerPumpRef.current?.();
    detachCustomerPumpRef.current = null;
    agentSocketRef.current?.close();
    agentSocketRef.current = null;
    customerSocketRef.current?.close();
    customerSocketRef.current = null;
    if (transcriptionAudioCtxRef.current) {
      void transcriptionAudioCtxRef.current.close();
      transcriptionAudioCtxRef.current = null;
    }
    interimIndexRef.current = null;
  }, []);

  // ─── AI coach ───────────────────────────────────────────────────────────
  const requestCoachSuggestion = useCallback(async () => {
    if (coachBusyRef.current) return;
    coachBusyRef.current = true;
    try {
      const resp = await fetch("/api/telegram-dialer/coach-suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-telegram-init-data": initData ?? "" },
        body: JSON.stringify(
          stages.length > 0
            ? { stages, transcript: transcriptLinesRef.current }
            : { stage: activeStage, transcript: transcriptLinesRef.current }
        ),
      });
      const data = await resp.json();
      if (data.stage) {
        const matched = stages.find((s) => s.stage === data.stage);
        if (matched) setActiveStage(matched);
      }
      if (data.focus) setCoachFocus(data.focus);
      if (data.sayThis) {
        setCoachSay(data.sayThis);
        setCoachSayVisible(true);
      } else {
        setCoachSayVisible(false);
      }
    } catch {
      // Coach suggestions are a nice-to-have; a failure here shouldn't disturb the call.
    } finally {
      coachBusyRef.current = false;
    }
  }, [initData, activeStage, stages]);

  const startCoach = useCallback(() => {
    setCoachFocus("Listening…");
    setCoachSayVisible(false);
    setCoachLive(true);
    void requestCoachSuggestion();
    coachTimerRef.current = setInterval(requestCoachSuggestion, 4000);
  }, [requestCoachSuggestion]);

  const stopCoach = useCallback(() => {
    setCoachLive(false);
    if (coachTimerRef.current) {
      clearInterval(coachTimerRef.current);
      coachTimerRef.current = null;
    }
  }, []);

  // ─── Calling ──────────────────────────────────────────────────────────────
  const call = useCallback((lead: Lead) => {
    const ua = userAgentRef.current;
    if (!ua || !lead.phone) { setSipError("Register first."); return; }
    const domain = account.sipUri.split("@")[1] ?? "";
    const target = UserAgent.makeURI(`sip:${toE164(lead.phone)}@${domain}`);
    if (!target) { setSipError("Bad number/domain."); return; }

    // Asterisk's [from-webrtc] context reads these two headers to pick a
    // trunk and/or caller ID for this one call only - every call still goes
    // out through the same self-hosted Asterisk, so hold music, mute, live
    // transcript and the AI coach keep working no matter which trunk it
    // picks. Blank values here mean "use Asterisk's own defaults."
    const extraHeaders: string[] = [];
    if (outboundTrunk) extraHeaders.push(`X-Equilance-Trunk: ${outboundTrunk}`);
    const callerIdDigits = callerIdOverride.replace(/[^0-9+]/g, "");
    if (callerIdDigits) extraHeaders.push(`X-Equilance-CallerID: ${callerIdDigits}`);

    const inviter = new Inviter(ua, target, {
      sessionDescriptionHandlerOptions: { constraints: { audio: true, video: false } },
      extraHeaders,
    });

    inviter.stateChange.addListener((s) => {
      setCallState(SessionState[s]);
      if (s === SessionState.Established) {
        const sdh = inviter.sessionDescriptionHandler as unknown as { peerConnection: RTCPeerConnection };
        peerConnectionRef.current = sdh.peerConnection;
        const remote = new MediaStream();
        sdh.peerConnection.getReceivers().forEach((r) => r.track && remote.addTrack(r.track));
        const local = new MediaStream();
        sdh.peerConnection.getSenders().forEach((s2) => s2.track && local.addTrack(s2.track));
        micTrackRef.current = local.getAudioTracks()[0] ?? null;
        setRemoteStream(remote);
        setLocalStream(local);
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = remote;
          void remoteAudioRef.current.play();
        }
        void startTranscription(local, remote);
        startCoach();
      }
      if (s === SessionState.Terminated) {
        setView("queue");
        setSession(null);
        setActiveLead(null);
        setCallState("idle");
        setLocalStream(null);
        setRemoteStream(null);
        stopTranscription();
        stopCoach();
        refreshLeads();
      }
    });

    inviter.invite().catch((err) => setSipError(err instanceof Error ? err.message : "Call failed"));
    setSession(inviter);
    setActiveLead(lead);
    setView("call");
    setCallStart(Date.now());
    setMuted(false);
    setOnHold(false);
    setKeypadOpen(false);
    setTransferOpen(false);
    setTransferNotice("");
    setNotes(lead.notes ?? "");
    setStatus(lead.status);
    setScriptStep(0);
    setTranscriptDisplay([]);
    setCoachFocus("Listening…");
    setCoachSayVisible(false);
  }, [account.sipUri, outboundTrunk, callerIdOverride, refreshLeads, startTranscription, stopTranscription, startCoach, stopCoach]);

  const hangUp = useCallback(() => {
    if (!session) return;
    if (session.state === SessionState.Established) void session.bye();
    else if (session instanceof Inviter) void session.cancel();
  }, [session]);

  const sendDtmf = useCallback((tone: string) => {
    if (!session || session.state !== SessionState.Established) return;
    const sdh = session.sessionDescriptionHandler as unknown as { sendDtmf: (t: string) => boolean } | undefined;
    sdh?.sendDtmf(tone);
  }, [session]);

  // Mute just gates the mic track locally. Hold goes further: it swaps the
  // outgoing RTCRtpSender's track for the hold-music file's own captured
  // track (no re-INVITE needed - this is a live track replace on the same
  // m-line), so the caller actually hears music instead of silence, and the
  // agent's own earpiece is muted so they don't hear the caller while away.
  const toggleMute = useCallback(() => {
    if (!localStream) return;
    const next = !muted;
    localStream.getAudioTracks().forEach((t) => (t.enabled = !next));
    setMuted(next);
  }, [localStream, muted]);

  const toggleHold = useCallback(() => {
    const pc = peerConnectionRef.current;
    if (!pc) return;
    const next = !onHold;
    // Only one audio m-line in this app, so its sender's track is always
    // either the mic (off hold) or the hold-music track (on hold) - finding
    // by kind works in both directions.
    const sender = pc.getSenders().find((s) => s.track?.kind === "audio");
    if (next) {
      const holdAudio = holdAudioRef.current;
      if (holdAudio) {
        if (!holdAudioCtxRef.current) {
          // createMediaElementSource() takes over the element's output
          // routing - once connected only to a MediaStreamDestination (never
          // to ctx.destination), the browser has no path left to play this
          // element out the agent's own speakers, regardless of .muted.
          const ctx = new AudioContext();
          const source = ctx.createMediaElementSource(holdAudio);
          const dest = ctx.createMediaStreamDestination();
          source.connect(dest);
          holdAudioCtxRef.current = ctx;
          holdDestRef.current = dest;
          // First time only: start partway in rather than at the top of the
          // track. After that, loop + a plain resume (no currentTime reset)
          // keeps it playing from wherever it left off.
          if (holdAudio.currentTime === 0 && holdAudio.duration) {
            holdAudio.currentTime = holdAudio.duration / 2;
          }
        }
        void holdAudioCtxRef.current.resume();
        void holdAudio.play();
        const holdTrack = holdDestRef.current?.stream.getAudioTracks()[0];
        if (sender && holdTrack) void sender.replaceTrack(holdTrack);
      }
    } else {
      if (holdAudioRef.current) holdAudioRef.current.pause();
      if (sender && micTrackRef.current) void sender.replaceTrack(micTrackRef.current);
    }
    // The agent keeps hearing the caller on hold - only the outgoing (mic)
    // leg is swapped to music, so the caller never hears the agent back.
    setOnHold(next);
  }, [onHold]);

  const doTransfer = useCallback(async () => {
    if (!session || session.state !== SessionState.Established || !transferNumber.trim()) return;
    const domain = account.sipUri.split("@")[1] ?? "";
    const target = UserAgent.makeURI(`sip:${toE164(transferNumber)}@${domain}`);
    if (!target) return;
    try {
      await session.refer(target);
      setTransferOpen(false);
      setTransferNotice(`Transferring to ${transferNumber}…`);
      setTimeout(() => setTransferNotice(""), 2500);
    } catch (err) {
      setSipError(err instanceof Error ? err.message : "Transfer failed");
    }
  }, [session, transferNumber, account.sipUri]);

  const saveNotes = useCallback(() => {
    if (!activeLead) return;
    patchLead(activeLead.id, { notes });
  }, [activeLead, notes, patchLead]);

  const changeStatus = useCallback((next: string) => {
    setStatus(next);
    if (activeLead) patchLead(activeLead.id, { status: next });
  }, [activeLead, patchLead]);

  const callManualNumber = useCallback(() => {
    if (!manualNumber.replace(/[^+\d]/g, "")) return;
    call({ id: "manual", name: "Manual Dial", email: null, phone: toE164(manualNumber), address: null, city: null, state: null, status: "New", notes: null });
  }, [manualNumber, call]);

  const elapsed = callStart ? (now - callStart) / 1000 : 0;
  const scriptCovered = CALL_SCRIPT.slice(0, scriptStep).map((s) => s.title);

  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
      <audio ref={remoteAudioRef} autoPlay />
      {/* Routed through a Web Audio graph straight to a MediaStreamDestination
          in toggleHold (never to speakers) - see the comment there. */}
      <audio ref={holdAudioRef} src="/hold-music.wav" loop preload="auto" />
      <div className="min-h-screen text-fg">
        <div className="sticky top-0 z-10 backdrop-blur-xl bg-black/40 border-b border-white/10 px-4 py-3 flex items-center gap-3">
          <span className="font-[family-name:var(--font-bebas)] text-xl tracking-wide text-accent">DIALER</span>
          <span className="text-muted text-[10px] font-[family-name:var(--font-dm-mono)] uppercase tracking-wider">Equilance Agent Console</span>
          <span
            className="text-[11px] font-semibold px-2.5 py-1 rounded-full flex items-center gap-1.5"
            style={{
              color: registered ? "#32d74b" : registering ? "#ffd60a" : "#8b82a3",
              background: registered ? "rgba(50,215,75,0.12)" : registering ? "rgba(255,214,10,0.12)" : "#241f2d",
            }}
          >
            <span className="w-[6px] h-[6px] rounded-full inline-block" style={{ background: "currentColor" }} />
            {registered ? "Registered" : registering ? "Registering…" : "Not registered"}
          </span>
          {registered && view === "queue" && (
            <button
              onClick={() => {
                if (registererRef.current) void registererRef.current.unregister().catch(() => {});
                registererRef.current = null;
                userAgentRef.current = null;
                setRegistered(false);
                setSipError(null);
              }}
              className="ml-auto text-muted text-[11px] font-[family-name:var(--font-dm-mono)] uppercase tracking-wide hover:text-fg border border-white/10 rounded-full px-3 py-1"
            >
              {account.label || "Account"} · Switch
            </button>
          )}
        </div>

        <div className="px-4 py-5 max-w-5xl mx-auto">
          {!registered && !showAccountForm && accounts.length > 0 ? (
            <div className={`${CARD_CLASS} p-6 space-y-2.5 max-w-md`} style={CARD_STYLE}>
              <p className="text-sm text-muted mb-1">Choose a login</p>
              {accounts.map((a) => (
                <div key={a.id} className="w-full flex items-center gap-2">
                  <button
                    onClick={() => void register(a)}
                    disabled={registering}
                    className="flex-1 min-w-0 flex items-center justify-between rounded-2xl px-3.5 py-3 text-sm hover:brightness-110 disabled:opacity-60"
                    style={{ background: CARD2 }}
                  >
                    <span className="font-semibold">{a.label || "Untitled account"}</span>
                    <span className="text-muted text-xs font-[family-name:var(--font-dm-mono)] truncate ml-2">{a.sipUri}</span>
                  </button>
                  <button
                    onClick={() => { setAccount(a); setShowAccountForm(true); }}
                    aria-label="Edit account"
                    className="flex-shrink-0 w-10 h-10 flex items-center justify-center rounded-full text-muted hover:text-fg"
                    style={{ background: CARD2 }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4L16.5 3.5z" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                  <button
                    onClick={() => { if (window.confirm(`Delete "${a.label || "this account"}"?`)) deleteAccount(a.id); }}
                    aria-label="Delete account"
                    className="flex-shrink-0 w-10 h-10 flex items-center justify-center rounded-full text-muted hover:text-negative"
                    style={{ background: CARD2 }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0-1 14a2 2 0 01-2 2H7a2 2 0 01-2-2L4 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                </div>
              ))}
              <button
                onClick={() => { setAccount(blankAccount()); setShowAccountForm(true); }}
                className="w-full border border-dashed border-white/20 rounded-full py-2.5 text-sm text-muted hover:bg-white/5"
              >
                + Add new account
              </button>
              {sipError && <p className="text-negative text-xs">{sipError}</p>}
              {registering && <p className="text-muted text-xs">Registering…</p>}
            </div>
          ) : !registered ? (
            <form
              onSubmit={(e) => { e.preventDefault(); void register(); }}
              className={`${CARD_CLASS} p-6 space-y-3 max-w-md`}
              style={CARD_STYLE}
            >
              <p className="text-sm text-muted">Enter the password the bot sent you — it's saved on this device, never sent anywhere else.</p>
              <div className="w-full rounded-xl px-3.5 py-3 text-sm" style={{ background: CARD2 }}>
                <span className="text-muted">Username</span>{" "}
                <span className="font-semibold font-[family-name:var(--font-dm-mono)]">
                  {account.sipUri.replace(/^sip:/, "").split("@")[0] || "— open this from the bot —"}
                </span>
              </div>
              <input
                className="w-full border-none rounded-xl px-3.5 py-3 text-sm"
                style={{ background: CARD2 }}
                placeholder="Password"
                type="password"
                value={account.password}
                onChange={(e) => updateAccountField({ password: e.target.value })}
              />
              <button type="submit" disabled={registering} className="w-full bg-accent text-white font-semibold rounded-full py-3 text-sm disabled:opacity-60">
                {registering ? "Registering…" : "Register"}
              </button>
              {accounts.length > 0 && (
                <button type="button" onClick={() => setShowAccountForm(false)} className="w-full text-muted text-xs py-1">
                  ← Back to saved accounts
                </button>
              )}
              {sipError && <p className="text-negative text-xs">{sipError}</p>}
            </form>
          ) : view === "queue" ? (
            <div className="flex flex-wrap gap-4 items-start">
              {/* Column 1: call queue */}
              <div className={`flex-1 min-w-[300px] basis-[340px] overflow-hidden ${CARD_CLASS}`} style={CARD_STYLE}>
                <div className="px-5 py-4 border-b border-white/10 flex items-center gap-3">
                  <span className="w-2 h-2 rounded-full bg-fg inline-block" />
                  <span className="font-semibold text-[17px]">Call queue</span>
                  <span className="bg-accent/15 text-accent font-bold text-xs px-2.5 py-0.5 rounded-full">{leads.length}</span>
                  <button
                    onClick={() => setAddLeadOpen((v) => !v)}
                    className="ml-auto text-accent text-[13px] font-semibold hover:underline"
                  >
                    {addLeadOpen ? "Cancel" : "+ Add lead"}
                  </button>
                </div>
                {addLeadOpen && (
                  <div className="px-5 py-4 border-b border-white/10 bg-black/20 space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        className="w-full border-none rounded-xl px-3 py-2.5 text-sm"
                        style={{ background: CARD2 }}
                        placeholder="First name"
                        value={newLeadFirst}
                        onChange={(e) => setNewLeadFirst(e.target.value)}
                      />
                      <input
                        className="w-full border-none rounded-xl px-3 py-2.5 text-sm"
                        style={{ background: CARD2 }}
                        placeholder="Middle"
                        value={newLeadMiddle}
                        onChange={(e) => setNewLeadMiddle(e.target.value)}
                      />
                      <input
                        className="w-full border-none rounded-xl px-3 py-2.5 text-sm"
                        style={{ background: CARD2 }}
                        placeholder="Last name"
                        value={newLeadLast}
                        onChange={(e) => setNewLeadLast(e.target.value)}
                      />
                    </div>
                    <input
                      className="w-full border-none rounded-xl px-3 py-2.5 text-sm font-[family-name:var(--font-dm-mono)]"
                      style={{ background: CARD2 }}
                      placeholder="Phone number"
                      value={newLeadPhone}
                      onChange={(e) => setNewLeadPhone(e.target.value)}
                    />
                    <input
                      className="w-full border-none rounded-xl px-3 py-2.5 text-sm"
                      style={{ background: CARD2 }}
                      placeholder="Email (optional)"
                      value={newLeadEmail}
                      onChange={(e) => setNewLeadEmail(e.target.value)}
                    />
                    <input
                      className="w-full border-none rounded-xl px-3 py-2.5 text-sm"
                      style={{ background: CARD2 }}
                      placeholder="Address (optional)"
                      value={newLeadAddress}
                      onChange={(e) => setNewLeadAddress(e.target.value)}
                    />
                    <button
                      onClick={addLead}
                      disabled={!(newLeadFirst.trim() || newLeadLast.trim()) || !newLeadPhone.trim()}
                      className="w-full bg-accent text-white font-semibold rounded-full py-2.5 text-sm disabled:opacity-40"
                    >
                      Add to queue
                    </button>
                    {addLeadError && <p className="text-negative text-xs">{addLeadError}</p>}
                  </div>
                )}
                {leadsError && <p className="text-negative text-xs px-5 py-3">{leadsError}</p>}
                {leads.length === 0 && !leadsError && (
                  <div className="py-14 text-center text-muted text-sm">No leads in the queue — nice work.</div>
                )}
                {leads.map((lead) => (
                  <div key={lead.id} className="flex items-center justify-between px-5 py-4 border-b border-white/5 hover:bg-white/[0.03] transition-colors gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="font-semibold text-[15px]">{lead.name}</span>
                        <span className="text-muted px-2.5 py-0.5 rounded-full text-[11px] font-semibold" style={{ background: CARD2 }}>{lead.status}</span>
                      </div>
                      <div className="text-muted text-[13px] font-[family-name:var(--font-dm-mono)]">
                        {lead.phone ?? "—"}{[lead.city, lead.state].filter(Boolean).length ? ` · ${[lead.city, lead.state].filter(Boolean).join(", ")}` : ""}
                      </div>
                    </div>
                    {lead.phone && (
                      <button
                        onClick={() => call(lead)}
                        aria-label="Call"
                        className="w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0 text-white"
                        style={{ background: "#32d74b", boxShadow: "0 10px 24px -8px rgba(50,215,75,0.5)" }}
                      >
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1 1 .3 2 .7 3a2 2 0 01-.5 2.1L8 10.1a16 16 0 006 6l1.3-1.3a2 2 0 012.1-.5c1 .4 2 .6 3 .7a2 2 0 011.7 2.1z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* Column 2: dialer — keypad + manual number entry when idle */}
              <div className={`flex-1 min-w-[300px] basis-[340px] p-6 ${CARD_CLASS}`} style={CARD_STYLE}>
                <div className="font-semibold text-[17px] mb-4">Dialer</div>
                <div className="flex gap-2 mb-3">
                  <select
                    value={outboundTrunk}
                    onChange={(e) => setOutboundTrunk(e.target.value)}
                    className="flex-1 min-w-0 border-none rounded-xl px-3 py-2.5 text-xs"
                    style={{ background: CARD2 }}
                  >
                    {(trunks.length > 0
                      ? trunks.map((t) => ({ id: t.default ? "" : t.name, label: t.label || t.name }))
                      : FALLBACK_TRUNKS
                    ).map((t) => (
                      <option key={t.id || "default"} value={t.id}>{t.label}</option>
                    ))}
                  </select>
                  <input
                    className="flex-1 min-w-0 border-none rounded-xl px-3 py-2.5 text-xs font-[family-name:var(--font-dm-mono)]"
                    style={{ background: CARD2 }}
                    placeholder="Caller ID (optional)"
                    value={callerIdOverride}
                    onChange={(e) => setCallerIdOverride(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setProviderModalOpen(true)}
                    aria-label="Manage providers"
                    title="Manage providers"
                    className="flex-shrink-0 w-9 h-9 flex items-center justify-center rounded-full text-muted hover:text-fg"
                    style={{ background: CARD2 }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 15a3 3 0 100-6 3 3 0 000 6z" stroke="currentColor" strokeWidth="1.8" /><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" stroke="currentColor" strokeWidth="1.8" /></svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCampaignModalOpen(true)}
                    aria-label="Campaigns"
                    title="Campaigns (auto-dialer)"
                    className="flex-shrink-0 w-9 h-9 flex items-center justify-center rounded-full text-muted hover:text-fg"
                    style={{ background: CARD2 }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1 1 .3 2 .7 3a2 2 0 01-.5 2.1L8 10.1a16 16 0 006 6l1.3-1.3a2 2 0 012.1-.5c1 .4 2 .6 3 .7a2 2 0 011.7 2.1z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
                  </button>
                </div>
                {trunksError && <p className="text-negative text-[10px] mb-2">{trunksError}</p>}
                <input
                  className="w-full border-none rounded-2xl px-4 py-4 text-[22px] font-semibold text-center mb-4 tracking-wide font-[family-name:var(--font-dm-mono)]"
                  style={{ background: CARD2 }}
                  placeholder="Enter a number"
                  value={manualNumber}
                  onChange={(e) => setManualNumber(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") callManualNumber(); }}
                />
                <div className="grid grid-cols-3 gap-2.5 mb-4">
                  {[
                    ["1", ""], ["2", "ABC"], ["3", "DEF"],
                    ["4", "GHI"], ["5", "JKL"], ["6", "MNO"],
                    ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"],
                    ["*", ""], ["0", "+"], ["#", ""],
                  ].map(([digit, letters]) => (
                    <button
                      key={digit}
                      type="button"
                      onClick={() => setManualNumber((n) => n + digit)}
                      className="rounded-2xl py-4 flex flex-col items-center gap-0.5 text-[19px] font-semibold active:scale-95 transition-transform"
                      style={{ background: CARD2 }}
                    >
                      {digit}
                      {letters && <span className="text-[9px] font-semibold text-muted2 tracking-wide">{letters}</span>}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-center gap-5 relative">
                  <button
                    onClick={callManualNumber}
                    disabled={!manualNumber.trim()}
                    aria-label="Call"
                    className="w-16 h-16 rounded-full flex items-center justify-center text-white disabled:opacity-40 active:scale-95 transition-transform"
                    style={{ background: "#32d74b", boxShadow: "0 10px 24px -8px rgba(50,215,75,0.5)" }}
                  >
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1 1 .3 2 .7 3a2 2 0 01-.5 2.1L8 10.1a16 16 0 006 6l1.3-1.3a2 2 0 012.1-.5c1 .4 2 .6 3 .7a2 2 0 011.7 2.1z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
                  </button>
                  {manualNumber && (
                    <button
                      onClick={() => setManualNumber((n) => n.slice(0, -1))}
                      aria-label="Backspace"
                      className="absolute right-0 w-11 h-11 rounded-full flex items-center justify-center text-muted text-lg"
                      style={{ background: CARD2 }}
                    >
                      ⌫
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-muted mt-4 text-center">Or tap a lead in the queue to call it directly.</p>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-4 items-start">
              {/* Column 1: call controls */}
              <div className={`flex-1 min-w-[300px] basis-[340px] p-6 ${CARD_CLASS}`} style={CARD_STYLE}>
                <div className="flex items-center gap-3.5 mb-6">
                  <div className="w-12 h-12 rounded-full flex items-center justify-center font-semibold text-muted text-xl" style={{ background: CARD2 }}>
                    {activeLead?.name.split(" ").map((p) => p[0]).slice(0, 2).join("") ?? "•"}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-[18px] truncate">{activeLead?.name}</div>
                    <div className="flex items-center gap-2.5 text-[13px] text-muted mt-1">
                      <span className="font-semibold" style={{ color: "#32d74b" }}>{callState}</span>
                      <span className="tabular-nums">{formatElapsed(elapsed)}</span>
                    </div>
                  </div>
                </div>

                <LevelBars level={localLevel} label="You" />
                <LevelBars level={remoteLevel} label="Caller" />

                <div className="grid grid-cols-3 gap-2.5 mb-4">
                  <button onClick={toggleMute} className="rounded-2xl py-3.5 px-2 flex flex-col items-center gap-1.5 text-[12px] font-semibold" style={{ background: muted ? ACCENT : CARD2, color: "#f3f1f8" }}>
                    {muted ? "Muted" : "Mute"}
                  </button>
                  <button onClick={toggleHold} className="rounded-2xl py-3.5 px-2 flex flex-col items-center gap-1.5 text-[12px] font-semibold" style={{ background: onHold ? ACCENT : CARD2, color: "#f3f1f8" }}>
                    {onHold ? "On hold" : "Hold"}
                  </button>
                  <button onClick={() => setKeypadOpen((v) => !v)} className="rounded-2xl py-3.5 px-2 flex flex-col items-center gap-1.5 text-[12px] font-semibold" style={{ background: keypadOpen ? ACCENT : CARD2, color: "#f3f1f8" }}>
                    Keypad
                  </button>
                </div>
                <p className="text-[10px] text-muted mb-4">Mute is local only. Hold plays real hold music to the caller.</p>

                {keypadOpen && (
                  <div className="grid grid-cols-3 gap-2 mb-4 rounded-2xl p-2.5" style={{ background: CARD2 }}>
                    {["1","2","3","4","5","6","7","8","9","*","0","#"].map((k) => (
                      <button key={k} onClick={() => sendDtmf(k)} className="text-center py-2.5 bg-black/30 rounded-xl font-semibold">{k}</button>
                    ))}
                  </div>
                )}

                <button onClick={() => setTransferOpen((v) => !v)} className="w-full text-fg rounded-full py-3 text-sm font-semibold mb-2.5" style={{ background: CARD2 }}>
                  Transfer call
                </button>
                {transferOpen && (
                  <div className="rounded-2xl p-2.5 mb-2.5 flex gap-2" style={{ background: CARD2 }}>
                    <input
                      className="flex-1 bg-black/30 border-none rounded-xl px-2.5 py-2 text-sm"
                      placeholder="Number to transfer to"
                      value={transferNumber}
                      onChange={(e) => setTransferNumber(e.target.value)}
                    />
                    <button onClick={doTransfer} className="bg-accent text-white text-xs font-semibold rounded-full px-4">Go</button>
                  </div>
                )}
                {transferNotice && <p className="text-accent text-xs font-semibold mb-2.5">{transferNotice}</p>}

                <button
                  onClick={hangUp}
                  className="w-full text-white rounded-full py-3.5 text-[15px] font-semibold mb-6 flex items-center justify-center gap-2"
                  style={{ background: "#ff3b30", boxShadow: "0 10px 24px -8px rgba(255,59,48,0.5)" }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 3l18 18M21.5 13.3c-1 1-2 1.4-2.9 1a19 19 0 01-3-1.6 2 2 0 00-2.1.1l-1 .7a15 15 0 01-4-4l.7-1a2 2 0 00.2-2.2 19 19 0 01-1.6-3c-.4-1-0-2 1-2.9" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  End call
                </button>

                <div className="border-t border-white/10 pt-4">
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="font-semibold text-[15px]">Status</span>
                    <select value={status} onChange={(e) => changeStatus(e.target.value)} className="border-none rounded-full px-3 py-1.5 text-xs" style={{ background: CARD2 }}>
                      {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-semibold text-[15px]">Notes</span>
                  </div>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    onBlur={saveNotes}
                    placeholder="Add the details you want to remember…"
                    rows={4}
                    className="w-full border-none rounded-2xl p-3.5 text-[13px] resize-y leading-relaxed"
                    style={{ background: CARD2 }}
                  />
                </div>
              </div>

              {/* Column 2: live transcript (Deepgram, real-time, both legs) */}
              <div className={`flex-1 min-w-[300px] basis-[320px] p-6 min-h-[360px] flex flex-col ${CARD_CLASS}`} style={CARD_STYLE}>
                <div className="flex items-center gap-2 mb-4">
                  <span className="font-semibold text-[15px]">Live Transcript</span>
                  {transcriptLive && <span className="ml-auto text-[12px] font-semibold" style={{ color: "#32d74b" }}>● Live</span>}
                </div>
                <div ref={transcriptBodyRef} className="flex-1 overflow-y-auto space-y-2.5 text-[13px] leading-relaxed max-h-[280px]">
                  {transcriptDisplay.length === 0 ? (
                    <p className="text-muted text-xs">Waiting for the call to start…</p>
                  ) : (
                    transcriptDisplay.map((line, i) => (
                      <div key={i} className={line.final ? "" : "opacity-60"}>
                        <span
                          className="text-[11px] font-semibold uppercase tracking-wide font-[family-name:var(--font-dm-mono)]"
                          style={{ color: line.who === "agent" ? ACCENT : "#8b82a3" }}
                        >
                          {line.who === "agent" ? "You" : "Customer"}
                        </span>
                        <p className="mt-0.5">{line.text}</p>
                      </div>
                    ))
                  )}
                </div>
                <dl className="space-y-3 text-sm mt-5 pt-4 border-t border-white/10">
                  <div><dt className="text-muted text-[11px] uppercase tracking-wide font-[family-name:var(--font-dm-mono)]">Email</dt><dd>{activeLead?.email ?? "—"}</dd></div>
                  <div><dt className="text-muted text-[11px] uppercase tracking-wide font-[family-name:var(--font-dm-mono)]">Address</dt><dd>{[activeLead?.address, activeLead?.city, activeLead?.state].filter(Boolean).join(", ") || "—"}</dd></div>
                </dl>
              </div>

              {/* Column 3: AI coach + call script */}
              <div className={`flex-1 min-w-[300px] basis-[300px] p-6 ${CARD_CLASS}`} style={CARD_STYLE}>
                <div className="flex items-center gap-2 mb-4">
                  <span className="font-semibold text-[15px]">AI Coach</span>
                  {coachLive && <span className="ml-auto text-[12px] font-semibold" style={{ color: "#32d74b" }}>● Live</span>}
                </div>
                {stages.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 mb-3">
                    <span className="text-[10px] text-muted uppercase tracking-wide font-[family-name:var(--font-dm-mono)]">Auto:</span>
                    {stages.map((s) => (
                      <button
                        key={s.stage}
                        type="button"
                        onClick={() => setActiveStage(s)}
                        className="px-2.5 py-1 rounded-full text-[11px] font-semibold capitalize"
                        style={
                          activeStage.stage === s.stage
                            ? { background: ACCENT, color: "#000" }
                            : { background: CARD2, color: "inherit" }
                        }
                      >
                        {s.stage}
                      </button>
                    ))}
                  </div>
                )}
                <div className="rounded-2xl p-4 mb-5" style={{ background: CARD2 }}>
                  <div className="text-[11px] font-semibold text-muted uppercase tracking-wide mb-1.5 font-[family-name:var(--font-dm-mono)]">Focus</div>
                  <div className="text-[14px]">{coachFocus}</div>
                  {coachSayVisible && (
                    <div className="mt-3 pt-3 border-t border-white/10">
                      <div className="text-[11px] font-semibold text-muted uppercase tracking-wide mb-1.5 font-[family-name:var(--font-dm-mono)]">Say this</div>
                      <div className="text-[14px] font-semibold" style={{ color: ACCENT }}>{coachSay}</div>
                    </div>
                  )}
                </div>

                <div className="border-t border-white/10 pt-4">
                  <div className="flex items-center gap-2 mb-3">
                    <span className="font-semibold text-[15px]">Call script</span>
                  </div>
                  <div className="rounded-2xl p-4 mb-3" style={{ background: CARD2 }}>
                    <div className="text-[11px] font-semibold text-muted uppercase tracking-wide mb-2 font-[family-name:var(--font-dm-mono)]">Step {scriptStep + 1}</div>
                    <div className="font-semibold text-[17px] mb-1">{CALL_SCRIPT[scriptStep].title}</div>
                    <div className="text-muted text-[13px]">{CALL_SCRIPT[scriptStep].prompt}</div>
                  </div>
                  <div className="flex gap-1.5 mb-3">
                    {CALL_SCRIPT.map((_, i) => (
                      <span key={i} className="h-[5px] w-[22px] rounded-sm inline-block" style={{ background: i <= scriptStep ? ACCENT : "#33303e" }} />
                    ))}
                  </div>
                  {scriptCovered.length > 0 && (
                    <div className="text-xs font-semibold mb-3" style={{ color: "#32d74b" }}>✓ {scriptCovered.join(", ")}</div>
                  )}
                  <button
                    onClick={() => setScriptStep((s) => Math.min(CALL_SCRIPT.length - 1, s + 1))}
                    disabled={scriptStep >= CALL_SCRIPT.length - 1}
                    className="text-accent text-[13px] font-semibold disabled:opacity-40"
                  >
                    Next step ›
                  </button>
                  <p className="text-muted text-[11px] mt-4">Manual script walkthrough — not AI-generated, just the steps in order.</p>
                </div>
              </div>
            </div>
          )}
          {sipError && <p className="text-negative text-xs mt-3">{sipError}</p>}
        </div>
      </div>

      {providerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setProviderModalOpen(false)}>
          <div
            className={`w-full max-w-md p-6 space-y-3 max-h-[85vh] overflow-y-auto ${CARD_CLASS}`}
            style={CARD_STYLE}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-semibold text-[17px] mb-1">Manage providers</div>
            {trunks.length > 0 && (
              <div className="space-y-1.5 mb-2">
                {trunks.map((t) => (
                  <div key={t.name} className="flex items-center justify-between rounded-xl px-3 py-2 text-xs" style={{ background: CARD2 }}>
                    <span className="font-semibold">{t.label || t.name}{t.default ? " · default" : ""}</span>
                    <span className="text-muted font-[family-name:var(--font-dm-mono)] truncate ml-2">{t.server}</span>
                  </div>
                ))}
              </div>
            )}
            <p className="text-muted text-xs">Add a SIP provider — it'll show up in the trunk picker by its codename, and every call still routes through Asterisk.</p>
            <input className="w-full border-none rounded-xl px-3.5 py-2.5 text-sm" style={{ background: CARD2 }} placeholder="Codename (e.g. N2)" value={providerLabel} onChange={(e) => setProviderLabel(e.target.value)} />
            <input className="w-full border-none rounded-xl px-3.5 py-2.5 text-sm" style={{ background: CARD2 }} placeholder="SIP server" value={providerServer} onChange={(e) => setProviderServer(e.target.value)} />
            <div className="flex gap-2">
              <input className="flex-1 min-w-0 border-none rounded-xl px-3.5 py-2.5 text-sm" style={{ background: CARD2 }} placeholder="Port" value={providerPort} onChange={(e) => setProviderPort(e.target.value.replace(/[^0-9]/g, ""))} />
              <select className="flex-1 min-w-0 border-none rounded-xl px-3.5 py-2.5 text-sm" style={{ background: CARD2 }} value={providerTransport} onChange={(e) => setProviderTransport(e.target.value as "udp" | "tls")}>
                <option value="udp">UDP</option>
                <option value="tls">TLS</option>
              </select>
            </div>
            <input className="w-full border-none rounded-xl px-3.5 py-2.5 text-sm" style={{ background: CARD2 }} placeholder="Username" value={providerUsername} onChange={(e) => setProviderUsername(e.target.value)} />
            <input className="w-full border-none rounded-xl px-3.5 py-2.5 text-sm" style={{ background: CARD2 }} placeholder="Password" type="password" value={providerPassword} onChange={(e) => setProviderPassword(e.target.value)} />
            <input className="w-full border-none rounded-xl px-3.5 py-2.5 text-sm font-[family-name:var(--font-dm-mono)]" style={{ background: CARD2 }} placeholder="Caller ID" value={providerCallerId} onChange={(e) => setProviderCallerId(e.target.value)} />
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={providerDefault} onChange={(e) => setProviderDefault(e.target.checked)} />
              Make this the default provider
            </label>
            {providerError && <p className="text-negative text-xs">{providerError}</p>}
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={() => setProviderModalOpen(false)} className="flex-1 text-fg rounded-full py-2.5 text-sm font-semibold" style={{ background: CARD2 }}>Close</button>
              <button
                type="button"
                onClick={saveProvider}
                disabled={providerSaving || !providerLabel.trim() || !providerServer.trim()}
                className="flex-1 bg-accent text-white font-semibold rounded-full py-2.5 text-sm disabled:opacity-60"
              >
                {providerSaving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {campaignModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setCampaignModalOpen(false)}>
          <div
            className={`w-full max-w-lg p-6 space-y-4 max-h-[85vh] overflow-y-auto ${CARD_CLASS}`}
            style={CARD_STYLE}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-semibold text-[17px] mb-1">Campaigns (auto-dialer)</div>
            <p className="text-muted text-xs">
              Every call a campaign places costs real money through your SIP trunk — double-check leads and the
              script before hitting Start.
            </p>
            {campaignsError && <p className="text-negative text-xs">{campaignsError}</p>}

            {campaigns.length > 0 && (
              <div className="space-y-2">
                {campaigns.map((c) => {
                  const isRunning = runningCampaignId === c.id;
                  const pending = c.status_counts?.pending || 0;
                  return (
                    <div key={c.id} className="rounded-xl px-3 py-2.5 text-xs" style={{ background: CARD2 }}>
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold">{c.name}</span>
                        {isRunning && <span className="font-semibold" style={{ color: "#32d74b" }}>● Running</span>}
                      </div>
                      <div className="text-muted mb-2">
                        {pending} pending
                        {Object.entries(c.outcome_counts || {}).map(([k, v]) => ` · ${k}: ${v}`).join("")}
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setLeadsTargetCampaignId(c.id)}
                          className="flex-1 rounded-full py-1.5 font-semibold"
                          style={leadsTargetCampaignId === c.id ? { background: ACCENT, color: "#000" } : { background: "rgba(255,255,255,0.06)" }}
                        >
                          Add leads
                        </button>
                        {isRunning ? (
                          <button type="button" onClick={stopCampaign} className="flex-1 rounded-full py-1.5 font-semibold text-white" style={{ background: "#ff3b30" }}>
                            Stop
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startCampaign(c.id)}
                            disabled={campaignActionId === c.id || runningCampaignId !== null || pending === 0}
                            className="flex-1 rounded-full py-1.5 font-semibold text-white disabled:opacity-40"
                            style={{ background: "#32d74b" }}
                          >
                            {campaignActionId === c.id ? "Starting…" : "Start"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {campaignActionError && <p className="text-negative text-xs">{campaignActionError}</p>}

            {leadsTargetCampaignId !== null && (
              <div className="rounded-xl p-3 space-y-2" style={{ background: CARD2 }}>
                <div className="text-xs font-semibold">
                  Add leads to “{campaigns.find((c) => c.id === leadsTargetCampaignId)?.name}”
                </div>
                <textarea
                  value={leadsPasteText}
                  onChange={(e) => setLeadsPasteText(e.target.value)}
                  placeholder={"One per line: +13135551234, Jane Brooks\n+13135550000, John Smith"}
                  rows={4}
                  className="w-full border-none rounded-xl p-2.5 text-xs resize-y font-[family-name:var(--font-dm-mono)]"
                  style={{ background: "rgba(255,255,255,0.06)" }}
                />
                {leadsAddError && <p className="text-negative text-xs">{leadsAddError}</p>}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setLeadsTargetCampaignId(null)} className="flex-1 rounded-full py-1.5 text-xs font-semibold" style={{ background: "rgba(255,255,255,0.06)" }}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={addCampaignLeads}
                    disabled={leadsAdding || !leadsPasteText.trim()}
                    className="flex-1 bg-accent text-white rounded-full py-1.5 text-xs font-semibold disabled:opacity-60"
                  >
                    {leadsAdding ? "Adding…" : "Add leads"}
                  </button>
                </div>
              </div>
            )}

            <div className="border-t border-white/10 pt-4 space-y-2">
              <div className="text-xs font-semibold">New campaign from a stage script</div>
              {stages.length === 0 ? (
                <p className="text-muted text-xs">
                  No stage scripts found yet — see ivr-agents/scripts/ (opener, pitch, objections, close, card-verification).
                </p>
              ) : (
                <>
                  <select
                    value={newCampaignStage}
                    onChange={(e) => selectStageForNewCampaign(e.target.value)}
                    className="w-full border-none rounded-xl px-3 py-2 text-xs"
                    style={{ background: CARD2 }}
                  >
                    <option value="">Choose a stage…</option>
                    {stages.map((s) => <option key={s.stage} value={s.stage}>{s.stage}</option>)}
                  </select>
                  <div className="flex gap-2">
                    <input
                      className="flex-1 min-w-0 border-none rounded-xl px-3 py-2 text-xs"
                      style={{ background: CARD2 }}
                      placeholder="Agent name"
                      value={newCampaignAgentName}
                      onChange={(e) => setNewCampaignAgentName(e.target.value)}
                    />
                    <input
                      className="flex-1 min-w-0 border-none rounded-xl px-3 py-2 text-xs"
                      style={{ background: CARD2 }}
                      placeholder="Company"
                      value={newCampaignCompany}
                      onChange={(e) => setNewCampaignCompany(e.target.value)}
                    />
                  </div>
                  <input
                    className="w-full border-none rounded-xl px-3 py-2 text-xs"
                    style={{ background: CARD2 }}
                    placeholder="Campaign name"
                    value={newCampaignName}
                    onChange={(e) => setNewCampaignName(e.target.value)}
                  />
                  {campaignCreateError && <p className="text-negative text-xs">{campaignCreateError}</p>}
                  <button
                    type="button"
                    onClick={createCampaignFromStage}
                    disabled={campaignCreating || !newCampaignStage}
                    className="w-full bg-accent text-white rounded-full py-2 text-xs font-semibold disabled:opacity-60"
                  >
                    {campaignCreating ? "Creating…" : "Create campaign"}
                  </button>
                  <p className="text-muted text-[10px]">
                    This only generates the greeting audio and the campaign row — nothing is dialed until you press Start above.
                  </p>
                </>
              )}
            </div>

            <button type="button" onClick={() => setCampaignModalOpen(false)} className="w-full text-fg rounded-full py-2.5 text-sm font-semibold" style={{ background: CARD2 }}>
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}
