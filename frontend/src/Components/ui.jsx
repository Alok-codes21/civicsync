import {Link} from 'react-router-dom';
import { useEffect, useRef, useState } from "react";
import {
  LuMoon, LuSun, LuBell, LuLogOut, LuLayoutDashboard, LuListChecks,
  LuTriangleAlert, LuGlobe, LuEllipsis, LuMenu} from "react-icons/lu";

// CivicSync brand mark: civic location pin inside a sync ring, closed by a verified-resolution check.
// Geometry is shared with /favicon.svg and /brand/civicsync-app-tile.svg (100x100 grid, 0.69 inset).
export const LogoMark = (props) => (
  <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false" {...props}>
    <g transform="translate(50 50) scale(0.69) translate(-50 -50)">
      <path d="M25.96 69.04 A34 34 0 1 1 74.04 69.04" fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round" />
      <path d="M50 62 C50 62 66.3 55.5 66.3 40 A16.3 16.3 0 1 0 33.7 40 C33.7 55.5 50 62 50 62 Z M44.11 40 a5.89 5.89 0 1 0 11.78 0 a5.89 5.89 0 1 0 -11.78 0 Z" fill="currentColor" fillRule="evenodd" />
      <path d="M40.0 74.0 L48.0 82.0 L66.0 60.0" fill="none" stroke="currentColor" strokeWidth="9.5" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  </svg>
);

export const Logo = ({ sub, onClick }) => (
  <button className="logo logo-button" onClick={onClick} aria-label="CivicSync home">
    <div className="logo-mark"><LogoMark /></div>
    <div><b>CivicSync</b><small>{sub}</small></div>
  </button>
);

import { strings } from "../strings";

export const Skeleton = ({ rows = 3 }) => (
  <div className="skeleton-card" role="status" aria-live="polite">
    <span className="sr-only">{strings(document.documentElement.lang).loading}</span>
    {Array.from({ length: rows }).map((_, i) => <span key={i} className="skeleton-line" style={{ width: `${92 - i * 12}%` }} />)}
  </div>
);

export const ThemeBtn = ({ theme, toggle }) => (
  <button className="icon-btn" onClick={toggle} aria-label="Toggle theme">
    {theme === "light" ? <LuMoon /> : <LuSun />}
  </button>
);

const slug = (s) => s.toLowerCase().replace(/\s+/g, "");
const STATUS_KEYS = { "Routing Review": "routing", Assigned: "assigned", "In Progress": "inprogress", "Verification Pending": "verification", Overdue: "overdue", Escalated: "escalated", Resolved: "resolved", Reopened: "reopened" };
const PRIORITY_KEYS = { High: "high", Medium: "medium", Low: "low" };
const uiStrings = () => strings(document.documentElement.lang || "en");
export function statusLabel(value) {
  const t = uiStrings();
  return (value && t.status && t.status[STATUS_KEYS[value]]) || value;
}
export function priorityLabel(value) {
  const t = uiStrings();
  return (value && t.priority && t.priority[PRIORITY_KEYS[value]]) || value;
}
export function categoryLabel(value) {
  const t = uiStrings();
  return (value && t.category && t.category[value]) || value;
}
export function roleLabel(value) {
  const t = uiStrings();
  return (value && t.role && t.role[value]) || value;
}
export function deptLabel(value) {
  const t = uiStrings();
  return (value && t.dept && t.dept[value]) || value;
}
export function stateLabel(value) {
  const t = uiStrings();
  return (value && t.state && t.state[value]) || value;
}
export const StatusBadge = ({ s }) => <span className={`badge dotted b-${slug(s)}`}>{statusLabel(s)}</span>;
export const PriorityBadge = ({ p }) => <span className={`badge b-${slug(p)}`}>{priorityLabel(p)}</span>;
export const LevelBadge = ({ l, plain }) =>
  plain ? <span style={{ fontSize: 12 }} className="muted">{l}</span> : <span className="badge b-level">{l}</span>;

export function LangBtn({ lang, toggle }) {
  return (
    <button type="button" className="lang-btn" onClick={toggle} lang={lang === "en" ? "hi" : "en"}
      aria-label={lang === "en" ? "भाषा बदलें" : "Switch language"}>
      <LuGlobe size={14} aria-hidden="true" />
      <span>{lang === "en" ? "हिंदी" : "English"}</span>
    </button>
  );
}

