import { useEffect, useMemo, useRef, useState } from "react";
import InlineSecurityApproval from "../pro/InlineSecurityApproval";
import { useAuth } from "../context/AuthContext";
import "./LoginPage.css";
import { approvalFailureKind, approvalRetryDelay, beginPhoneAction } from "../lib/authApprovalReliability.js";
import "./LoginPageV2.css";
import "../styles/ky-pro-access.css";

const PROVIDER_LABELS = {
  GOOGLE: "Google Authenticator",
  MICROSOFT: "Microsoft Authenticator",
};

const PROVIDER_SHORT = {
  GOOGLE: "G",
  MICROSOFT: "M",
};


function normalizeIdentity(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim();
}

function normalizeProvider(value) {
  const provider = String(value || "").toUpperCase();
  return provider === "GOOGLE" || provider === "MICROSOFT" ? provider : "";
}

function compatibleOtpUri(value) {
  const raw = String(value || "").trim();
  const prefix = "otpauth://totp/";
  if (!raw.toLowerCase().startsWith(prefix)) return raw;
  try {
    const remainder = raw.slice(prefix.length);
    const questionIndex = remainder.indexOf("?");
    const encodedLabel = questionIndex >= 0 ? remainder.slice(0, questionIndex) : remainder;
    const query = questionIndex >= 0 ? remainder.slice(questionIndex + 1) : "";
    const decodedLabel = decodeURIComponent(encodedLabel);
    const separatorIndex = decodedLabel.indexOf(":");
    if (separatorIndex < 0) return raw;
    const issuer = decodedLabel.slice(0, separatorIndex).trim();
    const account = decodedLabel.slice(separatorIndex + 1).trim();
    if (!issuer || !account) return raw;
    return `${prefix}${encodeURIComponent(issuer)}:${encodeURIComponent(account)}${query ? `?${query}` : ""}`;
  } catch {
    return raw;
  }
}

function StepRail({ stage }) {
  const securityStage = [
    "MFA_REQUIRED",
    "MFA_LEGACY_REQUIRED",
    "MFA_SETUP",
    "PHONE_APPROVAL_PENDING",
    "OWNER_RECOVERY_VERIFY",
  ].includes(stage);
  const sessionStage = ["APPROVAL_PENDING", "AUTHENTICATED", "RECOVERY_COMPLETE"].includes(stage);
  return (
    <div className="auth-steps" aria-label="Giriş adımları">
      <div className={`auth-step${stage === "CREDENTIALS" ? " active" : " done"}`}>
        <span>1</span><small>Hesap</small>
      </div>
      <div className={`auth-step${securityStage ? " active" : sessionStage ? " done" : ""}`}>
        <span>2</span><small>Güvenlik</small>
      </div>
      <div className={`auth-step${sessionStage ? " active" : ""}`}>
        <span>3</span><small>Oturum</small>
      </div>
    </div>
  );
}

function ProviderCard({ provider, selected, verified, disabled, onClick }) {
  return (
    <button
      type="button"
      className={`provider-card${selected ? " selected" : ""}${verified ? " verified" : ""}`}
      disabled={disabled}
      onClick={onClick}
    >
      <span className={`provider-mark provider-${provider.toLowerCase()}`}>{PROVIDER_SHORT[provider]}</span>
      <span className="provider-copy">
        <strong>{PROVIDER_LABELS[provider]}</strong>
        <small>{verified ? "Doğrulandı" : selected ? "Kod bekleniyor" : "Seç ve doğrula"}</small>
      </span>
      <span className="provider-state">{verified ? "✓" : "›"}</span>
    </button>
  );
}

function ErrorBox({ message }) {
  if (!message) return null;
  return <div className="auth-error" role="alert" aria-live="polite">{message}</div>;
}

let turnstileScriptPromise = null;

function loadTurnstileScript() {
  if (typeof window === "undefined") return Promise.reject(new Error("Browser gerekli."));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-kyerp-turnstile="1"]');
    const script = existing || document.createElement("script");
    const onReady = () => window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile yüklenemedi."));
    const onError = () => reject(new Error("Turnstile güvenlik bileşeni yüklenemedi."));
    script.addEventListener("load", onReady, { once: true });
    script.addEventListener("error", onError, { once: true });
    if (!existing) {
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      script.dataset.kyerpTurnstile = "1";
      document.head.appendChild(script);
    }
  });
  turnstileScriptPromise = turnstileScriptPromise.catch((error) => {
    document.querySelector('script[data-kyerp-turnstile="1"]')?.remove();
    turnstileScriptPromise = null;
    throw error;
  });
  return turnstileScriptPromise;
}

