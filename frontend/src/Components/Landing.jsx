import { useEffect, useState } from "react";
import { api, googleStartUrl } from "../api";
import { LuMapPin, LuTimer, LuShieldCheck, LuUser, LuBuilding2, LuGlobe, LuArrowRight, LuLogOut } from "react-icons/lu";
import { Logo, ThemeBtn } from "./ui";

function LandingAccess({ auth, onSignOut, onSession, go, notice }) {
  const [view, setView] = useState("signin");
  const [providers, setProviders] = useState(null);
  const [stage, setStage] = useState("form");
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [terms, setTerms] = useState(false);
  const [code, setCode] = useState("");
  const [noticeText, setNoticeText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api("/auth/providers").then(setProviders).catch(() => setProviders(null)); }, []);

  const googleOn = !!(providers && providers.google && providers.google.enabled);
  const address = email.trim();
  const validEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address);

  const goTo = (next) => {
    setView(next); setStage("form"); setCode(""); setNoticeText(""); setError("");
    if (next === "signup") setPassword("");
  };
  const fail = (e) => {
    const reason = e && e.data && e.data.code;
    if (reason === "no_account") setError("No account uses this email yet. Use Create an account.");
    else if (reason === "account_exists") setError("This email already has an account. Sign in instead.");
    else setError(e.message);
  };
  const sendCode = async (body) => {
    const sent = await api("/auth/email/otp/request", { method: "POST", body });
    setStage("code"); setCode("");
    setNoticeText(`Code sent to ${address}. It expires in ${Math.max(1, Math.round((sent.expiresInSec || 600) / 60))} minutes.`);
  };

  const submitSignup = async (event) => {
    event.preventDefault();
    if (first.trim().length < 1) return setError("Enter your first name.");
    if (!validEmail) return setError("Enter the email address to send the code to.");
    if (password.length < 12 || password.length > 128) return setError("Choose a password of 12 to 128 characters.");
    if (!terms) return setError("Accept the terms to create an account.");
    setError(""); setBusy(true);
    try { await sendCode({ email: address, mode: "signup", name: `${first.trim()} ${last.trim()}`.trim(), password }); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  const submitSignin = async (event) => {
    event.preventDefault();
    if (!validEmail) return setError("Enter the email address on your account.");
    setError(""); setBusy(true);
    try { await sendCode({ email: address, mode: "signin" }); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  const submitStaff = async (event) => {
    event.preventDefault();
    if (!validEmail || !password) return setError("Enter your staff email and password.");
    setError(""); setBusy(true);
    try {
      const sent = await api("/auth/staff/start", { method: "POST", body: { email: address, password } });
      setStage("code"); setCode("");
      setNoticeText(`Staff account: code sent to ${sent.email}. It expires in ${Math.max(1, Math.round((sent.expiresInSec || 600) / 60))} minutes.`);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const submitCode = async (event) => {
    event.preventDefault();
    setError(""); setBusy(true);
    try {
      const body = view === "staff" ? { email: address, code } : { email: address, code, mode: view };
      if (view === "signup") body.name = `${first.trim()} ${last.trim()}`.trim();
      const session = await api(view === "staff" ? "/auth/staff/verify" : "/auth/email/otp/verify", { method: "POST", body });
      await onSession(session);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  if (auth) {
    const official = auth.role !== "public";
    return (
      <aside className="landing-access signed-in-card">
        <span className="access-kicker"><LuShieldCheck /> Session active</span>
        <h2>{official ? "Official dashboard" : "Welcome to CivicSync"}</h2>
        <p>Signed in as <b>{auth.name || auth.email}</b></p>
        <button className="btn primary access-submit" onClick={() => go(official ? "overview" : "mine")}>
          {official ? "Open official dashboard" : "Open my complaints"} <LuArrowRight />
        </button>
        {!official && <button className="btn access-submit" onClick={() => go("report")}>Report an issue</button>}
        <button className="access-signout" onClick={onSignOut}><LuLogOut /> Sign out</button>
      </aside>
    );
  }

  const providersRow = googleOn && (
    <>
      <div className="access-providers">
        <button type="button" className="btn provider" onClick={() => { window.location.href = googleStartUrl(window.location.href.split("#")[0]); }}>
          <LuGlobe /> Continue with Google
        </button>
      </div>
      <div className="access-divider"><span>Or</span></div>
    </>
  );

  const codeForm = (
    <form className="access-form" onSubmit={submitCode}>
      <p className="muted">Enter the 6-digit code we sent to <b>{address}</b>.</p>
      <label htmlFor="access-code">Verification code</label>
      <input id="access-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
        onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} placeholder="123456" />
      {noticeText && <small>{noticeText}</small>}
      {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
      <button disabled={busy || code.length !== 6} className="btn primary access-submit" type="submit">
        {busy ? "Checking code..." : view === "signup" ? "Verify and create account" : view === "staff" ? "Verify and sign in" : "Sign in"} <LuArrowRight />
      </button>
      <button type="button" className="access-signout" onClick={() => { setStage("form"); setError(""); setNoticeText(""); }}>
        {view === "staff" ? "Start again" : "Use a different email"}
      </button>
    </form>
  );

  if (view === "signup") {
    return (
      <aside className="landing-access">
        <span className="access-kicker"><LuShieldCheck /> CivicSync access</span>
        {providersRow}
        <h2>Create your account</h2>
        {stage === "code" ? codeForm : (
          <form className="access-form" onSubmit={submitSignup}>
            <div className="access-row">
              <div>
                <label htmlFor="access-first">First name</label>
                <input id="access-first" autoComplete="given-name" value={first} onChange={(event) => setFirst(event.target.value)} placeholder="First name" />
              </div>
              <div>
                <label htmlFor="access-last">Last name</label>
                <input id="access-last" autoComplete="family-name" value={last} onChange={(event) => setLast(event.target.value)} placeholder="Last name" />
              </div>
            </div>
            <label htmlFor="access-email">Email</label>
            <input id="access-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
            <label htmlFor="access-password">Password</label>
            <div className="access-password">
              <input id="access-password" type={showPassword ? "text" : "password"} autoComplete="new-password" maxLength={128} value={password}
                onChange={(event) => setPassword(event.target.value)} placeholder="At least 12 characters" />
              <button type="button" className="access-eye" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((v) => !v)}>
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
            <label className="access-terms">
              <input type="checkbox" checked={terms} onChange={(event) => setTerms(event.target.checked)} />
              <span>I agree to the terms of use and to CivicSync processing this report.</span>
            </label>
            {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
            <button disabled={busy} className="btn primary access-submit" type="submit">
              {busy ? "Sending code..." : "Create account"} <LuArrowRight />
            </button>
            <small>We email a 6-digit code and activate the account once you enter it.</small>
          </form>
        )}
        <p className="access-switch">Already have an account? <button type="button" className="linklike" onClick={() => goTo("signin")}>Sign in</button></p>
        <p className="access-switch"><button type="button" className="linklike" onClick={() => goTo("staff")}>Staff sign-in</button></p>
      </aside>
    );
  }

  if (view === "staff") {
    return (
      <aside className="landing-access">
        <span className="access-kicker"><LuShieldCheck /> Staff access</span>
        <h2>Staff sign-in</h2>
        {stage === "code" ? codeForm : (
          <form className="access-form" onSubmit={submitStaff}>
            <p className="muted">Staff accounts sign in with the account email, the password an administrator set, and a code emailed to that address.</p>
            <label htmlFor="access-email">Staff email</label>
            <input id="access-email" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
            <label htmlFor="access-password">Password</label>
            <div className="access-password">
              <input id="access-password" type={showPassword ? "text" : "password"} autoComplete="current-password" maxLength={200} value={password}
                onChange={(event) => setPassword(event.target.value)} placeholder="Your password" />
              <button type="button" className="access-eye" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((v) => !v)}>
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
            {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
            <button disabled={busy} className="btn primary access-submit" type="submit">
              {busy ? "Checking..." : "Continue"} <LuArrowRight />
            </button>
          </form>
        )}
        <p className="access-switch">Not staff? <button type="button" className="linklike" onClick={() => goTo("signin")}>Citizen sign-in</button></p>
      </aside>
    );
  }

  return (
    <aside className="landing-access">
      <span className="access-kicker"><LuShieldCheck /> CivicSync access</span>
      {providersRow}
      <h2>Sign in</h2>
      {stage === "code" ? codeForm : (
        <form className="access-form" onSubmit={submitSignin}>
          <p className="muted">Enter the email on your account and we send a 6-digit code.</p>
          <label htmlFor="access-email">Email</label>
          <input id="access-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
          {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
          <button disabled={busy} className="btn primary access-submit" type="submit">
            {busy ? "Sending code..." : "Continue with email"} <LuArrowRight />
          </button>
        </form>
      )}
      <p className="access-switch">New to CivicSync? <button type="button" className="linklike" onClick={() => goTo("signup")}>Create an account</button></p>
      <p className="access-switch"><button type="button" className="linklike" onClick={() => goTo("staff")}>Staff sign-in</button></p>
    </aside>
  );
}

export default function Landing({ go, theme, toggle, auth, onAuth, onSignOut, onSession, notice }) {
  const cards = [
    [LuUser, "Citizen Portal", "Report an issue in seconds, track it live, and watch missed deadlines climb to higher authority.", "report"],
    [LuBuilding2, auth?.role === "public" ? "Staff dashboard (staff sign-in required)" : "Official Dashboard", auth?.role === "public" ? "You are signed in as a citizen. Sign out above and sign in with a staff account to use this dashboard." : "Assigned complaints, deadlines, internal escalations and repair review. Staff sign-in required.", auth?.role === "public" ? "landing" : "overview"],
    [LuGlobe, "Public Dashboard", "Open city statistics, department performance and a public complaint feed. Transparency for everyone.", "public"],
  ];
  return (
    <div className="landing">
      <div className="wrap">
        <div className="landing-top">
          <Logo sub="Civic Issue Escalation" />
          <div style={{ display: "flex", gap: 12 }}>
            <ThemeBtn theme={theme} toggle={toggle} />
            <button className="btn soft" style={{ border: "1px solid #f1c0ac" }} onClick={() => go("report")}>Report an Issue</button>
          </div>
        </div>
        <div className="landing-content">
          <div className="landing-hero">
            <div className="landing-intro">
              <div className="eyebrow" style={{ color: "var(--accent)", letterSpacing: "0.2em" }}>Civic Issue Escalation System</div>
              <h1>Your neighbourhood.<br />Your voice, <em>followed through.</em></h1>
              <p className="lead">
                Report civic issues, track response deadlines and review repair evidence from one place.
              </p>
              <div className="chips">
                <span><LuMapPin /> Optional GPS</span>
                <span><LuTimer /> Deadline tracking</span>
                <span><LuShieldCheck /> Escalation tracking</span>
              </div>
            </div>
            <LandingAccess notice={notice} auth={auth} onAuth={onAuth} onSignOut={onSignOut} onSession={onSession} go={go} />
          </div>

          <div className="portal-grid">
            {cards.map(([I, t, d, to]) => (
              <button key={t} className="card portal" onClick={() => go(to)}>
                <div className="ic"><I /></div>
                <h3>{t}</h3>
                <p>{d}</p>
                <span className="open">Open <LuArrowRight /></span>
              </button>
            ))}
          </div>
        </div>
        <div className="landing-tagline">CivicSync: Stay connected. Stay impactful.</div>
      </div>
    </div>
  );
}