/* Segmented language control: two buttons, the active one marked for assistive
   tech. Shown in the header row from 768px up, inside the Menu below that. */
/* Two plain map links for a point, so the address can be checked in a map without
   any paid geocoding. Both need coordinates and nothing else; the Organic Maps link
   carries the complaint's short title as its name when there is one. */
export function MapLinks({ lat, lon, title }) {
  if (lat == null || lon == null) return null;
  const s = strings(document.documentElement.lang || "en");
  const ll = `${Number(lat).toFixed(6)},${Number(lon).toFixed(6)}`;
  const google = `https://www.google.com/maps/search/?api=1&query=${ll}`;
  const name = title ? `&n=${encodeURIComponent(String(title).slice(0, 80))}` : "";
  const organic = `https://omaps.app/map?v=1&ll=${ll}${name}`;
  return (
    <p className="map-links">
      <a href={google} target="_blank" rel="noopener noreferrer">{s.openGoogleMaps}</a>
      <span aria-hidden="true">·</span>
      <a href={organic} target="_blank" rel="noopener noreferrer">{s.openOrganicMaps}</a>
    </p>
  );
}

export function LangSeg({ lang, toggle, className = "" }) {
  return (
    <div className={`lang-seg ${className}`.trim()} role="group" aria-label={lang === "en" ? "Language" : "भाषा"}>
      <button type="button" aria-pressed={lang === "en"} onClick={() => lang !== "en" && toggle()}>EN</button>
      <button type="button" aria-pressed={lang === "hi"} onClick={() => lang !== "hi" && toggle()} lang="hi">हिंदी</button>
    </div>
  );
}

