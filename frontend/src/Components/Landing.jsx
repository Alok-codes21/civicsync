import DemoNotice from "./demo-notice";
import { useEffect, useState } from "react";
import { api, googleStartUrl } from "../api";
import { LuMapPin, LuTimer, LuShieldCheck, LuUser, LuBuilding2, LuGlobe, LuArrowRight, LuLogOut } from "react-icons/lu";
import { Logo, ThemeBtn } from "./ui";

function LandingAccess({ auth, onAuth, onSignOut, onSession, go, notice }) {

  const [mode, setMode] = useState("signin");
  const [providers, setProviders] = useState(null);
  const [otpStage, setOtpStage] = useState("none");
  const [otpEmail, setOtpEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpName, setOtpName] = useState("");
  const [otpNotice, setOtpNotice] = useState("");
  const [otpBusy, setOtpBusy] = useState(false);
  const [name, setName] = useState("");
  const [email, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api("/auth/providers").then(setProviders).catch(() => setProviders(null)); }, []);

  const googleOn = !!(providers && providers.google && providers.google.enabled);
  const otpOn = !!(providers && providers.emailOtp && providers.emailOtp.enabled);
  const otpOpen = otpOn && otpStage !== "none";

  const switchMode = (next) => {
    setMode(next); setError(""); setOtpStage("none"); setOtpCode(""); setOtpNotice("");
  };
  const closeOtp = () => {
    setOtpStage("none"); setOtpCode(""); setOtpNotice(""); setError("");
  };
  const requestCode = async () => {
    const address = otpEmail.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) {
      setError("Enter the email address to send the code to.");
      return;
    }
    if (mode === "signup" && otpName.trim().length < 2) {
      setError("Enter your name to create a profile.");
      return;
    }
    setError(""); setOtpBusy(true);
    try {
      const d = await api("/auth/email/otp/request", { method: "POST", body: { email: address } });
      setOtpStage("code");
      setOtpNotice(`Code sent to ${address}. It expires in ${Math.max(1, Math.round((d.expiresInSec || 600) / 60))} minutes.`);
    } catch (e) { setError(e.message); } finally { setOtpBusy(false); }
  };
  const verifyCode = async () => {
    setError(""); setOtpBusy(true);
    try {
      const body = { email: otpEmail.trim(), code: otpCode };
      if (mode === "signup" && otpName.trim()) body.name = otpName.trim();
      const d = await api("/auth/email/otp/verify", { method: "POST", body });
      onSession(d);
    } catch (e) { setError(e.message); } finally { setOtpBusy(false); }
  };
  const submit = async (event) => {
    event.preventDefault();
    if (mode === "signup" && name.trim().length < 2) {
      setError("Enter your name to create a profile.");
      return;
    }
    if (mode === "signup" && !/^[a-z0-9_-]{3,60}$/i.test(email.trim())) {
      setError("Use 3-60 letters, numbers, underscores or hyphens for your username, not an email address.");
      return;
    }
    setError("");
    if (password.length < (mode === "signup" ? 12 : 1) || password.length > 128) {
      setError("Signup password must be 12-128 characters.");
      return;
    }
    setBusy(true);
    try { await onAuth({ signup: mode === "signup", name: name.trim(), username: email.trim(), password }); } finally { setBusy(false); }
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

  const heading = otpOpen
    ? (mode === "signup" ? "Create your account with a code" : "Sign in with a code")
    : (mode === "signin" ? "Sign in to continue" : "Create your profile");

  return (
    <aside className="landing-access">
      <span className="access-kicker"><LuShieldCheck /> CivicSync access</span>
      <h2>{heading}</h2>
      <p className="access-intro">Choose your portal. Public dashboard reports can also be viewed without signing in.</p>
      {!otpOpen && (
        <div className="access-tabs" role="group" aria-label="Account action">
          <button type="button" className={mode === "signin" ? "selected" : ""} onClick={() => switchMode("signin")}>Sign in</button>
          <button type="button" className={mode === "signup" ? "selected" : ""} onClick={() => switchMode("signup")}>Sign up</button>
        </div>
      )}
      {otpOpen ? (
        <div className="access-form">
          <p className="muted">
            {mode === "signup"
              ? "We email a 6-digit code. If the address is new, this creates the account."
              : "We email a 6-digit code. The same code signs in whether or not the address already has an account."}
          </p>
          {mode === "signup" && (
            <>
              <label htmlFor="access-otp-name">Name</label>
              <input id="access-otp-name" value={otpName} onChange={(event) => setOtpName(event.target.value)} placeholder="Your name" />
            </>
          )}
          <label htmlFor="access-otp-email">Email</label>
          <input id="access-otp-email" type="email" autoComplete="email" value={otpEmail} onChange={(event) => setOtpEmail(event.target.value)} placeholder="you@example.com" />
          {otpStage === "email" && (
            <button type="button" disabled={otpBusy} className="btn primary access-submit" onClick={requestCode}>{otpBusy ? "Sending code..." : "Email me a code"}</button>
          )}
          {otpStage === "code" && (
            <>
              <label htmlFor="access-otp-code">6-digit code</label>
              <input id="access-otp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otpCode} onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, ""))} placeholder="123456" />
              <button type="button" disabled={otpBusy || otpCode.length !== 6} className="btn primary access-submit" onClick={verifyCode}>
                {otpBusy ? "Checking code..." : (mode === "signup" ? "Create account" : "Sign in")}
              </button>
              <button type="button" disabled={otpBusy} className="access-signout" onClick={requestCode}>Send a new code</button>
            </>
          )}
          {otpNotice && <small>{otpNotice}</small>}
          {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
          <button type="button" className="access-signout" onClick={closeOtp}>Use a password instead</button>
        </div>
      ) : (
        <>
          {(googleOn || otpOn) && (
            <div>
              {googleOn && (
                <button type="button" className="btn access-submit" onClick={() => { window.location.href = googleStartUrl(window.location.href.split("#")[0]); }}>Continue with Google</button>
              )}
              <p className="muted" style={{ textAlign: "center", margin: "12px 0 2px" }}>or</p>
            </div>
          )}
          <form className="access-form" onSubmit={submit}>
            {mode === "signup" && <DemoNotice/>}
            <p className="muted">Your account determines which role you can use.</p>
            {mode === "signup" && (
              <>
                <label htmlFor="access-name">Name</label>
                <input id="access-name" required minLength={2} value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" />
              </>
            )}
            <label htmlFor="access-email">Username</label>
            <input id="access-email" type="text" required value={email} onChange={(event) => setUsername(event.target.value)} placeholder="your_username" />
            {mode === "signup" && <small id="username-help">3-60 letters, numbers, underscores or hyphens. Not an email address.</small>}
            <label htmlFor="access-password">Password</label>
            <input id="access-password" type="password" required maxLength={128} minLength={mode === "signup" ? 12 : 1} value={password}
              onChange={(event) => setPassword(event.target.value)} placeholder={mode === "signup" ? "At least 12 characters" : "Your password"} />
            {mode === "signup" && <small>12-128 characters. No special character required. Use a test-only password for this temporary demo.</small>}
            {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
            <button disabled={busy} className="btn primary access-submit" type="submit">{mode === "signin" ? "Sign in" : "Create account"} <LuArrowRight /></button>
          </form>
          {otpOn && (
            <button type="button" className="access-signout" onClick={() => { setError(""); setOtpNotice(""); setOtpStage("email"); }}>
              {mode === "signup" ? "Sign up with an email code" : "Sign in with an email code"}
            </button>
          )}
        </>
      )}
      <small className="access-disclaimer">CivicSync checks your sign-in details. Only citizens can create accounts; staff accounts must already exist.</small>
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
                Report civic issues, track response deadlines and review repair evidence. A local prototype, not a connected government service.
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