export default function LoginPage({ onClose }) {
  const {
    getTurnstileConfig,
    login,
    verifyMfa,
    startOwnerRecovery,
    verifyOwnerRecovery,
    checkApproval,
    checkPhoneApproval,
    verifyPhoneApprovalCode,
    resendPhoneApproval,
    useAuthenticatorFallback: runAuthenticatorFallback,
  } = useAuth();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [selectedProvider, setSelectedProvider] = useState("GOOGLE");
  const [resetProvider, setResetProvider] = useState("");
  const [flow, setFlow] = useState({ stage: "CREDENTIALS" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [phoneStatusMessage, setPhoneStatusMessage] = useState("");
  const [qrError, setQrError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [recoveryOtp, setRecoveryOtp] = useState("");
  const [recoveryAnswers, setRecoveryAnswers] = useState(["", ""]);
  const [securityMethod, setSecurityMethod] = useState("AUTHENTICATOR");
  const [turnstileConfig, setTurnstileConfig] = useState({ enabled: false, siteKey: "", loaded: false, failed: false });
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileError, setTurnstileError] = useState("");
  const [turnstileReload, setTurnstileReload] = useState(0);
  const turnstileTokenRef = useRef("");
  const loginBusyRef = useRef(false);
  const loginAliveRef = useRef(true);
  const qrRef = useRef(null);
  const phoneApprovalCheckRef = useRef({ busy: false, settled: false, id: "" });
  const managerApprovalCheckRef = useRef({ busy: false, settled: false, id: "" });
  const turnstileRef = useRef(null);
  const turnstileWidgetRef = useRef(null);
  const otpUri = useMemo(() => compatibleOtpUri(flow.otpauthUri), [flow.otpauthUri]);

  useEffect(() => { loginAliveRef.current = true; return () => { loginAliveRef.current = false; }; }, []);

  useEffect(() => {
    document.title = "KY ERP | Güvenli Giriş";
    if (!window.location.pathname.startsWith("/guvenlik/pro") && window.location.pathname !== "/") {
      window.history.replaceState({}, "", `/${window.location.search}${window.location.hash}`);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    getTurnstileConfig()
      .then((response) => {
        if (cancelled) return;
        if (response?.required && (!response?.enabled || !response?.siteKey)) throw new Error("Turnstile ayarı eksik.");
        setTurnstileConfig({
          enabled: Boolean(response?.enabled),
          siteKey: String(response?.siteKey || ""),
          loaded: true,
          failed: false,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setTurnstileConfig({ enabled: true, siteKey: "", loaded: true, failed: true });
        setTurnstileError("Güvenlik doğrulama ayarı alınamadı. Aşağıdaki yenileme düğmesini kullanın.");
      });
    return () => { cancelled = true; };
  }, [getTurnstileConfig, turnstileReload]);

  useEffect(() => {
    if (flow.stage !== "CREDENTIALS" || !turnstileConfig.loaded || !turnstileConfig.enabled || !turnstileConfig.siteKey) return undefined;
    let cancelled = false;

    loadTurnstileScript()
      .then((turnstile) => {
        if (cancelled || !turnstileRef.current || turnstileWidgetRef.current !== null) return;
        setTurnstileError("");
        turnstileWidgetRef.current = turnstile.render(turnstileRef.current, {
          sitekey: turnstileConfig.siteKey,
          theme: "light",
          size: "flexible",
          "refresh-expired": "auto",
          "refresh-timeout": "auto",
          retry: "auto",
          callback: (token) => {
            if (cancelled) return;
            turnstileTokenRef.current = String(token || "");
            setTurnstileToken(String(token || ""));
            setTurnstileError("");
          },
          "expired-callback": () => { if (!cancelled) { turnstileTokenRef.current = ""; setTurnstileToken(""); } },
          "timeout-callback": () => { if (!cancelled) { turnstileTokenRef.current = ""; setTurnstileToken(""); } },
          "error-callback": () => {
            if (cancelled) return;
            turnstileTokenRef.current = "";
            setTurnstileToken("");
            setTurnstileError("Güvenlik doğrulaması yüklenemedi. Yeniden deneyin.");
          },
        });
      })
      .catch(() => { if (!cancelled) setTurnstileError("Güvenlik doğrulaması yüklenemedi. Aşağıdaki yenileme düğmesini kullanın."); });

    return () => {
      cancelled = true;
      if (turnstileWidgetRef.current !== null && window.turnstile) {
        try { window.turnstile.remove(turnstileWidgetRef.current); } catch { /* noop */ }
      }
      turnstileWidgetRef.current = null;
      turnstileTokenRef.current = "";
      setTurnstileToken("");
    };
  }, [flow.stage, turnstileConfig]);

  function chooseNextProvider(response) {
    const available = Array.isArray(response?.availableProviders)
      ? response.availableProviders.map(normalizeProvider).filter(Boolean)
      : [];
    const verified = Array.isArray(response?.verifiedProviders)
      ? response.verifiedProviders.map(normalizeProvider).filter(Boolean)
      : [];
    const direct = normalizeProvider(response?.provider);
    if (direct && !verified.includes(direct)) return direct;
    return available.find((item) => !verified.includes(item)) || direct || available[0] || "GOOGLE";
  }

  function applyResponse(response, options = {}) {
    const stage = String(response?.stage || "").toUpperCase();
    if (!stage) {
      setError("Giriş servisi geçerli bir aşama döndürmedi. Yeniden deneyin.");
      return;
    }
    setError("");
    if (!options.preserveCode) setCode("");
    setResetProvider("");
    setQrError("");
    if (["MFA_REQUIRED", "MFA_SETUP"].includes(stage)) setSelectedProvider(chooseNextProvider(response));
    if (stage === "OWNER_RECOVERY_VERIFY") {
      setRecoveryOtp("");
      setRecoveryAnswers(["", ""]);
    }
    setFlow({ ...response, stage });
  }

  function resetToCredentials(message = "") {
    phoneApprovalCheckRef.current.settled = true;
    managerApprovalCheckRef.current.settled = true;
    setPhoneStatusMessage("");
    setFlow({ stage: "CREDENTIALS" });
    setPassword("");
    setCode("");
    setRecoveryOtp("");
    setRecoveryAnswers(["", ""]);
    setSecurityMethod("AUTHENTICATOR");
    setResetProvider("");
    setShowPassword(false);
    setCapsLock(false);
    setError(message);
  }

  async function handleLogin(event) {
    event?.preventDefault();
    const identity = normalizeIdentity(username);
    const rawPassword = String(password ?? "");
    if (!identity || !rawPassword) {
      setError("Kullanıcı adı/e-posta ve şifre zorunludur.");
      return;
    }
    if (loginBusyRef.current) return;
    if (!turnstileConfig.loaded) {
      setError("Güvenlik doğrulaması hazırlanıyor. Birkaç saniye sonra tekrar deneyin.");
      return;
    }
    if (turnstileConfig.failed || (turnstileConfig.enabled && !turnstileTokenRef.current)) {
      setError("Güvenlik doğrulamasını tamamlayın.");
      return;
    }
    loginBusyRef.current = true;
    let submittedToken = turnstileTokenRef.current;
    let completed = false;
    const resetChallenge = () => {
      turnstileTokenRef.current = "";
      setTurnstileToken("");
      if (turnstileWidgetRef.current !== null && window.turnstile) {
        try { window.turnstile.reset(turnstileWidgetRef.current); } catch { /* manual reload remains available */ }
      }
    };
    try {
      setLoading(true);
      setError("");
      // Consume locally before the POST; a transport error never reuses this token.
      turnstileTokenRef.current = "";
      setTurnstileToken("");
      try {
        const response = await login(identity, rawPassword, "", submittedToken);
        if (loginAliveRef.current) applyResponse(response);
        completed = true;
      } catch (firstError) {
        // Only an explicit server rejection before password/MFA may auto-resubmit.
        // Ambiguous network loss can already have created a login challenge.
        const retryable = ["TURNSTILE_TOKEN_EXPIRED","TURNSTILE_TOKEN_REQUIRED","TURNSTILE_VERIFY_UNAVAILABLE"].includes(String(firstError?.code || ""));
        if (!turnstileConfig.enabled || !retryable || !loginAliveRef.current) throw firstError;
        setError("Güvenlik doğrulaması yenileniyor…");
        resetChallenge();
        const deadline = Date.now() + 15000;
        while (loginAliveRef.current && Date.now() < deadline && (!turnstileTokenRef.current || turnstileTokenRef.current === submittedToken)) {
          await new Promise(resolve => window.setTimeout(resolve, 200));
        }
        if (!loginAliveRef.current) return;
        const freshToken = turnstileTokenRef.current;
        if (!freshToken || freshToken === submittedToken) throw firstError;
        submittedToken = freshToken;
        turnstileTokenRef.current = "";
        setTurnstileToken("");
        setError("");
        const response = await login(identity, rawPassword, "", freshToken);
        if (loginAliveRef.current) applyResponse(response);
        completed = true;
      }
    } catch (requestError) {
      if (loginAliveRef.current) {
        const diagnostic = [requestError?.code, requestError?.requestId].filter(Boolean).join(" · ");
        setError((requestError?.message || "Giriş yapılamadı.") + (diagnostic ? " [" + diagnostic + "]" : ""));
      }
    } finally {
      loginBusyRef.current = false;
      if (loginAliveRef.current) {
        if (!completed && turnstileConfig.enabled) resetChallenge();
        setLoading(false);
      }
    }
  }

  async function handleMfa(event) {
    event?.preventDefault();
    const cleanCode = String(code || "").replace(/\D/g, "");
    if (!/^\d{6}$/.test(cleanCode)) {
      setError("Google, Microsoft veya KY Güvenlik uygulamasındaki 6 haneli kodu girin.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      applyResponse(await verifyMfa({
        challengeId: flow.challengeId,
        challengeToken: flow.challengeToken,
        code: cleanCode,
        provider: String(flow.stage || "").toUpperCase() === "MFA_REQUIRED" ? "" : (normalizeProvider(flow.provider) || selectedProvider),
        resetProvider,
      }));
    } catch (requestError) {
      setError(requestError?.message || "Authenticator doğrulaması başarısız oldu.");
    } finally {
      setLoading(false);
    }
  }

  async function startProviderSetup(provider) {
    const normalized = normalizeProvider(provider);
    if (!normalized || loading) return;
    try {
      setLoading(true);
      setError("");
      setCode("");
      applyResponse(await verifyMfa({
        challengeId: flow.challengeId,
        challengeToken: flow.challengeToken,
        setupProvider: normalized,
      }));
    } catch (requestError) {
      setError(requestError?.message || "Authenticator kurulumu başlatılamadı.");
    } finally {
      setLoading(false);
    }
  }

  function updateCapsLock(event) {
    setCapsLock(Boolean(event?.getModifierState?.("CapsLock")));
  }

  async function handleOwnerRecovery(channel) {
    try {
      setLoading(true);
      setError("");
      applyResponse(await startOwnerRecovery({
        challengeId: flow.challengeId,
        challengeToken: flow.challengeToken,
        channel,
      }));
    } catch (requestError) {
      setError(requestError?.message || "Hesap kurtarma başlatılamadı.");
    } finally {
      setLoading(false);
    }
  }

  async function handleOwnerRecoveryVerify(event) {
    event?.preventDefault();
    const otp = String(recoveryOtp || "").replace(/\D/g, "");
    if (!/^\d{6}$/.test(otp) || recoveryAnswers.some((answer) => !String(answer || "").trim())) {
      setError("6 haneli doğrulama kodunu ve iki güvenlik sorusunun cevabını girin.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      applyResponse(await verifyOwnerRecovery({
        recoveryId: flow.recoveryId,
        recoveryToken: flow.recoveryToken,
        otp,
        answers: recoveryAnswers,
      }));
    } catch (requestError) {
      setError(requestError?.message || "Hesap kurtarma doğrulanamadı.");
    } finally {
      setLoading(false);
    }
  }

  async function refreshPhoneApproval() {
    if (!flow.phoneApprovalId || !flow.phoneApprovalToken) return;
    const state = phoneApprovalCheckRef.current;
    if (state.busy || state.settled || state.actionBusy || state.id !== String(flow.phoneApprovalId) || Date.now() < (state.nextAt || 0)) return;
    const isCurrent = () => loginAliveRef.current && phoneApprovalCheckRef.current === state && !state.settled;
    state.busy = true;
    let finishPoll;
    state.pollDone = new Promise(resolve => { finishPoll = resolve; });
    try {
      const response = await checkPhoneApproval({
        phoneApprovalId: flow.phoneApprovalId,
        phoneApprovalToken: flow.phoneApprovalToken,
        isCurrent,
      });
      if (!isCurrent() || !response) return;
      if (state.failures) setPhoneStatusMessage("");
      state.failures = 0;
      state.nextAt = 0;
      const nextStage = String(response?.stage || "").toUpperCase();
      if (["PHONE_APPROVAL_DENIED", "PHONE_APPROVAL_EXPIRED", "PHONE_APPROVAL_SUPERSEDED"].includes(nextStage)) {
        state.settled = true;
        resetToCredentials(response?.message || "Telefon giriş onayı tamamlanmadı. Yeniden giriş yapın.");
        return;
      }
      // Pending is not a new flow. Preserve delivery metadata, user input and
      // explicit code errors instead of clearing them on every poll.
      if (nextStage === "PHONE_APPROVAL_PENDING") {
        if (typeof response.pushDeliveryPending === "boolean") {
          setFlow(previous => previous.phoneApprovalId === flow.phoneApprovalId &&
            (previous.pushDeliveryPending !== response.pushDeliveryPending || previous.pushDelivered !== response.pushDelivered)
            ? { ...previous, pushDeliveryPending: response.pushDeliveryPending, pushDelivered: response.pushDelivered }
            : previous);
        }
        return;
      }
      state.settled = true;
      applyResponse(response);
    } catch (requestError) {
      if (!isCurrent()) return;
      const kind = approvalFailureKind(requestError);
      if (kind === "CONSUMED") {
        state.settled = true;
        setPhoneStatusMessage("");
        setError("Bu onay kullanılmış ancak oturum yanıtı alınamadı. Güvenlik için giriş ekranına dönüp yeniden doğrulayın.");
        return;
      }
      if (kind === "TEMPORARY") {
        state.failures = (state.failures || 0) + 1;
        state.nextAt = Date.now() + approvalRetryDelay(state.failures);
        setError("");
        setPhoneStatusMessage("Bağlantı gecikti. Aynı telefon isteği korunuyor, otomatik kontrol devam ediyor.");
        return;
      }
      state.settled = true;
      setPhoneStatusMessage("");
      setError(requestError?.message || "Telefon onayı durumu kontrol edilemedi.");
    } finally {
      state.busy = false;
      state.pollDone = null;
      finishPoll();
    }
  }

  async function resendPhoneApprovalNotification() {
    if (!flow.phoneApprovalId || !flow.phoneApprovalToken || loading) return;
    const state = phoneApprovalCheckRef.current;
    const isCurrent = () => loginAliveRef.current && phoneApprovalCheckRef.current === state && !state.settled && state.id === String(flow.phoneApprovalId);
    if (!(await beginPhoneAction(state, isCurrent))) return;
    try {
      setLoading(true);
      setError("");
      setPhoneStatusMessage("");
      const response = await resendPhoneApproval({
        phoneApprovalId: flow.phoneApprovalId,
        phoneApprovalToken: flow.phoneApprovalToken,
      });
      if (!isCurrent()) return;
      setFlow(previous => previous.phoneApprovalId === flow.phoneApprovalId ? { ...previous, pushDeliveryPending: false, pushDelivered: response?.pushDelivered } : previous);
      setPhoneStatusMessage(response?.message || "Giriş bildirimi KY ERP Güvenlik uygulamasına yeniden gönderildi.");
    } catch (requestError) {
      if (isCurrent()) setError(requestError?.message || "Telefon bildirimi yeniden gönderilemedi. KY ERP Güvenlik uygulamasında Bağlantıyı Yenile işlemini kullanın.");
    } finally {
      state.actionBusy = false;
      if (isCurrent()) setLoading(false);
    }
  }

  async function handleSecurityLoginCode(event) {
    event?.preventDefault();
    if (!flow.phoneApprovalId || !flow.phoneApprovalToken) return;
    const cleanCode = String(code || "").replace(/\D/g, "");
    if (!/^\d{6}$/.test(cleanCode)) {
      setError("6 haneli KY Güvenlik giriş kodunu girin.");
      return;
    }
    const state = phoneApprovalCheckRef.current;
    const isCurrent = () => loginAliveRef.current && phoneApprovalCheckRef.current === state && !state.settled && state.id === String(flow.phoneApprovalId);
    if (!(await beginPhoneAction(state, isCurrent))) return;
    try {
      setLoading(true);
      setError("");
      await verifyPhoneApprovalCode({
        phoneApprovalId: flow.phoneApprovalId,
        phoneApprovalToken: flow.phoneApprovalToken,
        code: cleanCode,
      });
      if (phoneApprovalCheckRef.current !== state || state.settled) return;
      setCode("");
      state.nextAt = 0;
      setPhoneStatusMessage("Kod doğrulandı. Oturum sonucu kontrol ediliyor.");
    } catch (requestError) {
      if (phoneApprovalCheckRef.current !== state || state.settled) return;
      if (approvalFailureKind(requestError) === "TEMPORARY" || requestError?.code === "PHONE_APPROVAL_NOT_PENDING") {
        // A lost code response may already have approved the challenge. Do not
        // submit the one-time code again automatically; query the same challenge.
        setPhoneStatusMessage("Kod işleminin sonucu kontrol ediliyor. Tekrar kod göndermeden bekleyin.");
        state.nextAt = 0;
      } else {
        setError(requestError?.message || "KY Güvenlik giriş kodu doğrulanamadı.");
        return;
      }
    } finally {
      state.actionBusy = false;
      if (isCurrent()) setLoading(false);
    }
    await refreshPhoneApproval();
  }

  async function switchToAuthenticator(method = "AUTHENTICATOR") {
    if (!flow.phoneApprovalId || !flow.phoneApprovalToken) return;
    const state = phoneApprovalCheckRef.current;
    const isCurrent = () => loginAliveRef.current && phoneApprovalCheckRef.current === state && !state.settled && state.id === String(flow.phoneApprovalId);
    if (!(await beginPhoneAction(state, isCurrent))) return;
    try {
      setLoading(true);
      setError("");
      const response = await runAuthenticatorFallback({
        phoneApprovalId: flow.phoneApprovalId,
        phoneApprovalToken: flow.phoneApprovalToken,
      });
      if (!isCurrent()) return;
      applyResponse(response);
      state.settled = true;
      const recoveryRequested = method === "RECOVERY";
      const recoveryAvailable = Boolean(response?.ownerRecoveryAvailable);
      setSecurityMethod(recoveryRequested && recoveryAvailable ? "RECOVERY" : "AUTHENTICATOR");
      if (recoveryRequested && !recoveryAvailable) {
        setError("Bu hesapta Hesap Kurtarma henüz yapılandırılmamış. Authenticator ile devam edebilirsiniz.");
      }
    } catch (requestError) {
      if (isCurrent()) {
        // A fallback request may have already closed the phone challenge. Never replay it automatically.
        setError(requestError?.message || "Alternatif kurumsal doğrulama açılamadı.");
        state.nextAt = 0;
      }
    } finally {
      state.actionBusy = false;
      if (phoneApprovalCheckRef.current === state) setLoading(false);
    }
    if (isCurrent()) await refreshPhoneApproval();
  }

  async function refreshApproval() {
    if (!flow.approvalId || !flow.approvalToken) return;
    const state = managerApprovalCheckRef.current;
    if (state.busy || state.settled || state.id !== String(flow.approvalId) || Date.now() < (state.nextAt || 0)) return;
    const isCurrent = () => loginAliveRef.current && managerApprovalCheckRef.current === state && !state.settled;
    state.busy = true;
    try {
      const response = await checkApproval({ approvalId: flow.approvalId, approvalToken: flow.approvalToken, isCurrent });
      if (!isCurrent() || !response) return;
      state.failures = 0;
      state.nextAt = 0;
      setError("");
      const stage = String(response?.stage || "").toUpperCase();
      if (["APPROVAL_DENIED", "APPROVAL_EXPIRED"].includes(stage)) {
        resetToCredentials(response?.message || "Giriş onayı tamamlanmadı. Yeniden giriş yapın.");
        return;
      }
      if (stage === "APPROVAL_PENDING") return;
      state.settled = true;
      applyResponse(response);
    } catch (requestError) {
      if (!isCurrent()) return;
      if (approvalFailureKind(requestError) === "TEMPORARY") {
        state.failures = (state.failures || 0) + 1;
        state.nextAt = Date.now() + approvalRetryDelay(state.failures);
        setError("Bağlantı gecikti. Mevcut yönetici onayı korunuyor; otomatik kontrol sürüyor.");
      } else {
        state.settled = true;
        setError(approvalFailureKind(requestError) === "CONSUMED" ? "Onay kullanıldı ancak oturum yanıtı alınamadı. Güvenlik için yeniden giriş yapın." : requestError?.message || "Onay durumu kontrol edilemedi.");
      }
    } finally { state.busy = false; }
  }

  useEffect(() => {
    if (flow.stage !== "PHONE_APPROVAL_PENDING") return undefined;
    const state = { busy: false, settled: false, actionBusy: false, pollDone: null, failures: 0, nextAt: 0, id: String(flow.phoneApprovalId || "") };
    phoneApprovalCheckRef.current = state;
    const kickoff = window.setTimeout(refreshPhoneApproval, 700);
    const timer = window.setInterval(refreshPhoneApproval, 2200);
    return () => {
      window.clearTimeout(kickoff);
      window.clearInterval(timer);
      state.settled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow.stage, flow.phoneApprovalId, flow.phoneApprovalToken]);

  useEffect(() => {
    if (flow.stage !== "APPROVAL_PENDING") return undefined;
    const state = { busy: false, settled: false, failures: 0, nextAt: 0, id: String(flow.approvalId || "") };
    managerApprovalCheckRef.current = state;
    const kickoff = window.setTimeout(refreshApproval, 700);
    const timer = window.setInterval(refreshApproval, 3500);
    return () => { state.settled = true; window.clearTimeout(kickoff); window.clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow.stage, flow.approvalId, flow.approvalToken]);

  // AUTHENTICATED olduğunda AuthContext tokenı zaten kaydeder ve AppV3 aynı React
  // ağacında uygulamaya geçer. Burada window.location.replace/reload yapılmaz;
  // böylece başarılı girişten hemen sonra gereksiz ikinci /auth/me/ağ bağlantısı oluşmaz.

  useEffect(() => {
    if (flow.stage !== "MFA_SETUP") {
      setQrError("");
      return undefined;
    }
    const holder = qrRef.current;
    if (!holder || !otpUri) return undefined;
    holder.replaceChildren();
    const QRCodeCtor = window.QRCode;
    if (typeof QRCodeCtor !== "function") {
      setQrError("QR bileşeni yüklenemedi. Sayfayı yenileyip tekrar deneyin.");
      return undefined;
    }
    try {
      new QRCodeCtor(holder, {
        text: otpUri,
        width: 210,
        height: 210,
        colorDark: "#0f172a",
        colorLight: "#ffffff",
        correctLevel: QRCodeCtor.CorrectLevel?.M,
      });
    } catch {
      setQrError("QR kodu oluşturulamadı. Geri dönüp yeniden deneyin.");
    }
    return () => holder.replaceChildren();
  }, [flow.stage, otpUri]);

  const verifiedProviders = Array.isArray(flow.verifiedProviders)
    ? flow.verifiedProviders.map(normalizeProvider).filter(Boolean)
    : [];
  const setupProviders = Array.isArray(flow.setupProviders)
    ? flow.setupProviders.map(normalizeProvider).filter(Boolean)
    : [];
  const currentProvider = normalizeProvider(flow.provider) || selectedProvider;
  const currentLabel = PROVIDER_LABELS[currentProvider] || "Authenticator";
  const stage = String(flow.stage || "CREDENTIALS").toUpperCase();

  return (
    <main className="auth-page">
      <div className="auth-site-backdrop" aria-hidden="true">
        <header className="auth-site-topbar">
          <div className="auth-site-brand"><span>KY</span><div><strong>KY ERP</strong><small>İşletme Yönetimi</small></div></div>
          <nav><b>Ana Sayfa</b><span>Muhasebe</span><span>Üretim</span><span>PDKS</span><span>İK</span><span>Stok</span><span>Raporlar</span><span>Ayarlar</span></nav>
          <div className="auth-site-entry">Sisteme Giriş →</div>
        </header>
        <section className="auth-site-hero">
          <div className="auth-site-copy"><small>TEKSTİL İŞLETMELERİ İÇİN BÜTÜNLEŞİK ERP</small><h1>Üretimi, insanı ve finansı <em>tek merkezden</em> yönetin.</h1><p>KY ERP ile üretimden muhasebeye, PDKS’den insan kaynaklarına kadar tüm süreçlerinizi tek merkezden yönetin.</p><div><button type="button">Sisteme Giriş Yap</button><button type="button">Sistemi İncele</button></div></div>
          <div className="auth-site-preview"><div className="auth-site-preview-head"><span>KY</span><b>Üretim Kontrol Merkezi</b><i>Sistem aktif</i></div><div className="auth-site-preview-grid"><div><small>ÜRETİM</small><b>Model Takibi</b></div><div><small>BOYAHANE</small><b>Renk & Reçete</b></div><div><small>İK</small><b>PDKS & Puantaj</b></div></div><div className="auth-site-preview-flow"><b>Süreç Akışı</b><span>● Desen · Model hazır</span><span>● Boyahane · Renk hazırlanıyor</span><span>○ İmalat · Üretim sırası</span></div></div>
        </section>
        <div className="auth-site-modules"><div><b>Muhasebe</b><small>Cari, fatura, e-Belge</small></div><div><b>Üretim</b><small>Model, reçete, lot</small></div><div><b>PDKS</b><small>Giriş-çıkış, mesai, izin</small></div><div><b>İK</b><small>Personel, izin, bordro</small></div><div><b>Stok</b><small>Hammadde, yarı mamul</small></div><div><b>Raporlar</b><small>Detaylı analiz</small></div></div>
      </div>
      <div className="auth-site-dimmer" aria-hidden="true" />
      <section className="auth-shell" role="dialog" aria-modal="true" aria-label="KY ERP güvenli giriş">
        <aside className="auth-brand-panel">
          <div className="auth-brand-lockup">
            <span className="auth-logo">KY</span>
            <div><strong>KY ERP</strong><small>İşletme Yönetimi</small></div>
          </div>
          <div className="auth-brand-copy">
            <span className="auth-eyebrow">KURUMSAL VE GÜVENLİ ERİŞİM</span>
            <h1>Tek giriş.<br /><span>Canlı sistem.</span></h1>
            <p>Muhasebe, üretim, PDKS, desen ve güvenlik süreçlerine tek kurumsal erişim üzerinden bağlanın.</p>
          </div>
          <div className="auth-security-points">
            <div><span className="auth-point-icon">S</span><p><strong>Güvenli oturum</strong><small>Sunucu kontrollü JWT, session süresi ve otomatik zaman aşımı.</small></p></div>
            <div><span className="auth-point-icon">T</span><p><strong>Turnstile koruması</strong><small>Cloudflare Turnstile ile otomatik bot ve kötüye kullanım kontrolü.</small></p></div>
            <div><span className="auth-point-icon">K</span><p><strong>KY ERP Güvenlik</strong><small>Telefon onayı birincildir; Authenticator yalnız isteğe bağlı yedek yöntemdir.</small></p></div>
          </div>
          <div className="auth-brand-footer">KY ERP · Verimlilik · Kontrol · Güven</div>
        </aside>

        <section className="auth-card-panel">
          <div className="auth-card">
            <div className="auth-mobile-brand">
              <span className="auth-mobile-logo" aria-hidden="true">KY</span>
              <div><strong>KY ERP</strong><small>İşletme Yönetimi</small></div>
              <button type="button" className="auth-modal-close" onClick={() => onClose?.()} aria-label="Giris penceresini kapat">&times;</button>
            </div>
            <div className="auth-card-head">
              <div>
                <span className="auth-section-label">KY ERP / GİRİŞ</span>
                <h2>{stage === "CREDENTIALS" ? "Giriş Yap" : "Güvenlik Doğrulaması"}</h2>
                <p>{stage === "CREDENTIALS" ? "Hesabınızla giriş yaparak KY ERP’ye güvenli şekilde erişin." : "Hesabınız için tanımlı güvenlik adımını tamamlayın."}</p>
              </div>
              <span className="auth-secure-badge">Güvenli</span>
            </div>

            <StepRail stage={stage} />

            <div className="auth-stage-viewport">
            {stage === "CREDENTIALS" ? <div className="auth-login-intro"><span>KY</span><div><strong>Hesabınızla devam edin</strong><small>Telefon onayı, güvenilir cihaz ve oturum kontrolleri hesabınıza göre otomatik uygulanır.</small></div></div> : null}

            {stage === "CREDENTIALS" ? (
              <form className="auth-form" onSubmit={handleLogin}>
                <label>Kullanıcı adı veya e-posta
                  <input
                    name="username"
                    autoFocus
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck="false"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder="admin veya ad@firma.com"
                  />
                </label>
                <div className="auth-field-group">
                  <label htmlFor="kyerp-password">Şifre</label>
                  <span className="auth-password-field">
                    <input
                      id="kyerp-password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      onKeyDown={updateCapsLock}
                      onKeyUp={updateCapsLock}
                      placeholder="Şifrenizi girin"
                    />
                    <button
                      type="button"
                      className="auth-password-toggle"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={showPassword ? "Şifreyi gizle" : "Şifreyi göster"}
                      title={showPassword ? "Şifreyi gizle" : "Şifreyi göster"}
                    >
                      {showPassword ? "Gizle" : "Göster"}
                    </button>
                  </span>
                </div>
                {capsLock ? <div className="auth-caps-warning" role="status">Caps Lock açık. Şifrenizi kontrol edin.</div> : null}
                {turnstileConfig.enabled ? (
                  <div className="auth-turnstile-shell">
                    <div className="auth-turnstile" ref={turnstileRef} />
                    <ErrorBox message={turnstileError} />
                    {(turnstileError || turnstileConfig.failed) ? <button type="button" className="auth-primary" disabled={loading} onClick={() => { turnstileTokenRef.current = ""; setTurnstileToken(""); setTurnstileError(""); setTurnstileConfig({ enabled: true, siteKey: "", loaded: false, failed: false }); setTurnstileReload(value => value + 1); }}>Güvenlik doğrulamasını yenile</button> : null}
                  </div>
                ) : null}
                <ErrorBox message={error} />
                <button className="auth-primary" type="submit" disabled={loading || !turnstileConfig.loaded || turnstileConfig.failed || (turnstileConfig.enabled && !turnstileToken)}>
                  {loading ? "Giriş yapılıyor..." : turnstileConfig.failed ? "Güvenlik doğrulaması kullanılamıyor" : turnstileConfig.enabled && !turnstileToken ? "Güvenlik doğrulaması bekleniyor" : "Giriş Yap"}
                </button>
                <div className="auth-inline-note">
                  <span className="auth-dot" />
                  <span>Giriş güvenliği ve gerekli doğrulama adımları hesabınıza göre otomatik uygulanır.</span>
                </div>
              </form>
            ) : null}

            {stage === "MFA_LEGACY_REQUIRED" ? (
              <div className="auth-flow-block">
                <div className="auth-notice"><strong>Mevcut Authenticator kaydı bulundu</strong><span>Eski doğrulama kodunu bir kez onaylayın; ardından yeni Google/Microsoft düzenine güvenli geçiş yapılır.</span></div>
                <form className="auth-form" onSubmit={handleMfa}>
                  <label>6 haneli mevcut kod
                    <input className="auth-code-input" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" />
                  </label>
                  <ErrorBox message={error} />
                  <button className="auth-primary" type="submit" disabled={loading}>{loading ? "Doğrulanıyor..." : "Kodu Doğrula"}</button>
                  <button type="button" className="auth-ghost" onClick={() => resetToCredentials()} disabled={loading}>Giriş ekranına dön</button>
                </form>
              </div>
            ) : null}

            {stage === "MFA_SETUP" ? (
              <div className="auth-flow-block">
                <div className="auth-provider-title">
                  <span className={`provider-mark provider-${currentProvider.toLowerCase()}`}>{PROVIDER_SHORT[currentProvider] || "A"}</span>
                  <div><strong>{flow.providerLabel || currentLabel}</strong><small>Google / Microsoft kurulumu veya KY Güvenlik kodu</small></div>
                </div>
                {flow.recoveryReenroll ? <div className="auth-notice"><strong>Güvenli yeniden kurulum</strong><span>Bu işlem oturum açmaz. Authenticator kaydı yenilenir ve sonrasında parola ile tekrar giriş yapılır.</span></div> : null}
                <div className="auth-setup-grid">
                  <div className="auth-qr-shell"><div className="auth-qr-code" ref={qrRef} /></div>
                  <div className="auth-setup-steps">
                    <p><span>1</span>Authenticator uygulamasını açın.</p>
                    <p><span>2</span>Hesap ekle → QR kodu tara seçin.</p>
                    <p><span>3</span>QR kodunu okutun ve oluşan 6 haneli kodu girin. Alternatif olarak KY Güvenlik uygulamasında doğrudan üretilen 6 haneli kodu da bu alana yazabilirsiniz.</p>
                    {flow.secret ? <details><summary>Manuel kurulum anahtarı</summary><code>{flow.secret}</code></details> : null}<small>KY Güvenlik kodu için önce bilgisayarda bekleyen giriş oluşturmanız gerekmez.</small>
                  </div>
                </div>
                <ErrorBox message={qrError} />
                <form className="auth-form" onSubmit={handleMfa}>
                  <label>6 haneli doğrulama kodu
                    <input className="auth-code-input" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" />
                  </label>
                  <ErrorBox message={error} />
                  <button className="auth-primary" type="submit" disabled={loading}>{loading ? "Doğrulanıyor..." : "6 Haneli Kodu Doğrula"}</button>
                  {!flow.recoveryReenroll ? <button type="button" className="auth-ghost" onClick={() => resetToCredentials()} disabled={loading}>İptal ve geri dön</button> : null}
                </form>
              </div>
            ) : null}

            {stage === "PHONE_APPROVAL_PENDING" ? (
              <div className="auth-flow-block auth-centered auth-phone-stage">
                <div className="auth-method-tabs auth-method-tabs-triple" role="tablist" aria-label="Kurumsal doğrulama yöntemleri">
                  <button type="button" className="active">Telefon Onayı<small>KY Güvenlik</small></button>
                  <button type="button" onClick={() => switchToAuthenticator("AUTHENTICATOR")} disabled={loading}>Authenticator<small>Google / Microsoft</small></button>
                  <button type="button" onClick={() => switchToAuthenticator("RECOVERY")} disabled={loading}>Hesap Kurtarma<small>Kod + güvenlik soruları</small></button>
                </div>
                <div className="auth-phone-status-head">
                  <div className="auth-phone-approval-icon" aria-hidden="true">✓</div>
                  <div>
                    <span className="auth-section-label">KY ERP TELEFON ONAYI</span>
                    <h3>{flow.pushDeliveryPending ? "Telefon onayı hazır" : flow.pushDelivered === false ? "KY Güvenlik uygulamasını açın" : "Telefonunuza bildirim gönderildi"}</h3>
                    <p>{flow.pushDeliveryPending ? "KY Güvenlik uygulamasındaki Onaylar bölümünü doğrudan açabilirsiniz. " : ""}Telefonda aşağıdaki eşleştirme numarasını seçin, ardından <strong>Onayla</strong> deyin. Cihaz güvenliği açıksa parmak izi / PIN doğrulaması istenir.</p>
                  </div>
                </div>
                {flow.matchNumber ? <div className="auth-match-number auth-match-number-compact"><span>EŞLEŞTİRME NUMARASI</span><strong>{flow.matchNumber}</strong></div> : null}
                {window.location.pathname.startsWith("/guvenlik/pro") ? (
<InlineSecurityApproval challengeId={flow.phoneApprovalId} matchNumber={flow.matchNumber}
 onApproved={() => { setPhoneStatusMessage("Telefon onayı alındı. ERP oturumu tamamlanıyor."); window.setTimeout(refreshPhoneApproval,350); }} />
) : null}
<div className="auth-wait-status">
                  <div className="auth-wait-ring"><span /></div>
                  <div><strong>Telefon yanıtı bekleniyor</strong><small>Onaylandığında bu ekran otomatik olarak devam eder.</small></div>
                </div>
                {phoneStatusMessage ? <div className="auth-notice auth-notice-compact"><strong>Telefon bağlantısı</strong><span>{phoneStatusMessage}</span></div> : null}
                <form className="auth-form auth-form-compact" onSubmit={handleSecurityLoginCode}>
                  <label>KY Güvenlik giriş kodu
                    <input className="auth-code-input" inputMode="numeric" autoComplete="off" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" aria-label="KY Güvenlik 6 haneli giriş kodu" />
                  </label>
                  <small>Telefon bildirimine alternatif olarak KY Güvenlik uygulamasındaki Giriş Kodu bölümünden üretilen kısa süreli kodu kullanabilirsiniz.</small>
                  <button className="auth-primary" type="submit" disabled={loading}>{loading ? "Doğrulanıyor..." : "KY Güvenlik Kodunu Doğrula"}</button>
                </form>
                <ErrorBox message={error} />
                <button className="auth-secondary" type="button" onClick={resendPhoneApprovalNotification} disabled={loading}>Bildirimi Yeniden Gönder</button>
                <button type="button" className="auth-ghost auth-ghost-compact" onClick={() => resetToCredentials()} disabled={loading}>Giriş ekranına dön</button>
              </div>
            ) : null}

            {stage === "MFA_REQUIRED" ? (
              <div className="auth-flow-block auth-mfa-stage">
                <div className="auth-method-tabs" role="tablist" aria-label="Doğrulama yöntemi">
                  <button type="button" className={securityMethod !== "RECOVERY" ? "active" : ""} onClick={() => setSecurityMethod("AUTHENTICATOR")}>Authenticator</button>
                  {flow.ownerRecoveryAvailable ? <button type="button" className={securityMethod === "RECOVERY" ? "active" : ""} onClick={() => setSecurityMethod("RECOVERY")}>Hesap Kurtarma</button> : null}
                </div>
                {securityMethod === "RECOVERY" && flow.ownerRecoveryAvailable ? (
                  <div className="auth-recovery-compact">
                    <span className="auth-section-label">HESAP KURTARMA</span>
                    <h3>Kimliğinizi güvenli şekilde kurtarın</h3>
                    <p>Doğrulanmış iletişim kanalınıza 6 haneli kod gönderilir. Ardından kayıtlı üç güvenlik sorunuzdan rastgele iki tanesi sorulur.</p>
                    <div className="auth-recovery-actions auth-recovery-actions-compact">
                      {flow.recoveryChannels?.email ? <button type="button" className="auth-secondary" onClick={() => handleOwnerRecovery("EMAIL")} disabled={loading}>E-posta ile devam et</button> : null}
                      {flow.recoveryChannels?.sms ? <button type="button" className="auth-secondary" onClick={() => handleOwnerRecovery("SMS")} disabled={loading}>SMS ile devam et</button> : null}
                    </div>
                    <div className="auth-notice auth-notice-compact"><strong>Güvenli kurtarma</strong><span>Bu işlem doğrudan oturum açmaz; doğrulama tamamlandıktan sonra MFA güvenliği yeniden kurulur.</span></div>
                    <ErrorBox message={error} />
                  </div>
                ) : (
                  <>
                    <div className="auth-policy-row auth-policy-row-compact">
                      <div><span className="auth-section-label">GÜVENLİ DOĞRULAMA</span><strong>{flow.policyLabel || (flow.requireBoth ? "Google + Microsoft" : "6 haneli doğrulama kodu")}</strong></div>
                      {flow.requireBoth ? <span className="auth-policy-badge">2/2 MFA</span> : <span className="auth-policy-badge">Tek alan</span>}
                    </div>
                    <div className="auth-notice auth-notice-compact"><strong>Tek doğrulama alanı</strong><span>Google Authenticator, Microsoft Authenticator veya KY Güvenlik kodunu aynı alana yazın. KY Güvenlik Sistem Kodu, kullanıcıda Authenticator kurulmamış olsa bile çalışır.</span></div>
                    {setupProviders.length ? <div className="auth-recovery-actions auth-recovery-actions-compact">
                      {setupProviders.includes("GOOGLE") ? <button type="button" className="auth-secondary" onClick={() => startProviderSetup("GOOGLE")} disabled={loading}>Google Authenticator Kur</button> : null}
                      {setupProviders.includes("MICROSOFT") ? <button type="button" className="auth-secondary" onClick={() => startProviderSetup("MICROSOFT")} disabled={loading}>Microsoft Authenticator Kur</button> : null}
                    </div> : null}
                    {flow.requireBoth ? <div className="auth-progress-note auth-notice-compact"><strong>{verifiedProviders.length}/2 doğrulama tamamlandı</strong><span>{verifiedProviders.length ? verifiedProviders.map((item) => PROVIDER_LABELS[item]).join(", ") + " tamamlandı. Kalan doğrulamaya devam edin." : "Google veya Microsoft Authenticator kodlarından biriyle başlayın."}</span></div> : null}
                    <form className="auth-form auth-form-compact" onSubmit={handleMfa}>
                      <label>6 haneli doğrulama kodu<input className="auth-code-input" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" /></label>
                      {resetProvider ? <div className="auth-notice auth-notice-compact"><strong>{PROVIDER_LABELS[resetProvider]} yeniden kurulacak</strong><span>Kimliğinizi önce {currentLabel} koduyla doğrulayın.</span></div> : null}
                      <ErrorBox message={error} />
                      <button className="auth-primary" type="submit" disabled={loading}>{loading ? "Doğrulanıyor..." : resetProvider ? "Doğrula ve Yeniden Kur" : "Kodu Doğrula"}</button>
                    </form>
                  </>
                )}
                <button type="button" className="auth-ghost auth-ghost-compact" onClick={() => resetToCredentials()} disabled={loading}>Giriş ekranına dön</button>
              </div>
            ) : null}

            {stage === "OWNER_RECOVERY_VERIFY" ? (
              <div className="auth-flow-block">
                <div className="auth-notice auth-owner-notice"><strong>Uygulama sahibi özel güvenlik doğrulaması</strong><span><b>{flow.maskedDestination}</b> kanalındaki iletişim doğrulamasını ve aşağıdaki iki özel güvenlik sorusunu birlikte tamamlayın.</span></div>
                <form className="auth-form" onSubmit={handleOwnerRecoveryVerify}>
                  <label>İletişim doğrulama kodu
                    <input className="auth-code-input" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={recoveryOtp} onChange={(event) => setRecoveryOtp(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" />
                  </label>
                  {(flow.questions || []).slice(0, 2).map((question, index) => (
                    <label key={question.id || index}>{question.question}
                      <input type="password" autoComplete="off" value={recoveryAnswers[index] || ""} onChange={(event) => setRecoveryAnswers((previous) => previous.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} placeholder="Cevabınız" />
                    </label>
                  ))}
                  <ErrorBox message={error} />
                  <button className="auth-primary" type="submit" disabled={loading}>{loading ? "Doğrulanıyor..." : "Özel Güvenliği Doğrula"}</button>
                  <button type="button" className="auth-ghost" onClick={() => resetToCredentials()} disabled={loading}>İptal</button>
                </form>
              </div>
            ) : null}

            {stage === "APPROVAL_PENDING" ? (
              <div className="auth-flow-block auth-centered">
                <div className="auth-wait-ring"><span /></div>
                <h3>Yönetici onayı bekleniyor</h3>
                <p>Kimlik doğrulaması tamamlandı. Yeni cihaz girişi güvenlik nedeniyle yönetici tarafından onaylanmalıdır.</p>
                <ErrorBox message={error} />
                <button className="auth-primary" type="button" onClick={refreshApproval} disabled={loading}>Şimdi Kontrol Et</button>
                <button type="button" className="auth-ghost" onClick={() => resetToCredentials()} disabled={loading}>Geri dön</button>
              </div>
            ) : null}

            {stage === "RECOVERY_COMPLETE" ? (
              <div className="auth-flow-block auth-centered">
                <div className="auth-success-mark">✓</div>
                <h3>Güvenlik kurulumu tamamlandı</h3>
                <p>{flow.message || "Authenticator güvenliği yeniden kuruldu."}</p>
                <button className="auth-primary" type="button" onClick={() => resetToCredentials()}>Yeniden Giriş Yap</button>
              </div>
            ) : null}

            {stage === "AUTHENTICATED" ? (
              <div className="auth-flow-block auth-centered">
                <div className="auth-success-mark">✓</div>
                <h3>Giriş başarılı</h3>
                <p>Güvenli oturum oluşturuldu. KY ERP açılıyor...</p>
              </div>
            ) : null}

            {![
              "CREDENTIALS", "MFA_LEGACY_REQUIRED", "MFA_SETUP", "MFA_REQUIRED", "PHONE_APPROVAL_PENDING",
              "OWNER_RECOVERY_VERIFY", "APPROVAL_PENDING", "RECOVERY_COMPLETE", "AUTHENTICATED",
            ].includes(stage) ? (
              <div className="auth-flow-block">
                <ErrorBox message={error || "Giriş akışında bilinmeyen bir durum oluştu. Yeniden giriş yapın."} />
                <button className="auth-primary" type="button" onClick={() => resetToCredentials()}>Girişe Dön</button>
              </div>
            ) : null}

            </div>

            <div className="auth-card-footer">
              <span className="auth-dot" />
              <span>Şifre, Turnstile, telefon onayı, MFA ve oturum politikaları sunucu tarafından doğrulanır.</span>
            </div>
          </div>
        </section>
      </section>
      <footer className="auth-page-footer">
        <span>© 2026 KY ERP. Tüm hakları saklıdır.</span>
        <span>Güvenli · Güçlü · Kurumsal</span>
      </footer>
    </main>
  );
}