export function CitizenShell({ page, go, theme, toggle, toggleLang, children, complaints = [], drafts = [], auth, onSignOut, lang = "en" }) {
  const s = strings(lang);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtn = useRef(null);
  const menuPanel = useRef(null);
  const closeMenu = () => { setMenuOpen(false); if (menuBtn.current) menuBtn.current.focus(); };
  /* The Menu panel is a disclosure: focus moves to its first item on open, Escape
     closes it and returns focus to the button, and a click outside closes it. */
  useEffect(() => {
    if (!menuOpen) return undefined;
    const panel = menuPanel.current;
    const first = panel && panel.querySelector("a, button");
    if (first) first.focus();
    const onKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); closeMenu(); }
    };
    const onPointer = (event) => {
      if (panel && panel.contains(event.target)) return;
      if (menuBtn.current && menuBtn.current.contains(event.target)) return;
      setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [menuOpen]);
  const [notificationError, setNotificationError] = useState("");
  const [grievanceNotifications, setGrievanceNotifications] = useState([]);
  const links = auth
    ? [["landing", s.home], ["report", s.report], ["mine", s.myComplaints], ["drafts", s.drafts], ["public", s.public]]
    : [["landing", s.home], ["report", s.report], ["public", s.public]];
  const toggleNotifications = () => {
    if (notificationsOpen) {
      setNotificationsOpen(false);
      return;
    }
    setGrievanceNotifications([]);setNotificationError('');
    setNotificationsOpen(true);
  };
  const complaintNotifications = complaints.flatMap((complaint) => {
    const events = complaint.events?.length
      ? complaint.events
      : complaint.createdAt
        ? [{ title: "Complaint submitted", createdAt: complaint.createdAt }]
        : ["Escalated", "Overdue"].includes(complaint.status)
          ? [{ title: `Complaint ${complaint.status.toLowerCase()}`, createdAt: "" }]
          : [];
    return events.map((event, index) => ({
      id: `complaint-${complaint.id}-${index}`,
      complaintId: complaint.id,
      title: event.title,
      message: complaint.title,
      createdAt: event.createdAt || "",
      page: "detail",
    }));
  });
  const draftNotifications = drafts.map((draft) => ({
    id: `draft-${draft.id}`,
    title: "Draft saved",
    message: draft.title || "Untitled complaint",
    createdAt: draft.updatedAt || "",
    page: "drafts",
  }));
  const notifications = [...grievanceNotifications, ...complaintNotifications, ...draftNotifications]
    .sort((a, b) => Date.parse(b.createdAt || "1970-01-01") - Date.parse(a.createdAt || "1970-01-01"));
  const openNotification = (notification) => {
    setNotificationsOpen(false);
    go(notification.page, notification.complaintId);
  };
  return (
    <>
      <header className="c-nav">
        <div className="in">
          <Logo sub={s.portalCitizen} onClick={() => go("landing")} />
          <nav className="c-row-links" aria-label={s.menu}>
            {links.map(([k, l]) => (
              <Link key={k} to={k==='landing'?'/':'/'+k} aria-current={page===k?'page':undefined} className={page === k || (k === "mine" && page === "detail") ? "active" : ""}>{l}</Link>
            ))}
          </nav>
          <div className="c-actions">
            <Link to="/operations" className="btn sm wide-only">{s.metrics}</Link><Link to="/service" className="btn sm wide-only">{s.serviceInfo}</Link>
            <LangSeg lang={lang} toggle={toggleLang} className="lang-row" />
            <ThemeBtn theme={theme} toggle={toggle} />
            <div className="notification-wrap">
              <button className="icon-btn" aria-label={s.notifications} aria-expanded={notificationsOpen}
                aria-controls="notification-panel" onClick={toggleNotifications}>
                <LuBell />{notifications.length > 0 && <span className="dot" />}
              </button>
              {notificationsOpen && (
                <section className="notification-panel card" id="notification-panel" aria-label="Notifications">
                  <div className="notification-head">
                    <h2>Notifications</h2>
                    <button className="notification-close" onClick={() => setNotificationsOpen(false)} aria-label="Close notifications">×</button>
                  </div>
                  {notificationError && <p className="notification-error" role="alert">{notificationError}</p>}
                  {notifications.length === 0 ? (
                    <p className="notification-empty">You’re all caught up. There are no notifications yet.</p>
                  ) : (
                    <div className="notification-list">
                      {notifications.map((notification) => (
                        <button className="notification-item" key={notification.id}
                          onClick={() => openNotification(notification)}>
                          <span className="notification-title">{notification.title}</span>
                          <span className="notification-message">{notification.message}</span>
                          {notification.createdAt && (
                            <time>{new Date(notification.createdAt).toLocaleString()}</time>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
            {auth
              ? <button className="icon-btn plain wide-only" aria-label="Sign out" title="Sign out" onClick={onSignOut}><LuLogOut /></button>
              : <button className="btn sm wide-only" onClick={() => go("landing")}>{s.signIn}</button>}
            <div className="menu-wrap">
              <button type="button" className="menu-btn" ref={menuBtn} aria-expanded={menuOpen} aria-controls="site-menu"
                onClick={() => setMenuOpen((open) => !open)}>
                <LuMenu size={18} aria-hidden="true" /><span>{s.menu}</span>
              </button>
              {menuOpen && (
                <div className="menu-panel" id="site-menu" ref={menuPanel}>
                  <nav aria-label={s.menu}>
                    {links.map(([k, l]) => (
                      <Link key={k} to={k==='landing'?'/':'/'+k} aria-current={page===k?'page':undefined}
                        className={page === k || (k === "mine" && page === "detail") ? "active" : ""}
                        onClick={() => closeMenu()}>{l}</Link>
                    ))}
                    <Link to="/operations" onClick={() => closeMenu()}>{s.metrics}</Link>
                    <Link to="/service" onClick={() => closeMenu()}>{s.serviceInfo}</Link>
                  </nav>
                  <div className="menu-group">
                    <span className="menu-cap">{s.language}</span>
                    <LangSeg lang={lang} toggle={toggleLang} />
                  </div>
                  <div className="menu-group">
                    {auth
                      ? <button type="button" onClick={() => { closeMenu(); onSignOut(); }}>{s.signOut}</button>
                      : <button type="button" onClick={() => { closeMenu(); go("landing"); }}>{s.signIn}</button>}
                  </div>
                  <div className="menu-group">
                    <span className="menu-cap">{s.forOfficials}</span>
                    <Link to="/?staff=1" onClick={() => closeMenu()}>{s.officialSignIn}</Link>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>
      <main className="c-page">{children}<p className="project-note">{s.projectNote}</p></main>
    </>
  );
}

export function OfficialShell({ page, go, theme, toggle, toggleLang, children, onSignOut, auth, lang = "en" }) {
  const s = strings(lang);
  const nav = [
    ["overview", s.overview, LuLayoutDashboard],
    ["assigned", s.assigned, LuListChecks],
    ["escalation", s.escalation, LuTriangleAlert],
    ["public", s.publicDashboard, LuGlobe],
  ];
  return (
    <div className="o-shell">
      <aside className="side">
        <Logo sub={s.portalOfficial} onClick={() => go("landing")} />
        <nav><Link to="/operations" className="item">{s.complaintInsights}</Link><Link to="/service" className="item">{s.serviceInfo}</Link>
          {nav.map(([k, l, I]) => (
            <Link key={k} to={k==='landing'?'/':'/'+k} aria-current={page===k?'page':undefined} className={page === k ? "active" : ""}><I size={18} /> {l}</Link>
          ))}
        </nav>
        <div className="signed">
          <small>{s.signedInAs}</small>
          <b>{auth?.name || auth?.username || "Staff"}</b><small>{auth?.role}</small>
          <div className="row">
            {auth?.role==='intake'&&<Link to="/report" className="btn">{s.assistedIntake}</Link>}<button className="so" onClick={onSignOut}><LuLogOut /> {s.signOut}</button>
            <LangBtn lang={lang} toggle={toggleLang} /><ThemeBtn theme={theme} toggle={toggle} />
          </div>
        </div>
      </aside>
      <nav className="official-mobile-nav o-strip" aria-label="Official tools"><Link to="/service" className="btn sm">{s.serviceInfo}</Link><Link to="/operations" className="btn sm">{s.complaintInsights}</Link>{auth?.role==='intake'&&<Link to="/report" className="btn sm">{s.assistedIntake}</Link>}<button className="btn sm" aria-label={s.signOut} onClick={onSignOut}>{s.signOut}</button><LangSeg lang={lang} toggle={toggleLang} className="lang-row" /><ThemeBtn theme={theme} toggle={toggle}/>
      </nav>
      <main className="o-main">{children}<p className="project-note">{s.projectNote}</p></main>
      {/* Below 1200px the sidebar folds into this bottom tab bar: the four
          destinations a staff member moves between, at full 44px targets. */}
      <nav className="o-tabs" aria-label={s.portalOfficial}>
        {nav.map(([key, label, Icon]) => (
          <Link key={key} to={'/' + key} aria-current={page === key ? "page" : undefined} className={page === key ? "active" : ""} onClick={() => go(key)}>
            <Icon size={20} aria-hidden="true" />
            <span>{({ overview: s.tabOverview, assigned: s.tabAssigned, escalation: s.tabEscalations, public: s.tabPublic })[key] || label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
export const notify=(message,tone='ok')=>{if(!message)return;window.dispatchEvent(new CustomEvent('civicsync:toast',{detail:{message,tone}}));};

export function ToastHost(){
  const [items,setItems]=useState([]);
  useEffect(()=>{
    const onToast=(event)=>{
      const id=Math.random().toString(36).slice(2);
      const item={id,message:event.detail?.message||'',tone:event.detail?.tone||'ok'};
      if(!item.message)return;
      setItems(current=>[...current,item]);
      window.setTimeout(()=>setItems(current=>current.filter(x=>x.id!==id)),6000);
    };
    window.addEventListener('civicsync:toast',onToast);
    return ()=>window.removeEventListener('civicsync:toast',onToast);
  },[]);
  const hi=(document.documentElement.lang||'en').startsWith('hi');
  if(!items.length)return null;
  return <div className="toast-host" role="status" aria-live="polite">
    {items.map(item=><div className={`toast toast-${item.tone}`} key={item.id}>
      <span className="toast-mark" aria-hidden="true">✓</span>
      <span>{item.message}</span>
      <button type="button" className="toast-x" aria-label={hi?'संदेश बंद करें':'Dismiss message'} onClick={()=>setItems(current=>current.filter(x=>x.id!==item.id))}>×</button>
    </div>)}
  </div>;
}

export function StageStrip({status}){
  const hi=(document.documentElement.lang||'en').startsWith('hi');
  const steps=[hi?'दर्ज':'Reported',statusLabel('Routing Review'),statusLabel('Assigned'),statusLabel('In Progress'),statusLabel('Verification Pending'),statusLabel('Resolved')];
  const index=['Routing Review','Assigned','In Progress','Verification Pending','Resolved'].indexOf(status);
  const current=status==='Resolved'?5:(index<0?0:index+1);
  return <ol className="stage-strip" aria-label={hi?'प्रगति':'Progress'}>
    {steps.map((label,i)=><li key={label} className={'stage-step'+(i<current?' is-done':'')+(i===current?' is-current':'')}>
      <span className="stage-dot" aria-hidden="true" />
      <span className="stage-name">{label}</span>
    </li>)}
  </ol>;
}
