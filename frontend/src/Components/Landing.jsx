import { useEffect, useRef, useState } from "react";
import { api, googleStartUrl } from "../api";
import { LuMapPin, LuTimer, LuShieldCheck, LuGlobe, LuArrowRight, LuLogOut, LuMenu } from "react-icons/lu";
import { Logo, ThemeBtn, LangSeg } from "./ui";
import { strings } from "../strings";

function LandingAccess({ auth, onSignOut, onSession, go, notice, s, next }) {
  const [view, setView] = useState(() => {
    /* The citizen header links "Official sign-in" straight to the staff tab. */
    try {
      return new URLSearchParams(window.location.search).get("staff") === "1" ? "staff" : "signin";
    } catch {
      return "signin";
    }
  });
  const [providers, setProviders] = useState(null);
  const [stage, setStage] = useState("form");
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [usernameState, setUsernameState] = useState("idle");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [terms, setTerms] = useState(false);
  const [code, setCode] = useState("");
  const [noticeText, setNoticeText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const clearField = (key) => setFieldErrors((current) => (current[key] ? { ...current, [key]: undefined } : current));
  useEffect(() => { api("/auth/providers").then(setProviders).catch(() => setProviders(null)); }, []);

  const googleOn = !!(providers && providers.google && providers.google.enabled);
  const address = email.trim();
  const validEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address);

  /* Live uniqueness check on the sign-up form. Debounced, and it only ever reports
     what the server said about the exact text in the field. */
  useEffect(() => {
    if (view !== "signup" || stage !== "form") return undefined;
    const value = username.trim();
    if (!value) { setUsernameState("idle"); return undefined; }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,23}$/.test(value)) { setUsernameState("format"); return undefined; }
    setUsernameState("checking");
    const timer = setTimeout(() => {
      api(`/auth/username-available?username=${encodeURIComponent(value)}`)
        .then((r) => setUsernameState(r && r.available ? "free" : "taken"))
        .catch(() => setUsernameState("idle"));
    }, 400);
    return () => clearTimeout(timer);
  }, [username, view, stage]);

  const goTo = (next) => {
    setView(next); setStage("form"); setCode(""); setNoticeText(""); setError(""); setFieldErrors({});
    if (next === "signup") setPassword("");
  };
  const fail = (e) => {
    const reason = e && e.data && e.data.code;
    if (reason === "no_account") setError(s.noAccount);
    else if (reason === "account_exists") setError(s.accountExists);
    else setError(e.message);
  };
  const sendCode = async (body) => {
    const sent = await api("/auth/email/otp/request", { method: "POST", body });
    setStage("code"); setCode("");
    setNoticeText(`${address} · ${Math.max(1, Math.round((sent.expiresInSec || 600) / 60))} min`);
  };

  const submitSignup = async (event) => {
    event.preventDefault();
    const next = {};
    if (first.trim().length < 1) next.first = s.enterFirstName;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,23}$/.test(username.trim())) next.username = s.usernameFormat;
    else if (usernameState === "taken") next.username = s.usernameTaken;
    if (!validEmail) next.email = s.enterEmailCode;
    if (password.length < 12 || password.length > 128) next.password = s.choosePassword;
    if (!terms) next.terms = s.acceptTerms;
    setFieldErrors(next);
    if (Object.keys(next).length) return;
    setError(""); setBusy(true);
    try {
      await sendCode({ email: address, mode: "signup", username: username.trim(), firstName: first.trim(), lastName: last.trim(), password });
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const submitSignin = async (event) => {
    event.preventDefault();
    const next = {};
    if (!identifier.trim()) next.identifier = s.enterUsername;
    if (!password) next.password = s.enterPassword;
    setFieldErrors(next);
    if (Object.keys(next).length) return;
    setError(""); setBusy(true);
    try {
      const session = await api("/login", { method: "POST", body: { username: identifier.trim(), password } });
      await onSession(session);
    } catch (e) {
      if (e && e.data && e.data.staffCodeRequired) setError(s.staffSignInRequired);
      else setError(e.message);
    } finally { setBusy(false); }
  };
  const submitStaff = async (event) => {
    event.preventDefault();
    const next = {};
    if (!validEmail) next.email = s.enterStaff;
    if (!password) next.password = s.enterStaff;
    setFieldErrors(next);
    if (Object.keys(next).length) return;
    setError(""); setBusy(true);
    try {
      const sent = await api("/auth/staff/start", { method: "POST", body: { email: address, password } });
      setStage("code"); setCode("");
      setNoticeText(`${sent.email} · ${Math.max(1, Math.round((sent.expiresInSec || 600) / 60))} min`);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const submitCode = async (event) => {
    event.preventDefault();
    setError(""); setBusy(true);
    try {
      const body = view === "staff" ? { email: address, code } : { email: address, code, mode: view };
      const session = await api(view === "staff" ? "/auth/staff/verify" : "/auth/email/otp/verify", { method: "POST", body });
      await onSession(session);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  if (auth) {
    const official = auth.role !== "public";
    return (
      <aside className="landing-access signed-in-card">
        <span className="access-kicker"><LuShieldCheck /> {s.sessionActive}</span>
        <h2>{official ? s.officialDashboard : s.welcome}</h2>
        <p>{s.signedInAs} <b>{auth.name || auth.email}</b></p>
        <button className="btn primary access-submit" onClick={() => go(official ? "overview" : "mine")}>
          {official ? s.openDashboard : s.openComplaints} <LuArrowRight />
        </button>
        {!official && <button className="btn access-submit" onClick={() => go("report")}>{s.reportAnIssue}</button>}
        <button className="access-signout" onClick={onSignOut}><LuLogOut /> {s.signOut}</button>
      </aside>
    );
  }

  const providersRow = googleOn && (
    <>
      <div className="access-providers">
        <button type="button" className="btn provider" onClick={() => { window.location.href = googleStartUrl(window.location.href.split("#")[0]); }}>
          <LuGlobe /> {s.continueGoogle}
        </button>
      </div>
      <div className="access-divider"><span>{s.or}</span></div>
    </>
  );

  const codeForm = (
    <form className="access-form" onSubmit={submitCode}>
      <p className="muted">{s.codeSentTo} <b>{address}</b></p>
      <label htmlFor="access-code">{s.verificationCode}</label>
      <input id="access-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
        onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} placeholder="123456" />
      {noticeText && <small>{noticeText}</small>}
      {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
      <button disabled={busy || code.length !== 6} className="btn primary access-submit" type="submit">
        {busy ? s.checkingCode : view === "signup" ? s.verifyCreate : view === "staff" ? s.verifySignIn : s.signIn} <LuArrowRight />
      </button>
      <button type="button" className="access-signout" onClick={() => { setStage("form"); setError(""); setNoticeText(""); }}>
        {view === "staff" ? s.startAgain : s.useOtherEmail}
      </button>
    </form>
  );

  if (view === "signup") {
    return (
      <aside className="landing-access">
        <span className="access-kicker"><LuShieldCheck /> {s.accessKicker}</span>
        <h2>{s.createTitle}</h2>
        {stage === "code" ? codeForm : (
          <form className="access-form" onSubmit={submitSignup}>
            <div className="access-row">
              <div>
                <label htmlFor="access-first">{s.firstName}</label>
                <input id="access-first" autoComplete="given-name" aria-invalid={fieldErrors.first ? true : undefined} value={first} onChange={(event) => { clearField("first"); setFirst(event.target.value); }} placeholder={s.firstName} />
                {fieldErrors.first && <small className="field-error" role="alert">{fieldErrors.first}</small>}
              </div>
              <div>
                <label htmlFor="access-last">{s.lastName}</label>
                <input id="access-last" autoComplete="family-name" value={last} onChange={(event) => setLast(event.target.value)} placeholder={s.lastName} />
              </div>
            </div>
            <label htmlFor="access-username">{s.username}</label>
            <input id="access-username" autoComplete="username" maxLength={24} value={username}
              aria-invalid={fieldErrors.username ? true : undefined}
              aria-describedby={fieldErrors.username ? "err-access-username" : "hint-access-username"}
              onChange={(event) => { clearField("username"); setUsername(event.target.value); }} placeholder={s.username} />
            {fieldErrors.username
              ? <small className="field-error" id="err-access-username" role="alert">{fieldErrors.username}</small>
              : <small className="field-hint" id="hint-access-username" aria-live="polite">{
                  usernameState === "checking" ? s.usernameChecking
                  : usernameState === "free" ? s.usernameFree
                  : usernameState === "taken" ? s.usernameTaken
                  : usernameState === "format" ? s.usernameFormat
                  : s.usernameHint}</small>}
            <label htmlFor="access-email">{s.email}</label>
            <input id="access-email" type="email" autoComplete="email" aria-invalid={fieldErrors.email ? true : undefined} aria-describedby={fieldErrors.email ? "err-access-email" : undefined} value={email} onChange={(event) => { clearField("email"); setEmail(event.target.value); }} placeholder="you@example.com" />
          {fieldErrors.email && <small className="field-error" id="err-access-email" role="alert">{fieldErrors.email}</small>}
            <label htmlFor="access-password">{s.password}</label>
            <div className="access-password">
              <input id="access-password" type={showPassword ? "text" : "password"} autoComplete="new-password" maxLength={128} value={password} aria-invalid={fieldErrors.password ? true : undefined} aria-describedby={fieldErrors.password ? "err-access-password" : undefined}
                onChange={(event) => { clearField("password"); setPassword(event.target.value); }} placeholder={s.passwordHint} />
              <button type="button" className="access-eye" aria-label={showPassword ? s.hide : s.show} onClick={() => setShowPassword((v) => !v)}>
                {showPassword ? s.hide : s.show}
              </button>
            </div>
            <label className="access-terms">
              <input type="checkbox" checked={terms} aria-invalid={fieldErrors.terms ? true : undefined} onChange={(event) => { clearField("terms"); setTerms(event.target.checked); }} />
              <span>{s.terms}</span>
            </label>
            {fieldErrors.terms && <small className="field-error" role="alert">{fieldErrors.terms}</small>}
            {fieldErrors.password && <small className="field-error" id="err-access-password" role="alert">{fieldErrors.password}</small>}
            {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
            <button disabled={busy} className="btn primary access-submit" type="submit">
              {busy ? s.sendingCode : s.createAccount} <LuArrowRight />
            </button>
            <small>{s.codeNote}</small>
          </form>
        )}
        <p className="access-switch">{s.haveAccount} <button type="button" className="linklike" onClick={() => goTo("signin")}>{s.signIn}</button></p>
        <p className="access-switch"><button type="button" className="linklike" onClick={() => goTo("staff")}>{s.staffSignIn}</button></p>
      </aside>
    );
  }

  if (view === "staff") {
    return (
      <aside className="landing-access">
        <span className="access-kicker"><LuShieldCheck /> {s.staffTitle}</span>
        <h2>{s.staffTitle}</h2>
        {stage === "code" ? codeForm : (
          <form className="access-form" onSubmit={submitStaff}>
            <p className="muted">{s.staffLead}</p>
            <label htmlFor="access-email">{s.staffEmail}</label>
            <input id="access-email" type="email" autoComplete="username" aria-invalid={fieldErrors.email ? true : undefined} aria-describedby={fieldErrors.email ? "err-access-email" : undefined} value={email} onChange={(event) => { clearField("email"); setEmail(event.target.value); }} placeholder="you@example.com" />
            {fieldErrors.email && <small className="field-error" id="err-access-email" role="alert">{fieldErrors.email}</small>}
            <label htmlFor="access-password">{s.password}</label>
            <div className="access-password">
              <input id="access-password" type={showPassword ? "text" : "password"} autoComplete="current-password" maxLength={200} value={password} aria-invalid={fieldErrors.password ? true : undefined} aria-describedby={fieldErrors.password ? "err-access-password" : undefined}
                onChange={(event) => { clearField("password"); setPassword(event.target.value); }} placeholder={s.password} />
              <button type="button" className="access-eye" aria-label={showPassword ? s.hide : s.show} onClick={() => setShowPassword((v) => !v)}>
                {showPassword ? s.hide : s.show}
              </button>
            </div>
            {fieldErrors.password && <small className="field-error" id="err-access-password" role="alert">{fieldErrors.password}</small>}
            {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
            <button disabled={busy} className="btn primary access-submit" type="submit">
              {busy ? s.checking : s.continue} <LuArrowRight />
            </button>
          </form>
        )}
        <p className="access-switch">{s.notStaff} <button type="button" className="linklike" onClick={() => goTo("signin")}>{s.citizenSignIn}</button></p>
      </aside>
    );
  }

  return (
    <aside className="landing-access">
      <span className="access-kicker"><LuShieldCheck /> {s.accessKicker}</span>
      {providersRow}
      <h2>{s.signIn}</h2>
      {stage === "code" ? codeForm : (
        <form className="access-form" onSubmit={submitSignin}>
          {next === "report" && <p className="access-intent" role="status">{s.signInToReport}</p>}
          <p className="muted">{s.signInPasswordLead}</p>
          <label htmlFor="access-identifier">{s.username}</label>
          <input id="access-identifier" autoComplete="username" aria-invalid={fieldErrors.identifier ? true : undefined} aria-describedby={fieldErrors.identifier ? "err-access-identifier" : undefined} value={identifier} onChange={(event) => { clearField("identifier"); setIdentifier(event.target.value); }} placeholder={s.username} />
          {fieldErrors.identifier && <small className="field-error" id="err-access-identifier" role="alert">{fieldErrors.identifier}</small>}
          <label htmlFor="access-password">{s.password}</label>
          <div className="access-password">
            <input id="access-password" type={showPassword ? "text" : "password"} autoComplete="current-password" maxLength={128} value={password}
              aria-invalid={fieldErrors.password ? true : undefined} aria-describedby={fieldErrors.password ? "err-access-password" : undefined}
              onChange={(event) => { clearField("password"); setPassword(event.target.value); }} placeholder={s.password} />
            <button type="button" className="access-eye" aria-label={showPassword ? s.hide : s.show} onClick={() => setShowPassword((v) => !v)}>
              {showPassword ? s.hide : s.show}
            </button>
          </div>
          {fieldErrors.password && <small className="field-error" id="err-access-password" role="alert">{fieldErrors.password}</small>}
          {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
          <button disabled={busy} className="btn primary access-submit" type="submit">
            {busy ? s.checking : s.signIn} <LuArrowRight />
          </button>
        </form>
      )}
      <p className="access-switch">{s.newHere} <button type="button" className="linklike" onClick={() => goTo("signup")}>{s.createAccountLink}</button></p>
      <p className="access-switch"><button type="button" className="linklike" onClick={() => goTo("staff")}>{s.staffSignIn}</button></p>
    </aside>
  );
}

export default function Landing({ go, theme, toggle, lang, toggleLang, auth, onSignOut, onSession, notice, next }) {
  const s = strings(lang);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtn = useRef(null);
  const menuPanel = useRef(null);
  const closeMenu = () => { setMenuOpen(false); if (menuBtn.current) menuBtn.current.focus(); };
  useEffect(() => {
    if (!menuOpen) return undefined;
    const panel = menuPanel.current;
    const first = panel && panel.querySelector("a, button");
    if (first) first.focus();
    const onKey = (event) => { if (event.key === "Escape") { event.preventDefault(); closeMenu(); } };
    const onPointer = (event) => {
      if (panel && panel.contains(event.target)) return;
      if (menuBtn.current && menuBtn.current.contains(event.target)) return;
      setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onPointer); };
  }, [menuOpen]);
  const portals = [
    [s.citizen, "report"],
    [s.official, auth?.role === "public" ? "landing" : "overview"],
    [s.public, "public"],
  ];
  return (
    <div className="landing">
      <div className="wrap">
        <header className="landing-top">
          <Logo sub={s.eyebrow} />
          <nav className="landing-nav landing-row-links" aria-label="Portals">
            {portals.map(([label, to]) => (
              <button key={label} type="button" className="nav-link" onClick={() => go(to)}>{label}</button>
            ))}
          </nav>
          <div className="landing-actions">
            <LangSeg lang={lang} toggle={toggleLang} className="lang-row" />
            <ThemeBtn theme={theme} toggle={toggle} />
            <button className="btn primary" aria-label={s.reportIssue} onClick={() => go("report")}><span className="btn-long">{s.reportIssue}</span><span className="btn-short">{s.reportShort}</span></button>
            <div className="menu-wrap">
              <button type="button" className="menu-btn" ref={menuBtn} aria-expanded={menuOpen} aria-controls="landing-menu"
                onClick={() => setMenuOpen((open) => !open)}>
                <LuMenu size={18} aria-hidden="true" /><span>{s.menu}</span>
              </button>
              {menuOpen && (
                <div className="menu-panel" id="landing-menu" ref={menuPanel}>
                  <nav aria-label="Portals">
                    {portals.map(([label, to]) => (
                      <button key={label} type="button" onClick={() => { closeMenu(); go(to); }}>{label}</button>
                    ))}
                  </nav>
                  <div className="menu-group">
                    <span className="menu-cap">{s.language}</span>
                    <LangSeg lang={lang} toggle={toggleLang} />
                  </div>
                  <div className="menu-group">
                    <span className="menu-cap">{s.forOfficials}</span>
                    <Link to="/?staff=1" onClick={() => closeMenu()}>{s.officialSignIn}</Link>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
        <div className="landing-content">
          <div className="landing-hero">
            <div className="landing-intro">
              <div className="eyebrow">{s.eyebrow}</div>
              <h1>{s.heroA}<br />{s.heroB}<em>{s.heroEm}</em></h1>
              <p className="lead">{s.lead}</p>
              <div className="chips">
                <span><LuMapPin /> {s.chipGps}</span>
                <span><LuTimer /> {s.chipDeadline}</span>
                <span><LuShieldCheck /> {s.chipEscalation}</span>
              </div>
            </div>
            <LandingAccess notice={notice} next={next} auth={auth} onSignOut={onSignOut} onSession={onSession} go={go} s={s} />
          </div>
        </div>
        <div className="landing-tagline">{s.tagline}</div>
        <p className="project-note">{s.projectNote}</p>
      </div>
    </div>
  );
}
