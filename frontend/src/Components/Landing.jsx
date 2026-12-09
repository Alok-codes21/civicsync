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
  const [staffStage, setStaffStage] = useState("none");
  const [staffCode, setStaffCode] = useState("");
  const [staffNotice, setStaffNotice] = useState("");
  useEffect(() => { api("/auth/providers").then(setProviders).catch(() => setProviders(null)); }, []);

  const googleOn = !!(providers && providers.google && providers.google.enabled);
  const otpOn = !!(providers && providers.emailOtp && providers.emailOtp.enabled);
  const otpOpen = otpOn && (mode === "signup" || otpStage !== "none");

  const switchMode = (next) => {
    setMode(next); setError(""); setOtpStage(next === "signup" ? "email" : "none"); setOtpCode(""); setOtpNotice("");
    setStaffStage("none"); setStaffCode(""); setStaffNotice("");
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
      const body = { email: address, mode };
      if (mode === "signup") body.name = otpName.trim();
      const d = await api("/auth/email/otp/request", { method: "POST", body });
      setOtpStage("code");
      setOtpNotice(`Code sent to ${address}. It expires in ${Math.max(1, Math.round((d.expiresInSec || 600) / 60))} minutes.`);
    } catch (e) {
      const code = e && e.data && e.data.code;
      if (code === "no_account") setError("No account uses this email yet. Switch to Sign up to create one.");
      else if (code === "account_exists") setError("This email already has an account. Switch to Sign in.");
      else setError(e.message);
    } finally { setOtpBusy(false); }
  };
  const verifyCode = async () => {
    setError(""); setOtpBusy(true);
    try {
      const body = { email: otpEmail.trim(), code: otpCode, mode };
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
    try {
      if (staffStage === "code") {
        // Second factor: the code we just emailed to the staff account's own address.
        const session = await api("/auth/staff/verify", { method: "POST", body: { username: email.trim(), code: staffCode } });
        await onSession(session);
        return;
      }
      await onAuth({ signup: mode === "signup", name: name.trim(), username: email.trim(), password });
    } catch (err) {
      if (err && err.data && err.data.staffCodeRequired) {
        try {
          const sent = await api("/auth/staff/start", { method: "POST", body: { username: email.trim(), password } });
          setStaffStage("code");
          setStaffCode("");
          setStaffNotice(`Staff account: code sent to ${sent.email}. It expires in ${Math.max(1, Math.round((sent.expiresInSec || 600) / 60))} minutes.`);
          setError("");
        } catch (sendErr) { setError(sendErr.message); }
      } else setError(err.message);
    } finally { setBusy(false); }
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

  const providerRow = googleOn && (
    <div className="access-providers">
      <button type="button" className="btn provider" onClick={() => { window.location.href = googleStartUrl(window.location.href.split("#")[0]); }}>
        <LuGlobe /> Google
      </button>
    </div>
  );
  const divider = <div className="access-divider"><span>Or</span></div>;

  if (mode === "signup") {
    return (
      <aside className="landing-access">
        <span className="access-kicker"><LuShieldCheck /> CivicSync access</span>
        {providerRow}
        {divider}
        <h2>Sign up with email</h2>
        <p className="access-switch">Already have an account? <button type="button" className="linklike" onClick={() => switchMode("signin")}>Sign in</button></p>
        <div className="access-form">
          {otpStage === "code" ? (
            <>
              <p className="muted">We sent a 6-digit code to <b>{otpEmail.trim()}</b>. Enter it to create your account.</p>
              <label htmlFor="access-otp-code">6-digit code</label>
              <input id="access-otp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otpCode} onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, ""))} placeholder="123456" />
              <button type="button" disabled={otpBusy || otpCode.length !== 6} className="btn primary access-submit" onClick={verifyCode}>
                {otpBusy ? "Checking code..." : "Create my account"}
              </button>
              <button type="button" disabled={otpBusy} className="access-signout" onClick={requestCode}>Send a new code</button>
            </>
          ) : (
            <>
              <label htmlFor="access-otp-name">Name</label>
              <input id="access-otp-name" autoComplete="name" value={otpName} onChange={(event) => setOtpName(event.target.value)} placeholder="Your name" />
              <label htmlFor="access-otp-email">Email</label>
              <input id="access-otp-email" type="email" autoComplete="email" value={otpEmail} onChange={(event) => setOtpEmail(event.target.value)} placeholder="you@example.com" />
              <button type="button" disabled={otpBusy} className="btn primary access-submit" onClick={requestCode}>
                {otpBusy ? "Sending code..." : "Continue"}
              </button>
            </>
          )}
          {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
          <small>We email a 6-digit code and create the account when you enter it. No password to remember.</small>
        </div>
        <small className="access-disclaimer">Only citizens create accounts here; staff accounts are made by an administrator.</small>
      </aside>
    );
  }

  const emailCodeStage = otpOn && otpStage !== "none";
  return (
    <aside className="landing-access">
      <span className="access-kicker"><LuShieldCheck /> CivicSync access</span>
      {providerRow}
      {divider}
      <h2>{emailCodeStage ? "Sign in with email" : "Sign in"}</h2>
      <p className="access-switch">New to CivicSync? <button type="button" className="linklike" onClick={() => switchMode("signup")}>Sign up</button></p>
      {emailCodeStage ? (
        <div className="access-form">
          {otpStage === "code" ? (
            <>
              <p className="muted">We sent a 6-digit code to <b>{otpEmail.trim()}</b>.</p>
              <label htmlFor="access-otp-code">6-digit code</label>
              <input id="access-otp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otpCode} onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, ""))} placeholder="123456" />
              <button type="button" disabled={otpBusy || otpCode.length !== 6} className="btn primary access-submit" onClick={verifyCode}>
                {otpBusy ? "Checking code..." : "Sign in"}
              </button>
              <button type="button" disabled={otpBusy} className="access-signout" onClick={requestCode}>Send a new code</button>
            </>
          ) : (
            <>
              <label htmlFor="access-otp-email">Email</label>
              <input id="access-otp-email" type="email" autoComplete="email" value={otpEmail} onChange={(event) => setOtpEmail(event.target.value)} placeholder="you@example.com" />
              <button type="button" disabled={otpBusy} className="btn primary access-submit" onClick={requestCode}>
                {otpBusy ? "Sending code..." : "Continue"}
              </button>
            </>
          )}
          {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
          <button type="button" className="access-signout" onClick={closeOtp}>Use a password instead</button>
        </div>
      ) : (
        <form className="access-form" onSubmit={submit}>
          <label htmlFor="access-email">Username</label>
          <input id="access-email" type="text" required autoComplete="username" value={email} onChange={(event) => setUsername(event.target.value)} placeholder="your_username" />
          <label htmlFor="access-password">Password</label>
          <input id="access-password" type="password" required maxLength={128} minLength={1} autoComplete="current-password" value={password}
            onChange={(event) => setPassword(event.target.value)} placeholder="Your password" />
          {staffStage === "code" && (
            <>
              <label htmlFor="access-staff-code">6-digit code</label>
              <input id="access-staff-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={staffCode}
                onChange={(event) => setStaffCode(event.target.value.replace(/\D/g, ""))} placeholder="123456" />
              <small>{staffNotice}</small>
            </>
          )}
          {(error || notice) && <span className="access-error" role="alert">{error || notice}</span>}
          <button disabled={busy || (staffStage === "code" && staffCode.length !== 6)} className="btn primary access-submit" type="submit">
            {staffStage === "code" ? "Verify code and sign in" : "Continue"} <LuArrowRight />
          </button>
          {otpOn && (
            <button type="button" className="access-signout" onClick={() => { setError(""); setOtpNotice(""); setOtpCode(""); setOtpStage("email"); }}>
              Sign in with an email code instead
            </button>
          )}
        </form>
      )}
      <small className="access-disclaimer">Staff accounts must already exist; they sign in with a password and a code emailed to the account address.</small>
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