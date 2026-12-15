import {
  fetchAllData,
  fetchServerClock,
  markMissedSlots,
  submitSlotReport,
  saveMissedExplanation,
  adminChangeReport,
  adminSetSlotStatus,
  insertCompany,
  insertTeam,
  insertMember,
  updateMemberTimezone,
  insertReport,
  insertTimetableSlot,
  updateTimetableSlot,
  deleteTimetableSlot,
  deleteTimetableForEmployees,
  deleteAllTimetableSlots,
  saveSetting,
  saveTimezone,
  deleteCompany,
  deleteTeam,
  deleteMember
} from "./db.js?v=tt12";
import {
  DAY_OPTIONS,
  formatSlotLabel,
  format12h,
  zonedNow,
  weekdayForDate,
  slotsForMemberDay,
  parseCsv,
  rowsToObjects,
  validateTimetableRecords,
  SAMPLE_TEMPLATE_CSV,
  timeToMinutes,
  normalizeTime
} from "./timetable.js?v=tt12";

const SESSION_KEY = "teambuxin_session_v1";
const REPORTS_MODE_KEY = "teambuxin_reports_mode_v1";
const TIMEZONES = ["Africa/Banjul", "Africa/Dakar", "Asia/Kolkata", "UTC", "Europe/London", "America/New_York"];
const DEFAULT_TZ = "Africa/Banjul";
const ADMIN_FALLBACK = { id: "admin", name: "Administrator", phone: "0000", role: "admin", timezone: DEFAULT_TZ, addedAt: new Date().toISOString() };
let state = { companies: [], teams: [], members: [], reports: [], slots: [], settings: {}, audit: [] };
let clockAnchor = null;
const submittingSlots = new Set();
let currentUser = null;
let activeView = "home";
let reportsMode = localStorage.getItem(REPORTS_MODE_KEY) === "pc" ? "pc" : "mobile";
let orgLevel = "companies";
let selectedCompanyId = null;
let selectedTeamId = null;
let pendingUpload = null;
const slotDraft = {};

const $ = (id) => document.getElementById(id);
const esc = (s = "") => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
function memberTimezone(member) {
  return (member && member.timezone) || state.settings.timezone || DEFAULT_TZ;
}

const tz = () => {
  if (currentUser && currentUser.role === "member") return memberTimezone(currentUser);
  return state.settings.timezone || DEFAULT_TZ;
};

function serverInstant() {
  if (!clockAnchor) return null;
  return new Date(clockAnchor.serverMs + (performance.now() - clockAnchor.perf));
}

function clockNow(zone) {
  const useZone = zone || tz();
  const instant = serverInstant();
  return instant ? zonedNow(useZone, instant) : zonedNow(useZone);
}

const today = () => clockNow().date;

async function syncServerClock() {
  const row = await fetchServerClock();
  if (!row?.server_now) return;
  clockAnchor = { serverMs: new Date(row.server_now).getTime(), perf: performance.now() };
}

function graceMinutes() {
  const n = Number(state.settings.grace_minutes);
  return Number.isFinite(n) ? n : 15;
}

function minReasonLength() {
  const n = Number(state.settings.min_reason_length);
  return Number.isFinite(n) ? n : 10;
}

function cutoffMinutes() {
  return timeToMinutes(state.settings.cutoff_time || "23:59");
}

function displayStatus(status) {
  if (!status || status === "Pending") return "Pending";
  if (status === "Done") return "Done (On Time)";
  return status;
}

function isLockedSubmission(saved) {
  if (!saved || saved.unlocked) return false;
  return ["Done", "Not Done", "Done (On Time)", "Done (Late)", "Missed"].includes(saved.status);
}

function statusTone(status) {
  const s = displayStatus(status);
  if (s === "Done (On Time)") return "ontime";
  if (s === "Done (Late)") return "late";
  if (s === "Not Done" || s === "Missed") return "bad";
  return "pending";
}

function fmtStamp(value, zone) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone || tz(),
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).format(new Date(value));
}

function timezoneOptionsHtml(selected) {
  const current = selected || DEFAULT_TZ;
  const zones = TIMEZONES.slice();
  if (current && !zones.includes(current)) zones.unshift(current);
  return zones.map(z => '<option value="' + esc(z) + '"' + (z === current ? " selected" : "") + ">" + esc(z) + "</option>").join("");
}

function applyReportsMode() {
  document.body.classList.toggle("pc-mode", reportsMode === "pc" && currentUser?.role === "admin");
  $("reportsMobileMode")?.classList.toggle("active", reportsMode === "mobile");
  $("reportsPcMode")?.classList.toggle("active", reportsMode === "pc");
}

function setReportsMode(mode) {
  reportsMode = mode === "pc" ? "pc" : "mobile";
  localStorage.setItem(REPORTS_MODE_KEY, reportsMode);
  applyReportsMode();
}

function slotPhase(slot, date, saved, now) {
  if (saved && isLockedSubmission(saved)) return saved.status === "Missed" ? "MISSED" : "SUBMITTED";
  if (date < now.date) return "PAST";
  if (date > now.date) return "UPCOMING";
  if (now.minuteExact >= cutoffMinutes() && !(saved && saved.unlocked)) return "CUTOFF";
  if (now.minuteExact < timeToMinutes(slot.start)) return "UPCOMING";
  if (now.minuteExact < timeToMinutes(slot.end) + graceMinutes()) return "ACTIVE";
  return "OVERDUE";
}

function saveErrorMessage(err) {
  const msg = String(err?.message || err || "");
  const match = msg.match(/(This task is overdue[^.]*\.|Write a reason[^.]*\.|The end-of-day cutoff[^.]*\.|This slot has not started yet\.|This task was missed[^.]*\.|This task is already submitted and locked\.|Only today can be submitted\.|Choose Done or Not Done\.|This task is not assigned to you\.)/);
  if (match) return match[1];
  if (/overdue/i.test(msg)) return "This task is overdue. Write why it was not done on time, then submit.";
  if (/cutoff/i.test(msg)) return "The end-of-day cutoff has passed. This task is locked.";
  if (/already submitted/i.test(msg)) return "This task is already submitted and locked.";
  return "Could not save this slot. Check your connection and try again.";
}

function readSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (!raw || !raw.userId) return null;
    const view = ["home", "reports", "company", "timetables", "myTimetable", "settings"].includes(raw.view) ? raw.view : "home";
    return {
      userId: String(raw.userId),
      view,
      orgLevel: ["companies", "teams", "members"].includes(raw.orgLevel) ? raw.orgLevel : "companies",
      selectedCompanyId: raw.selectedCompanyId || null,
      selectedTeamId: raw.selectedTeamId || null
    };
  } catch (e) {
    return null;
  }
}

function writeSession(userId, view) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({
    userId,
    view,
    orgLevel,
    selectedCompanyId,
    selectedTeamId
  }));
}

function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2400);
}

function fmtDate(d) {
  if (!d) return "—";
  return new Date(d + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function fmtTime(d) {
  return new Date(d).toLocaleString(undefined, { hour: "numeric", minute: "2-digit", day: "numeric", month: "short" });
}

function allPeople() {
  const members = state.members.filter(m => m.role !== "admin");
  const admin = state.members.find(m => m.role === "admin") || ADMIN_FALLBACK;
  return [admin, ...members];
}

function companyMembersOnly() {
  return state.members.filter(m => m.role !== "admin");
}

function getCompany(id) {
  return state.companies.find(c => c.id === id);
}

function getTeam(id) {
  return state.teams.find(t => t.id === id);
}

function teamsForCompany(companyId) {
  return state.teams.filter(t => t.companyId === companyId);
}

function membersForTeam(teamId) {
  return companyMembersOnly().filter(m => m.teamId === teamId);
}

function memberOrgLabel(member) {
  if (!member || member.role === "admin") return "Administrator";
  const team = getTeam(member.teamId);
  const company = team ? getCompany(team.companyId) : null;
  if (company && team) return company.name + " · " + team.name;
  if (team) return team.name;
  return "Team member";
}

function refreshLoginOptions() {
  const list = $("loginPeople");
  const hidden = $("loginName");
  const people = allPeople();
  const selected = hidden.value;

  if (!people.length) {
    list.innerHTML = '<div class="people-empty">No accounts found yet.</div>';
    hidden.value = "";
    return;
  }

  list.innerHTML = people.map(p => {
    const detail = p.role === "admin" ? "Administrator" : memberOrgLabel(p);
    const active = selected === p.id ? " active" : "";
    return '<button type="button" class="person-option' + active + '" role="option" data-person-id="' + esc(p.id) + '" aria-selected="' + (selected === p.id ? "true" : "false") + '">' +
      '<div class="avatar">' + esc(p.name.slice(0, 1).toUpperCase()) + '</div>' +
      '<div class="meta"><b>' + esc(p.name) + "</b><small>" + esc(detail) + "</small></div></button>";
  }).join("");

  if (selected && !people.some(p => p.id === selected)) {
    hidden.value = "";
  }
}

function syncProfileUI() {
  if (!currentUser) return;
  const initial = currentUser.name.slice(0, 1).toUpperCase();
  $("profileName").textContent = currentUser.name;
  $("profileRole").textContent = currentUser.role === "admin" ? "Administrator" : "Team member";
  $("profileAvatar").textContent = initial;
  $("sheetAvatar").textContent = initial;
}

async function refreshFromNeon() {
  try {
    await markMissedSlots();
  } catch (err) {
    console.error(err);
  }
  try {
    await syncServerClock();
  } catch (err) {
    console.error(err);
  }
  const data = await fetchAllData();
  state.companies = data.companies;
  state.teams = data.teams;
  state.members = data.members;
  state.reports = data.reports;
  state.slots = data.slots || [];
  state.settings = data.settings || {};
  state.audit = data.audit || [];
  if (currentUser) {
    const fresh = allPeople().find(p => p.id === currentUser.id);
    if (fresh) currentUser = fresh;
  }
}

function restoreOrgState(session) {
  orgLevel = session.orgLevel || "companies";
  selectedCompanyId = session.selectedCompanyId || null;
  selectedTeamId = session.selectedTeamId || null;
  if (orgLevel === "teams" && !getCompany(selectedCompanyId)) {
    orgLevel = "companies";
    selectedCompanyId = null;
    selectedTeamId = null;
  }
  if (orgLevel === "members" && !getTeam(selectedTeamId)) {
    if (getCompany(selectedCompanyId)) {
      orgLevel = "teams";
      selectedTeamId = null;
    } else {
      orgLevel = "companies";
      selectedCompanyId = null;
      selectedTeamId = null;
    }
  }
}

function login(id, view = "home", session = null) {
  currentUser = allPeople().find(p => p.id === id);
  if (!currentUser) return false;
  let allowedView = view;
  if (currentUser.role !== "admin" && (view === "company" || view === "timetables" || view === "settings")) allowedView = "home";
  if (currentUser.role === "admin" && view === "myTimetable") allowedView = "home";
  document.body.classList.toggle("is-admin", currentUser.role === "admin");
  syncProfileUI();
  $("loginView").classList.add("hidden");
  $("appView").classList.remove("hidden");
  $("workDate").value = today();
  if ($("timetableDate")) $("timetableDate").value = today();
  closeProfileSheet();
  if (session) restoreOrgState(session);
  else {
    orgLevel = "companies";
    selectedCompanyId = null;
    selectedTeamId = null;
  }
  writeSession(currentUser.id, allowedView);
  showView(allowedView);
  renderAll();
  return true;
}

function logout() {
  currentUser = null;
  clearSession();
  orgLevel = "companies";
  selectedCompanyId = null;
  selectedTeamId = null;
  document.body.classList.remove("is-admin");
  document.body.classList.remove("pc-mode");
  $("appView").classList.add("hidden");
  $("loginView").classList.remove("hidden");
  $("loginPhone").value = "";
  $("loginName").value = "";
  closeProfileSheet();
  refreshLoginOptions();
}

function closeProfileSheet() {
  $("profileSheet").classList.add("hidden");
}

function showView(view) {
  if ((view === "company" || view === "timetables" || view === "settings") && currentUser?.role !== "admin") view = "home";
  if (view === "myTimetable" && currentUser?.role === "admin") view = "home";
  if (view === "myTimetable" && !$(view + "View")) view = "home";
  if (view === "team") view = "company";
  activeView = view;
  if (currentUser) writeSession(currentUser.id, view);
  document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
  $(view + "View").classList.remove("hidden");
  document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  const titles = { home: "Overview", reports: "Work reports", company: "Companies", timetables: "Timetables", myTimetable: "View Timetable", settings: "Settings" };
  $("pageTitle").textContent = titles[view] || "Overview";
  $("topEyebrow").textContent = currentUser?.role === "admin" ? "ADMIN WORKSPACE" : "TEAM WORKSPACE";
  closeProfileSheet();
  document.querySelector(".app-main")?.scrollTo(0, 0);
  if (view === "reports") renderReports();
  if (view === "company") renderOrg();
  if (view === "timetables") renderTimetableAdmin();
  if (view === "home") renderHome();
  if (view === "myTimetable") renderMyTimetable();
  if (view === "settings") renderSettings();
}

function visibleReports() {
  return currentUser.role === "admin"
    ? state.reports
    : state.reports.filter(r => r.memberId === currentUser.id);
}

function slotKey(slot) {
  return slot.start + "-" + slot.end;
}

function findSlotReport(memberId, date, slot) {
  const key = slotKey(slot);
  return state.reports.find(r =>
    r.memberId === memberId &&
    r.workDate === date &&
    r.timeSlot === key &&
    !r.isExtra
  );
}

function renderStats() {
  const reports = visibleReports();
  const todayReports = reports.filter(r => r.workDate === today());
  const stats = currentUser.role === "admin"
    ? [
        { label: "Today", num: todayReports.length },
        { label: "Companies", num: state.companies.length },
        { label: "Members", num: companyMembersOnly().length }
      ]
    : [
        { label: "Today", num: todayReports.length },
        { label: "Yours", num: reports.length },
        { label: "All", num: reports.length }
      ];
  $("statsGrid").innerHTML = stats.map(s =>
    '<div class="stat-card"><div class="stat-top">' + s.label + '</div><div class="stat-number">' + s.num + "</div></div>"
  ).join("");
}

function renderRecent() {
  const reports = visibleReports()
    .filter(r => r.workDate === today())
    .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
    .slice(0, 5);
  $("recentHeading").textContent = currentUser.role === "admin" ? "Today's company activity" : "Today's work";
  $("recentList").innerHTML = reports.length
    ? reports.map(r => {
        const member = state.members.find(m => m.id === r.memberId);
        const org = member && currentUser.role === "admin" ? memberOrgLabel(member) : "";
        return '<div class="item-card"><b>' + esc(r.title) + '</b><p class="desc">' + esc(r.notes || r.description) +
          '</p><div class="item-meta">' +
          (currentUser.role === "admin" ? "<span>" + esc(r.memberName) + "</span>" : "") +
          (r.status ? "<span>" + esc(r.status) + "</span>" : "") +
          (org ? "<span>" + esc(org) + "</span>" : "") +
          "<span>" + fmtTime(r.updatedAt || r.createdAt) + "</span></div></div>";
      }).join("")
    : '<div class="empty"><div>▤</div><b>No work submitted today</b><p>Submitted reports will appear here.</p></div>';
}

let myTimetableDay = "";

function renderMyTimetable() {
  if (!currentUser || currentUser.role !== "member") return;
  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const todayName = weekdayForDate(today(), tz());
  if (!days.includes(myTimetableDay)) myTimetableDay = days.includes(todayName) ? todayName : "Monday";

  $("myTimetableDays").innerHTML = days.map(day =>
    '<button type="button" data-my-day="' + day + '" class="' + (day === myTimetableDay ? "active" : "") + '">' + day + "</button>"
  ).join("");

  const slots = slotsForMemberDay(state.slots, currentUser.name, myTimetableDay);
  $("myTimetableDayLabel").textContent = slots.length
    ? myTimetableDay + " · " + slots.length + " task" + (slots.length === 1 ? "" : "s")
    : "";

  if (!slots.length) {
    $("myTimetableList").innerHTML = "";
    $("myTimetableEmpty").classList.remove("hidden");
    return;
  }

  $("myTimetableEmpty").classList.add("hidden");
  $("myTimetableList").innerHTML = slots.map(slot =>
    '<div class="tt-row">' +
      '<div class="tt-time">' + esc(formatSlotLabel(slot.start, slot.end)) + "</div>" +
      "<h4>" + esc(slot.task) + "</h4>" +
      '<p class="desc">' + esc(slot.details || "") + "</p>" +
    "</div>"
  ).join("");
}

function dateForWeekday(dayName) {
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const todayName = weekdayForDate(today(), tz());
  const delta = names.indexOf(dayName) - names.indexOf(todayName);
  const base = new Date(today() + "T12:00:00Z");
  base.setUTCDate(base.getUTCDate() + delta);
  return base.toISOString().slice(0, 10);
}

function renderMemberTimetable() {
  const panel = $("timetablePanel");
  if (!panel) return;
  const isMember = currentUser.role === "member";
  panel.classList.toggle("hidden", !isMember);
  $("workFormPanel").classList.toggle("hidden", currentUser.role === "admin");
  if (!isMember) return;

  const dateInput = $("timetableDate");
  if (!dateInput.value) dateInput.value = today();
  const date = dateInput.value;
  const now = clockNow();
  const weekday = weekdayForDate(date, tz());
  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  if ($("homeTimetableDays")) {
    $("homeTimetableDays").innerHTML = days.map(day =>
      '<button type="button" data-home-day="' + day + '" class="' + (day === weekday ? "active" : "") + '">' + day + "</button>"
    ).join("");
  }
  const slots = slotsForMemberDay(state.slots, currentUser.name, weekday);
  const isToday = date === now.date;
  const canEditDay = date === now.date;

  $("timetableDayLabel").textContent = weekday + " · " + fmtDate(date) + (canEditDay ? "" : " · Read only");

  if (!slots.length) {
    $("timetableList").innerHTML = "";
    $("timetableRest").classList.remove("hidden");
    $("timetableProgressWrap").classList.add("hidden");
    return;
  }

  $("timetableRest").classList.add("hidden");
  $("timetableProgressWrap").classList.remove("hidden");
  const doneCount = slots.filter(s => {
    const st = findSlotReport(currentUser.id, date, s)?.status;
    return st === "Done" || st === "Done (On Time)" || st === "Done (Late)";
  }).length;
  $("timetableProgressLabel").textContent = doneCount + " of " + slots.length + " done";
  $("timetableProgressFill").style.width = Math.round((doneCount / slots.length) * 100) + "%";

  const ordered = slots.map(slot => {
    const saved = findSlotReport(currentUser.id, date, slot);
    return { slot, saved, phase: slotPhase(slot, date, saved, now) };
  }).sort((a, b) => {
    const aOver = isToday && a.phase === "OVERDUE" ? 0 : 1;
    const bOver = isToday && b.phase === "OVERDUE" ? 0 : 1;
    if (aOver !== bOver) return aOver - bOver;
    return timeToMinutes(a.slot.start) - timeToMinutes(b.slot.start);
  });

  $("timetableList").innerHTML = ordered.map(({ slot, saved, phase }) => {
    const key = slotKey(slot);
    const draft = slotDraft[date + "|" + key] || {};
    const status = draft.status || "";
    const missedNote = saved && saved.status === "Missed" && saved.notes && saved.notes !== "Missed" ? saved.notes : "";
    const notes = draft.notes ?? missedNote ?? "";
    const startM = timeToMinutes(slot.start);
    const endM = timeToMinutes(slot.end);
    const isCurrent = isToday && now.minutes >= startM && now.minutes < endM;
    const title = saved?.title || slot.task;
    const reasonReady = String(notes || "").trim().length >= minReasonLength();
    const unlocked = !!(saved && saved.unlocked);
    const cls = [
      "tt-row",
      isCurrent ? "current" : "",
      phase === "UPCOMING" ? "future" : "",
      phase === "OVERDUE" ? "overdue" : "",
      phase === "MISSED" || phase === "CUTOFF" ? "missed" : "",
      displayStatus(saved?.status) === "Done (On Time)" ? "done" : "",
      saved?.status === "Not Done" || saved?.status === "Missed" ? "notdone" : "",
      displayStatus(saved?.status) === "Done (Late)" ? "late" : ""
    ].join(" ");

    if (phase === "SUBMITTED" || (phase === "MISSED" && date < now.date && false)) {
      return submittedRow(slot, saved, title, key, cls);
    }
    if (phase === "SUBMITTED") return submittedRow(slot, saved, title, key, cls);

    if (phase === "MISSED") {
      return '<div class="' + cls + '" data-slot-key="' + esc(key) + '">' +
        '<div class="tt-time">' + esc(formatSlotLabel(slot.start, slot.end)) + "</div>" +
        "<h4>" + esc(title) + "</h4>" +
        '<p class="desc">' + esc(slot.details || "") + "</p>" +
        '<span class="status-pill bad">Missed</span>' +
        (saved?.submittedAt ? '<p class="muted">Locked at cutoff.</p>' : '<p class="muted">This task was missed and is locked.</p>') +
        '<textarea data-notes maxlength="1000" placeholder="Optional explanation for the admin">' + esc(notes) + "</textarea>" +
        '<button type="button" class="outline full" data-explain-missed="' + esc(saved?.id || "") + '">Save explanation</button>' +
        "</div>";
    }

    if (phase === "PAST" || phase === "CUTOFF" || (!canEditDay && phase !== "UPCOMING")) {
      const shown = saved ? displayStatus(saved.status) : (date < now.date ? "Pending" : "Pending");
      return '<div class="' + cls + '" data-slot-key="' + esc(key) + '">' +
        '<div class="tt-time">' + esc(formatSlotLabel(slot.start, slot.end)) + "</div>" +
        "<h4>" + esc(title) + "</h4>" +
        '<p class="desc">' + esc(slot.details || "") + "</p>" +
        '<span class="status-pill ' + statusTone(shown) + '">' + esc(shown) + "</span>" +
        '<p class="muted">' + (phase === "CUTOFF" ? "The end-of-day cutoff has passed. This task is locked." : "This day is read only.") + "</p>" +
        "</div>";
    }

    const upcoming = phase === "UPCOMING";
    const overdue = phase === "OVERDUE";
    const doneDisabled = upcoming || (overdue && !reasonReady);
    const notDoneDisabled = upcoming;
    const submitDisabled = upcoming || (overdue && !reasonReady);
    return '<div class="' + cls + '" data-slot-key="' + esc(key) + '">' +
      '<div class="tt-time">' + esc(formatSlotLabel(slot.start, slot.end)) + (isCurrent ? " · Now" : "") + (overdue ? " · Overdue" : "") + (upcoming ? " · Upcoming" : "") + "</div>" +
      "<h4>" + esc(unlocked ? title : slot.task) + "</h4>" +
      '<p class="desc">' + esc(slot.details || "") + "</p>" +
      (unlocked ? '<p class="muted">An administrator unlocked this task. You can submit it again.</p>' : "") +
      (overdue ? '<p class="overdue-msg">This task is overdue. Write why it was not done on time, then submit.</p>' : "") +
      (overdue ? '<textarea data-notes maxlength="1000" placeholder="Reason required, at least ' + minReasonLength() + ' characters">' + esc(notes) + "</textarea>" : "") +
      '<div class="tt-actions">' +
      '<button type="button" class="btn-done' + (status === "Done" ? " active" : "") + '" data-status="Done" ' + (doneDisabled ? "disabled" : "") + ">Done</button>" +
      '<button type="button" class="btn-notdone' + (status === "Not Done" ? " active" : "") + '" data-status="Not Done" ' + (notDoneDisabled ? "disabled" : "") + ">Not Done</button>" +
      "</div>" +
      (overdue ? "" : '<textarea data-notes maxlength="1000" placeholder="' + (status === "Not Done" ? "Reason required, at least " + minReasonLength() + " characters" : "Notes (optional for Done)") + '" ' + (upcoming ? "disabled" : "") + ">" + esc(notes) + "</textarea>") +
      '<button type="button" class="primary full" data-submit-slot="' + esc(slot.id) + '" ' + (submitDisabled ? "disabled" : "") + ">Submit</button>" +
      (upcoming ? '<p class="muted">This task has not started. Done and Not Done are locked.</p>' : "") +
      (phase === "ACTIVE" ? '<p class="muted">You can submit this task now.</p>' : "") +
      "</div>";
  }).join("");
}

function submittedRow(slot, saved, title, key, cls) {
  const shown = displayStatus(saved?.status);
  return '<div class="' + cls + '" data-slot-key="' + esc(key) + '">' +
    '<div class="tt-time">' + esc(formatSlotLabel(slot.start, slot.end)) + "</div>" +
    "<h4>" + esc(title) + "</h4>" +
    '<p class="desc">' + esc(slot.details || "") + "</p>" +
    '<span class="status-pill ' + statusTone(shown) + '">' + esc(shown) + "</span>" +
    (saved?.notes ? '<p class="desc">' + esc(saved.notes) + "</p>" : "") +
    '<p class="muted">Submitted ' + esc(fmtStamp(saved?.submittedAt || saved?.updatedAt || saved?.createdAt)) + "</p>" +
    (saved?.minutesLate !== "" && saved?.minutesLate != null ? '<p class="muted">' + esc(String(saved.minutesLate)) + " minutes late</p>" : "") +
    (saved?.flag ? '<p class="muted">' + esc(saved.flag) + "</p>" : "") +
    '<p class="muted">This task is locked. Only an administrator can unlock it.</p>' +
    "</div>";
}

function renderHome() {
  const h = zonedNow(tz()).minutes / 60;
  $("welcomeTitle").textContent =
    (h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening") +
    ", " + currentUser.name.split(" ")[0];
  $("welcomeSubtitle").textContent =
    currentUser.role === "admin"
      ? "Manage companies, teams, timetables, and daily work reports."
      : "Complete today's timetable and keep your progress up to date.";
  $("todayLabel").textContent = fmtDate(today());
  $("workFormTitle").textContent = currentUser.role === "member" ? "Add extra task" : "Submit daily work";
  renderStats();
  renderMemberTimetable();
  renderRecent();
}

function adminDayRows(date, member) {
  const weekday = weekdayForDate(date, tz());
  const slots = slotsForMemberDay(state.slots, member.name, weekday);
  const rows = slots.map(slot => {
    const saved = findSlotReport(member.id, date, slot);
    const status = saved ? displayStatus(saved.status) : "Pending";
    return {
      date,
      member,
      memberId: member.id,
      weekday,
      timeSlot: formatSlotLabel(slot.start, slot.end),
      timeKey: slotKey(slot),
      slotId: slot.id,
      reportId: saved?.id || "",
      title: saved?.title || slot.task,
      status,
      notes: saved?.status === "Missed" && saved?.notes === "Missed" ? "" : (saved?.notes || ""),
      slotEnd: format12h(saved?.slotEnd || slot.end),
      submittedAt: saved?.submittedAt || (saved && saved.status !== "Missed" ? (saved.updatedAt || saved.createdAt) : ""),
      minutesLate: saved && saved.minutesLate !== "" && saved.minutesLate != null ? saved.minutesLate : "",
      flag: saved?.flag || "",
      unlocked: !!saved?.unlocked,
      phone: member.phone,
      extra: false
    };
  });
  const keys = new Set(rows.map(r => r.timeKey));
  state.reports.filter(r => r.memberId === member.id && r.workDate === date && r.timeSlot && !r.isExtra && !keys.has(r.timeSlot)).forEach(saved => {
    rows.push({
      date,
      member,
      memberId: member.id,
      weekday: saved.weekday || weekday,
      timeSlot: saved.timeSlot,
      timeKey: saved.timeSlot,
      slotId: saved.slotId || "",
      reportId: saved.id,
      title: saved.title,
      status: displayStatus(saved.status),
      notes: saved.status === "Missed" && saved.notes === "Missed" ? "" : (saved.notes || ""),
      slotEnd: saved.slotEnd ? format12h(saved.slotEnd) : "",
      submittedAt: saved.submittedAt || saved.updatedAt || saved.createdAt,
      minutesLate: saved.minutesLate,
      flag: saved.flag || "",
      unlocked: !!saved.unlocked,
      phone: member.phone,
      extra: false
    });
  });
  return rows;
}

function weekDates(dateStr) {
  const order = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const idx = Math.max(0, order.indexOf(weekdayForDate(dateStr, tz())));
  const start = new Date(dateStr + "T12:00:00Z");
  start.setUTCDate(start.getUTCDate() - idx);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setUTCDate(start.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}

function summarizeRows(rows) {
  const total = rows.length;
  const onTime = rows.filter(r => r.status === "Done (On Time)").length;
  const late = rows.filter(r => r.status === "Done (Late)").length;
  const notDone = rows.filter(r => r.status === "Not Done").length;
  const missed = rows.filter(r => r.status === "Missed" && !String(r.flag || "").includes("Excused")).length;
  return {
    onTimePct: total ? Math.round((onTime / total) * 100) : 0,
    late,
    notDone,
    missed,
    total
  };
}

function rowIsFlagged(row) {
  return row.status === "Done (Late)" || row.status === "Missed" || String(row.flag || "").includes("Bulk submitted");
}

function adminFilteredRows() {
  const date = $("filterDate").value;
  const emp = $("filterEmployee").value;
  const status = $("filterStatus")?.value || "";
  const flaggedOnly = !!$("filterFlagged")?.checked;
  const members = emp ? companyMembersOnly().filter(m => m.id === emp) : companyMembersOnly();
  const dates = date ? [date] : [...new Set(state.reports.map(r => r.workDate).concat([today()]))].sort();
  const rows = [];
  for (const d of dates) {
    for (const m of members) rows.push(...adminDayRows(d, m));
  }
  return rows.filter(r => {
    if (status && r.status !== status) return false;
    if (flaggedOnly && !rowIsFlagged(r)) return false;
    return true;
  });
}

function renderReports() {
  let list = visibleReports();
  const date = $("filterDate").value;
  const emp = $("filterEmployee").value;
  if (date) list = list.filter(r => r.workDate === date);
  if (currentUser.role === "admin" && emp) list = list.filter(r => r.memberId === emp);
  applyReportsMode();

  if (currentUser.role === "admin") {
    const reportDate = date || today();
    const pickPrompt = $("reportsPickPrompt");
    const excelWrap = $("reportsExcelWrap");
    const excelTable = $("reportsExcelTable");
    $("reportsList").innerHTML = "";
    $("reportsList").classList.add("hidden");

    if (!emp) {
      $("completionList").innerHTML = companyMembersOnly().map(m => {
        const day = summarizeRows(adminDayRows(reportDate, m));
        const week = summarizeRows(weekDates(reportDate).flatMap(d => adminDayRows(d, m)));
        return '<div class="item-card completion-card"><b>' + esc(m.name) + "</b>" +
          "<small>" + esc(memberTimezone(m)) + "</small>" +
          "<small>Day " + fmtDate(reportDate) + ": " + day.onTimePct + "% on time · " + day.late + " late · " + day.notDone + " not done · " + day.missed + " missed</small>" +
          "<small>Week: " + week.onTimePct + "% on time · " + week.late + " late · " + week.notDone + " not done · " + week.missed + " missed</small></div>";
      }).join("");
      pickPrompt?.classList.remove("hidden");
      excelWrap?.classList.add("hidden");
      $("emptyReports").classList.add("hidden");
      if ($("auditList")) {
        $("auditList").innerHTML = (state.audit || []).length
          ? state.audit.map(a =>
              '<div class="item-card"><b>' + esc(a.changedBy) + "</b><small>" + esc(a.field) + ": " +
              esc(a.oldValue || "—") + " → " + esc(a.newValue || "—") + "</small><small>" + esc(fmtStamp(a.changedAt)) + "</small></div>"
            ).join("")
          : '<p class="muted">No admin changes yet.</p>';
      }
      return;
    }

    const member = companyMembersOnly().find(m => m.id === emp);
    const zone = memberTimezone(member);
    const day = summarizeRows(adminDayRows(reportDate, member));
    const week = summarizeRows(weekDates(reportDate).flatMap(d => adminDayRows(d, member)));
    $("completionList").innerHTML =
      '<div class="item-card completion-card"><b>' + esc(member.name) + "</b>" +
      "<small>Timezone: " + esc(zone) + "</small>" +
      "<small>Day " + fmtDate(reportDate) + ": " + day.onTimePct + "% on time · " + day.late + " late · " + day.notDone + " not done · " + day.missed + " missed</small>" +
      "<small>Week: " + week.onTimePct + "% on time · " + week.late + " late · " + week.notDone + " not done · " + week.missed + " missed</small></div>";

    const statusFilter = $("filterStatus")?.value || "";
    const flaggedOnly = !!$("filterFlagged")?.checked;
    const rows = adminFilteredRows()
      .filter(r => r.memberId === emp && (!date || r.date === date))
      .filter(r => (!statusFilter || r.status === statusFilter) && (!flaggedOnly || rowIsFlagged(r)));
    const extras = list.filter(r => (r.isExtra || !r.timeSlot) && r.memberId === emp);

    pickPrompt?.classList.add("hidden");
    excelWrap?.classList.remove("hidden");
    const header = ["Date", "Employee name", "Phone", "Weekday", "Time slot", "Task title", "Status", "Reason / Notes", "Slot end time", "Submitted at (full date and time)", "Minutes late", "Flag", "Actions"];
    const body = rows.map(r => {
      const tone = statusTone(r.status);
      const actions =
        (r.reportId ? '<button type="button" class="outline" data-admin-unlock="' + esc(r.reportId) + '">Unlock</button>' : "") +
        '<button type="button" class="outline" data-admin-edit="' + esc(r.reportId) + '" data-member="' + esc(r.memberId) + '" data-date="' + esc(r.date) + '" data-slot="' + esc(r.slotId) + '" data-status="' + esc(r.status) + '">Edit</button>' +
        (r.status === "Missed" && r.reportId ? '<button type="button" class="outline" data-admin-excuse="' + esc(r.reportId) + '">Excuse</button>' : "");
      return "<tr class=\"excel-" + tone + "\">" +
        "<td>" + esc(r.date) + "</td>" +
        "<td>" + esc(r.member.name) + "</td>" +
        "<td>" + esc(r.phone || r.member.phone) + "</td>" +
        "<td>" + esc(r.weekday) + "</td>" +
        "<td>" + esc(r.timeSlot) + "</td>" +
        "<td>" + esc(r.title) + "</td>" +
        '<td><span class="status-pill ' + tone + '">' + esc(r.status) + "</span>" + (r.unlocked ? " · Unlocked" : "") + "</td>" +
        "<td>" + esc(r.notes || "") + "</td>" +
        "<td>" + esc(r.slotEnd || "") + "</td>" +
        "<td>" + esc(r.submittedAt ? fmtStamp(r.submittedAt, zone) : "") + "</td>" +
        "<td>" + esc(r.minutesLate === "" || r.minutesLate == null ? "" : String(r.minutesLate)) + "</td>" +
        "<td>" + esc(r.flag || "") + "</td>" +
        '<td class="excel-actions">' + actions + "</td></tr>";
    }).concat(extras.map(r =>
      "<tr>" +
      "<td>" + esc(r.workDate) + "</td>" +
      "<td>" + esc(r.memberName) + "</td>" +
      "<td>" + esc(member.phone) + "</td>" +
      "<td>" + esc(r.weekday || weekdayForDate(r.workDate, zone)) + "</td>" +
      "<td>Extra</td>" +
      "<td>" + esc(r.title) + "</td>" +
      "<td>" + esc(r.status || "Done") + "</td>" +
      "<td>" + esc(r.notes || r.description || "") + "</td>" +
      "<td></td>" +
      "<td>" + esc(fmtStamp(r.submittedAt || r.updatedAt || r.createdAt, zone)) + "</td>" +
      "<td></td><td></td><td></td></tr>"
    ));

    if (excelTable) {
      excelTable.innerHTML = "<thead><tr>" + header.map(h => "<th>" + esc(h) + "</th>").join("") + "</tr></thead><tbody>" +
        (body.length ? body.join("") : '<tr><td colspan="13">No rows for this member and filter.</td></tr>') +
        "</tbody>";
    }
    $("emptyReports").classList.toggle("hidden", rows.length + extras.length > 0);

    if ($("auditList")) {
      $("auditList").innerHTML = (state.audit || []).length
        ? state.audit.map(a =>
            '<div class="item-card"><b>' + esc(a.changedBy) + "</b><small>" + esc(a.field) + ": " +
            esc(a.oldValue || "—") + " → " + esc(a.newValue || "—") + "</small><small>" + esc(fmtStamp(a.changedAt)) + "</small></div>"
          ).join("")
        : '<p class="muted">No admin changes yet.</p>';
    }
    return;
  }

  $("completionList").innerHTML = "";
  $("reportsPickPrompt")?.classList.add("hidden");
  $("reportsExcelWrap")?.classList.add("hidden");
  list.sort((a, b) => b.workDate.localeCompare(a.workDate) || String(b.createdAt).localeCompare(String(a.createdAt)));
  $("reportsList").innerHTML = list.map(r => {
    const cls = r.status === "Not Done" ? " notdone" : "";
    return '<div class="item-card' + cls + '"><b>' + esc(r.title) + '</b><span class="desc">' + esc(r.notes || r.description) +
      '</span><div class="item-meta">' +
      (r.status ? '<span class="status-pill ' + (r.status === "Done" ? "done" : "notdone") + '">' + esc(r.status) + "</span>" : "") +
      (r.timeSlot ? "<span>" + esc(r.timeSlot) + "</span>" : "") +
      "<span>" + fmtDate(r.workDate) + "</span><span>" + fmtTime(r.updatedAt || r.createdAt) + "</span></div></div>";
  }).join("");
  $("emptyReports").classList.toggle("hidden", list.length > 0);
  $("reportsList").classList.toggle("hidden", !list.length);
}

function fillTimezoneSelect() {
  const current = state.settings.timezone || DEFAULT_TZ;
  $("timezoneSelect").innerHTML = timezoneOptionsHtml(current);
}

function employeeSelectHtml(includeAll = true) {
  return (includeAll ? '<option value="ALL">ALL</option>' : "") +
    companyMembersOnly().map(m => '<option value="' + esc(m.name) + '">' + esc(m.name) + "</option>").join("");
}

const ADMIN_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function adminRowsForSelection(employee, day) {
  const applies = s => s.day === "Daily" || s.day === day;
  if (employee === "ALL") {
    return state.slots
      .filter(s => s.employeeKey === "ALL" && applies(s))
      .sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start) || a.task.localeCompare(b.task));
  }
  const dayRows = state.slots.filter(applies);
  const specific = dayRows.filter(s => s.employeeKey === employee);
  const shared = dayRows.filter(s => s.employeeKey === "ALL");
  const used = new Set(specific.map(s => s.start + "|" + s.end));
  return [...specific, ...shared.filter(s => !used.has(s.start + "|" + s.end))]
    .sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start) || a.task.localeCompare(b.task));
}

function renderTimetableAdmin() {
  fillTimezoneSelect();
  $("slotEmployee").innerHTML = employeeSelectHtml(true);
  $("copyEmployee").innerHTML = employeeSelectHtml(true);
  $("slotDay").innerHTML = DAY_OPTIONS.map(d => '<option value="' + d + '">' + d + "</option>").join("");
  $("copyFromDay").innerHTML = DAY_OPTIONS.map(d => '<option value="' + d + '">' + d + "</option>").join("");
  $("copyToDays").innerHTML = ADMIN_DAYS.concat(["Daily"]).map(d =>
    '<label class="choice"><input type="checkbox" name="copyTo" value="' + d + '"> ' + d + "</label>"
  ).join("");

  const empFilter = $("slotFilterEmployee");
  const dayFilter = $("slotFilterDay");
  const oldEmp = empFilter.value;
  const oldDay = dayFilter.value;
  empFilter.innerHTML = '<option value="ALL">ALL employees</option>' +
    companyMembersOnly().map(m => '<option value="' + esc(m.name) + '">' + esc(m.name) + "</option>").join("");
  dayFilter.innerHTML = ADMIN_DAYS.map(d => '<option value="' + d + '">' + d + "</option>").join("");
  empFilter.value = oldEmp && [...empFilter.options].some(o => o.value === oldEmp) ? oldEmp : "ALL";
  const todayName = weekdayForDate(today(), tz());
  dayFilter.value = ADMIN_DAYS.includes(oldDay) ? oldDay : (ADMIN_DAYS.includes(todayName) ? todayName : "Monday");

  const rows = adminRowsForSelection(empFilter.value, dayFilter.value);
  $("slotAdminList").innerHTML = rows.length
    ? rows.map(s =>
        '<div class="item-card slot-admin-card"><b>' + esc(s.task) + "</b>" +
        '<div class="slot-fields"><span>Start</span><b>' + esc(format12h(s.start)) + "</b>" +
        "<span>End</span><b>" + esc(format12h(s.end)) + "</b>" +
        "<span>Task</span><b>" + esc(s.task) + "</b>" +
        "<span>Details</span><b>" + esc(s.details || "—") + "</b></div>" +
        '<div class="item-meta"><span>' + esc(s.employeeKey === "ALL" ? "ALL employees" : s.employeeKey) +
        "</span><span>" + esc(s.day) + "</span></div>" +
        '<div class="row-actions">' +
        '<button type="button" class="outline" data-edit-slot="' + esc(s.id) + '">Edit</button>' +
        '<button type="button" class="danger-btn" data-delete-slot="' + esc(s.id) + '">Delete</button></div></div>'
      ).join("")
    : '<div class="empty"><div>◷</div><b>No tasks for this day</b><p>Upload a timetable or add a task manually.</p></div>';
}

function renderOrg() {
  const backBtn = $("orgBackBtn");
  const addBtn = $("orgAddBtn");
  const title = $("orgTitle");
  const subtitle = $("orgSubtitle");
  const list = $("orgList");
  const empty = $("emptyOrg");

  if (orgLevel === "companies") {
    backBtn.classList.add("hidden");
    title.textContent = "Companies";
    subtitle.textContent = "Add a company, then create teams inside it.";
    addBtn.textContent = "＋ Add";
    $("pageTitle").textContent = "Companies";

    const rows = state.companies;
    list.innerHTML = rows.map(c => {
      const teamCount = teamsForCompany(c.id).length;
      return '<div class="item-card org-row">' +
        '<button type="button" class="nav-card" data-open-company="' + esc(c.id) + '">' +
        '<div class="nav-card-main"><b>' + esc(c.name) + "</b><small>" + teamCount + " team" + (teamCount === 1 ? "" : "s") +
        '</small></div><span class="chevron">›</span></button>' +
        '<button type="button" class="danger-btn" data-delete-company="' + esc(c.id) + '" aria-label="Delete company">Delete</button></div>';
    }).join("");
    empty.classList.toggle("hidden", rows.length > 0);
    list.classList.toggle("hidden", !rows.length);
    $("emptyOrgTitle").textContent = "No companies yet";
    $("emptyOrgText").textContent = "Add your first company to get started.";
  } else if (orgLevel === "teams") {
    const company = getCompany(selectedCompanyId);
    backBtn.classList.remove("hidden");
    title.textContent = company ? company.name : "Teams";
    subtitle.textContent = "Teams inside this company.";
    addBtn.textContent = "＋ Team";
    $("pageTitle").textContent = "Teams";

    const rows = teamsForCompany(selectedCompanyId);
    list.innerHTML = rows.map(t => {
      const memberCount = membersForTeam(t.id).length;
      return '<div class="item-card org-row">' +
        '<button type="button" class="nav-card" data-open-team="' + esc(t.id) + '">' +
        '<div class="nav-card-main"><b>' + esc(t.name) + "</b><small>" + memberCount + " member" + (memberCount === 1 ? "" : "s") +
        '</small></div><span class="chevron">›</span></button>' +
        '<button type="button" class="danger-btn" data-delete-team="' + esc(t.id) + '" aria-label="Delete team">Delete</button></div>';
    }).join("");
    empty.classList.toggle("hidden", rows.length > 0);
    list.classList.toggle("hidden", !rows.length);
    $("emptyOrgTitle").textContent = "No teams yet";
    $("emptyOrgText").textContent = "Add a team inside this company.";
  } else {
    const team = getTeam(selectedTeamId);
    const company = team ? getCompany(team.companyId) : null;
    backBtn.classList.remove("hidden");
    title.textContent = team ? team.name : "Members";
    subtitle.textContent = company ? company.name + " · Team members" : "Team members";
    addBtn.textContent = "＋ Member";
    $("pageTitle").textContent = "Members";

    const rows = membersForTeam(selectedTeamId);
    list.innerHTML = rows.map(m =>
      '<div class="item-card member-card"><div class="avatar">' + esc(m.name.slice(0, 1).toUpperCase()) +
      '</div><div class="meta"><b>' + esc(m.name) + "</b><small>" + esc(m.phone) + " · Added " +
      fmtDate(String(m.addedAt).slice(0, 10)) + '</small>' +
      '<label class="member-tz-label">Timezone<select class="member-tz" data-member-timezone="' + esc(m.id) + '" aria-label="Timezone for ' + esc(m.name) + '">' +
      timezoneOptionsHtml(memberTimezone(m)) +
      "</select></label></div>" +
      '<button type="button" class="danger-btn" data-delete-member="' + esc(m.id) + '" aria-label="Delete member">Delete</button></div>'
    ).join("");
    empty.classList.toggle("hidden", rows.length > 0);
    list.classList.toggle("hidden", !rows.length);
    $("emptyOrgTitle").textContent = "No members yet";
    $("emptyOrgText").textContent = "Add a member to this team.";
  }

  if (currentUser) writeSession(currentUser.id, "company");
}

function openCompany(id) {
  selectedCompanyId = id;
  selectedTeamId = null;
  orgLevel = "teams";
  renderOrg();
}

function openTeam(id) {
  selectedTeamId = id;
  orgLevel = "members";
  renderOrg();
}

function orgGoBack() {
  if (orgLevel === "members") {
    orgLevel = "teams";
    selectedTeamId = null;
  } else if (orgLevel === "teams") {
    orgLevel = "companies";
    selectedCompanyId = null;
  }
  renderOrg();
}

function renderAll() {
  renderHome();
  refreshEmployeeFilter();
  if (activeView === "reports") renderReports();
  if (activeView === "company") renderOrg();
  if (activeView === "timetables") renderTimetableAdmin();
  if (activeView === "myTimetable") renderMyTimetable();
  if (activeView === "settings") renderSettings();
}

function renderSettings() {
  if (currentUser?.role !== "admin" || !$("settingsForm")) return;
  fillTimezoneSelect();
  if ($("settingsTimezone")) {
    $("settingsTimezone").innerHTML = $("timezoneSelect") ? $("timezoneSelect").innerHTML : "";
    $("settingsTimezone").value = tz();
  }
  $("settingGrace").value = state.settings.grace_minutes || "15";
  $("settingCutoff").value = state.settings.cutoff_time || "23:59";
  $("settingReason").value = state.settings.min_reason_length || "10";
  $("settingBulk").value = state.settings.bulk_threshold || "4";
  $("settingBulkWindow").value = state.settings.bulk_window_minutes || "3";
}

function refreshEmployeeFilter() {
  const s = $("filterEmployee");
  const old = s.value;
  s.innerHTML = '<option value="">Select a member</option>' + companyMembersOnly().map(m =>
    '<option value="' + esc(m.id) + '">' + esc(m.name) + " · " + esc(memberTimezone(m)) + "</option>"
  ).join("");
  s.value = old;
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function exportCSV() {
  const date = $("filterDate").value;
  const emp = $("filterEmployee").value;
  const members = currentUser.role === "admin"
    ? (emp ? companyMembersOnly().filter(m => m.id === emp) : companyMembersOnly())
    : [currentUser];
  const rows = [["Date", "Employee name", "Phone", "Weekday", "Time slot", "Task title", "Status", "Reason / Notes", "Slot end time", "Submitted at (full date and time)", "Minutes late", "Flag"]];
  const exported = currentUser.role === "admin"
    ? adminFilteredRows()
    : members.flatMap(m => (date ? [date] : [...new Set(state.reports.map(r => r.workDate).concat([today()]))]).flatMap(d => adminDayRows(d, m)));

  for (const r of exported) {
    const zone = memberTimezone(r.member);
    rows.push([
      r.date,
      r.member.name,
      r.phone || r.member.phone,
      r.weekday,
      r.timeSlot,
      r.title,
      r.status,
      r.notes,
      r.slotEnd,
      r.submittedAt ? fmtStamp(r.submittedAt, zone) : "",
      r.minutesLate === "" || r.minutesLate == null ? "" : r.minutesLate,
      r.flag || ""
    ]);
  }

  for (const m of members) {
    const extraList = state.reports.filter(rep =>
      rep.memberId === m.id &&
      (rep.isExtra || !rep.timeSlot) &&
      (!date || rep.workDate === date)
    );
    for (const r of extraList) {
      rows.push([
        r.workDate,
        r.memberName,
        m.phone,
        r.weekday || weekdayForDate(r.workDate, tz()),
        r.timeSlot || "Extra",
        r.title,
        r.status || "Done",
        r.notes || r.description,
        "",
        fmtStamp(r.submittedAt || r.updatedAt || r.createdAt),
        "",
        r.flag || ""
      ]);
    }
  }

  if (window.XLSX) {
    const sheet = window.XLSX.utils.aoa_to_sheet(rows);
    const book = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(book, sheet, "Reports");
    const out = window.XLSX.write(book, { bookType: "xlsx", type: "array" });
    downloadBlob(
      "work-reports-" + today() + ".xlsx",
      new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
    );
  } else {
    const csv = rows.map(row => row.map(v => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(",")).join("\r\n");
    downloadBlob("work-reports-" + today() + ".csv", new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  }
  toast("Excel file exported.");
}

function openModal(id) {
  $(id).classList.remove("hidden");
}

function closeModal(id) {
  $(id).classList.add("hidden");
  const form = $(id).querySelector("form");
  if (form) form.reset();
}

async function parseUploadFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv")) {
    return parseCsv(await file.text());
  }
  if (!window.XLSX) throw new Error("Excel reader is not available.");
  const buf = await file.arrayBuffer();
  const wb = window.XLSX.read(buf, { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  return window.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
}

$("loginPeople").addEventListener("click", e => {
  const btn = e.target.closest("[data-person-id]");
  if (!btn) return;
  $("loginName").value = btn.dataset.personId;
  refreshLoginOptions();
});

$("loginForm").addEventListener("submit", e => {
  e.preventDefault();
  const person = allPeople().find(p => p.id === $("loginName").value);
  if (!person) return toast("Please select your name.");
  if (person.phone !== $("loginPhone").value.trim()) return toast("Phone number does not match this profile.");
  login(person.id);
});

$("workForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!currentUser || currentUser.role !== "member") return;
  const title = $("workTitle").value.trim();
  const description = $("workDescription").value.trim();
  const workDate = $("workDate").value;
  if (!title || !description || !workDate) return toast("Please complete all fields.");
  const report = {
    id: newId(),
    memberId: currentUser.id,
    memberName: currentUser.name,
    title,
    description,
    workDate,
    createdAt: new Date().toISOString(),
    phone: currentUser.phone,
    weekday: weekdayForDate(workDate, tz()),
    timeSlot: null,
    status: "Done",
    notes: description,
    isExtra: true,
    updatedAt: new Date().toISOString()
  };
  try {
    await insertReport(report);
    await refreshFromNeon();
    $("workForm").reset();
    $("workDate").value = today();
    renderAll();
    toast("Extra task submitted.");
  } catch (err) {
    console.error(err);
    toast("Could not save report. Please try again.");
  }
});

$("timetableDate")?.addEventListener("change", renderMemberTimetable);

$("homeTimetableDays")?.addEventListener("click", e => {
  const btn = e.target.closest("[data-home-day]");
  if (!btn || !$("timetableDate")) return;
  $("timetableDate").value = dateForWeekday(btn.dataset.homeDay);
  renderMemberTimetable();
});

$("myTimetableDays")?.addEventListener("click", e => {
  const btn = e.target.closest("[data-my-day]");
  if (!btn) return;
  myTimetableDay = btn.dataset.myDay;
  renderMyTimetable();
});

$("timetableList")?.addEventListener("input", e => {
  const row = e.target.closest(".tt-row");
  if (!row || !e.target.matches("[data-notes]")) return;
  const draftKey = $("timetableDate").value + "|" + row.dataset.slotKey;
  slotDraft[draftKey] = { ...(slotDraft[draftKey] || {}), notes: e.target.value };
  if (!row.classList.contains("overdue")) return;
  const ready = e.target.value.trim().length >= minReasonLength();
  const doneBtn = row.querySelector("[data-status='Done']");
  const submitBtn = row.querySelector("[data-submit-slot]");
  if (doneBtn) doneBtn.disabled = !ready;
  if (submitBtn) submitBtn.disabled = !ready;
});

$("timetableList")?.addEventListener("click", async e => {
  const row = e.target.closest(".tt-row");
  if (!row) return;
  const key = row.dataset.slotKey;
  const date = $("timetableDate").value;
  const draftKey = date + "|" + key;
  if (e.target.dataset.status) {
    if (e.target.disabled) return;
    slotDraft[draftKey] = { ...(slotDraft[draftKey] || {}), status: e.target.dataset.status };
    const notesEl = row.querySelector("[data-notes]");
    if (notesEl) slotDraft[draftKey].notes = notesEl.value;
    renderMemberTimetable();
    return;
  }
  const explainId = e.target.dataset.explainMissed;
  if (explainId) {
    try {
      await saveMissedExplanation(currentUser.id, explainId, row.querySelector("[data-notes]")?.value || "");
      await refreshFromNeon();
      renderAll();
      toast("Explanation saved.");
    } catch (err) {
      console.error(err);
      toast("Could not save the explanation. Check your connection and try again.");
    }
    return;
  }
  const submitId = e.target.dataset.submitSlot;
  if (!submitId) return;
  if (submittingSlots.has(draftKey)) return;
  if (date !== today()) return toast("Only today can be submitted.");
  const weekday = weekdayForDate(date, tz());
  const slot = slotsForMemberDay(state.slots, currentUser.name, weekday).find(s => s.id === submitId);
  if (!slot) return;
  const saved = findSlotReport(currentUser.id, date, slot);
  const phase = slotPhase(slot, date, saved, clockNow());
  const status = slotDraft[draftKey]?.status || "";
  const notes = (row.querySelector("[data-notes]")?.value || "").trim();
  if (phase === "UPCOMING") return toast("This slot has not started yet.");
  if (phase === "CUTOFF" || phase === "MISSED" || phase === "PAST") return toast("This task is locked.");
  if (phase === "SUBMITTED") return toast("This task is already submitted and locked.");
  if (!status) return toast("Choose Done or Not Done.");
  if ((phase === "OVERDUE" || status === "Not Done") && notes.length < minReasonLength()) {
    return toast(phase === "OVERDUE"
      ? "This task is overdue. Write why it was not done on time, then submit."
      : "Write a reason of at least " + minReasonLength() + " characters when marking Not Done.");
  }
  submittingSlots.add(draftKey);
  e.target.disabled = true;
  try {
    await syncServerClock();
    const statusSaved = await submitSlotReport({
      id: newId(),
      memberId: currentUser.id,
      workDate: date,
      slotId: slot.id,
      action: status,
      notes
    });
    delete slotDraft[draftKey];
    await refreshFromNeon();
    renderAll();
    toast(statusSaved ? "Saved as " + statusSaved + "." : "Saved.");
  } catch (err) {
    console.error(err);
    toast(saveErrorMessage(err));
    e.target.disabled = false;
  } finally {
    submittingSlots.delete(draftKey);
  }
});

$("reportsList")?.addEventListener("click", async e => {
  if (currentUser?.role !== "admin") return;
  const unlockId = e.target.dataset.adminUnlock;
  const excuseId = e.target.dataset.adminExcuse;
  const editBtn = e.target.closest("[data-admin-edit]");
  try {
    if (unlockId) {
      await adminChangeReport(unlockId, "unlock", "", "", currentUser.name);
      await refreshFromNeon();
      renderReports();
      toast("Slot unlocked.");
      return;
    }
    if (excuseId) {
      await adminChangeReport(excuseId, "excuse", "", "", currentUser.name);
      await refreshFromNeon();
      renderReports();
      toast("Missed slot excused.");
      return;
    }
    if (editBtn) {
      const next = prompt("New status: Done (On Time), Done (Late), Not Done, Missed, or Pending", editBtn.dataset.status || "Pending");
      if (!next) return;
      const status = next.trim();
      if (!["Done (On Time)", "Done (Late)", "Not Done", "Missed", "Pending"].includes(status)) {
        return toast("Use Done (On Time), Done (Late), Not Done, Missed, or Pending.");
      }
      if (editBtn.dataset.adminEdit) {
        const current = state.reports.find(r => r.id === editBtn.dataset.adminEdit);
        await adminChangeReport(editBtn.dataset.adminEdit, "edit", status, current?.notes || "", currentUser.name);
      } else {
        await adminSetSlotStatus({
          id: newId(),
          memberId: editBtn.dataset.member,
          workDate: editBtn.dataset.date,
          slotId: editBtn.dataset.slot,
          status,
          notes: "",
          adminName: currentUser.name
        });
      }
      await refreshFromNeon();
      renderReports();
      toast("Status updated.");
    }
  } catch (err) {
    console.error(err);
    toast("Could not save the admin change.");
  }
});

$("settingsForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  if (currentUser?.role !== "admin") return;
  const grace = String(Math.max(0, Number($("settingGrace").value) || 0));
  const cutoff = $("settingCutoff").value || "23:59";
  const reason = String(Math.max(1, Number($("settingReason").value) || 10));
  const bulk = String(Math.max(2, Number($("settingBulk").value) || 4));
  const windowMins = String(Math.max(1, Number($("settingBulkWindow").value) || 3));
  const zone = $("settingsTimezone")?.value || tz();
  try {
    await saveSetting("grace_minutes", grace);
    await saveSetting("cutoff_time", cutoff);
    await saveSetting("min_reason_length", reason);
    await saveSetting("bulk_threshold", bulk);
    await saveSetting("bulk_window_minutes", windowMins);
    await saveTimezone(zone);
    await refreshFromNeon();
    renderSettings();
    toast("Settings saved.");
  } catch (err) {
    console.error(err);
    toast("Could not save settings.");
  }
});

$("orgAddBtn").addEventListener("click", () => {
  if (orgLevel === "companies") openModal("companyModal");
  else if (orgLevel === "teams") openModal("teamModal");
  else {
    if ($("memberTimezone")) $("memberTimezone").innerHTML = timezoneOptionsHtml(DEFAULT_TZ);
    openModal("memberModal");
  }
});

$("orgBackBtn").addEventListener("click", orgGoBack);

$("orgList").addEventListener("click", async e => {
  const deleteCompanyBtn = e.target.closest("[data-delete-company]");
  const deleteTeamBtn = e.target.closest("[data-delete-team]");
  const deleteMemberBtn = e.target.closest("[data-delete-member]");
  const companyBtn = e.target.closest("[data-open-company]");
  const teamBtn = e.target.closest("[data-open-team]");

  if (deleteCompanyBtn) {
    e.preventDefault();
    const id = deleteCompanyBtn.dataset.deleteCompany;
    const company = getCompany(id);
    if (!company) return;
    if (!confirm('Delete company "' + company.name + '"? This also deletes its teams and members.')) return;
    try {
      await deleteCompany(id);
      if (selectedCompanyId === id) {
        selectedCompanyId = null;
        selectedTeamId = null;
        orgLevel = "companies";
      }
      await refreshFromNeon();
      refreshLoginOptions();
      renderOrg();
      renderStats();
      refreshEmployeeFilter();
      toast("Company deleted.");
    } catch (err) {
      console.error(err);
      toast("Could not delete company.");
    }
    return;
  }

  if (deleteTeamBtn) {
    e.preventDefault();
    const id = deleteTeamBtn.dataset.deleteTeam;
    const team = getTeam(id);
    if (!team) return;
    if (!confirm('Delete team "' + team.name + '"? This also deletes its members.')) return;
    try {
      await deleteTeam(id);
      if (selectedTeamId === id) {
        selectedTeamId = null;
        orgLevel = "teams";
      }
      await refreshFromNeon();
      refreshLoginOptions();
      renderOrg();
      renderStats();
      refreshEmployeeFilter();
      toast("Team deleted.");
    } catch (err) {
      console.error(err);
      toast("Could not delete team.");
    }
    return;
  }

  if (deleteMemberBtn) {
    e.preventDefault();
    const id = deleteMemberBtn.dataset.deleteMember;
    const member = state.members.find(m => m.id === id);
    if (!member || member.role === "admin") return;
    if (!confirm('Delete member "' + member.name + '"?')) return;
    try {
      await deleteMember(id);
      await refreshFromNeon();
      refreshLoginOptions();
      renderOrg();
      renderStats();
      refreshEmployeeFilter();
      toast("Member deleted.");
    } catch (err) {
      console.error(err);
      toast("Could not delete member.");
    }
    return;
  }

  if (companyBtn) openCompany(companyBtn.dataset.openCompany);
  if (teamBtn) openTeam(teamBtn.dataset.openTeam);
});

document.querySelectorAll("[data-close]").forEach(btn => {
  btn.addEventListener("click", () => closeModal(btn.dataset.close));
});

["companyModal", "teamModal", "memberModal", "slotModal", "copyDayModal"].forEach(id => {
  $(id)?.addEventListener("click", e => {
    if (e.target === $(id)) closeModal(id);
  });
});

$("companyForm").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("companyName").value.trim();
  if (!name) return toast("Enter a company name.");
  if (state.companies.some(c => c.name.toLowerCase() === name.toLowerCase())) {
    return toast("That company already exists.");
  }
  const company = { id: newId(), name, createdAt: new Date().toISOString() };
  try {
    await insertCompany(company);
    await refreshFromNeon();
    closeModal("companyModal");
    renderOrg();
    renderStats();
    toast("Company added.");
  } catch (err) {
    console.error(err);
    toast("Could not add company. Please try again.");
  }
});

$("teamForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!selectedCompanyId) return toast("Open a company first.");
  const name = $("teamName").value.trim();
  if (!name) return toast("Enter a team name.");
  if (teamsForCompany(selectedCompanyId).some(t => t.name.toLowerCase() === name.toLowerCase())) {
    return toast("That team already exists in this company.");
  }
  const team = {
    id: newId(),
    companyId: selectedCompanyId,
    name,
    createdAt: new Date().toISOString()
  };
  try {
    await insertTeam(team);
    await refreshFromNeon();
    closeModal("teamModal");
    renderOrg();
    toast("Team added.");
  } catch (err) {
    console.error(err);
    toast("Could not add team. Please try again.");
  }
});

$("memberForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!selectedTeamId) return toast("Open a team first.");
  const name = $("memberName").value.trim();
  const phone = $("memberPhone").value.trim();
  if (allPeople().some(m => m.phone === phone) || phone === "0000") {
    return toast("That phone number is already in use.");
  }
  const member = {
    id: newId(),
    name,
    phone,
    role: "member",
    teamId: selectedTeamId,
    timezone: $("memberTimezone")?.value || DEFAULT_TZ,
    addedAt: new Date().toISOString()
  };
  try {
    await insertMember(member);
    await refreshFromNeon();
    closeModal("memberModal");
    refreshLoginOptions();
    renderOrg();
    refreshEmployeeFilter();
    renderStats();
    toast("Member added.");
  } catch (err) {
    console.error(err);
    toast("Could not add member. Please try again.");
  }
});

$("downloadTemplateBtn")?.addEventListener("click", () => {
  if (window.XLSX) {
    const matrix = parseCsv(SAMPLE_TEMPLATE_CSV);
    const sheet = window.XLSX.utils.aoa_to_sheet(matrix);
    const book = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(book, sheet, "Timetable");
    const out = window.XLSX.write(book, { bookType: "xlsx", type: "array" });
    downloadBlob(
      "timetable-template.xlsx",
      new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
    );
    return;
  }
  downloadBlob("timetable-template.csv", new Blob([SAMPLE_TEMPLATE_CSV], { type: "text/csv;charset=utf-8" }));
});

$("timezoneSelect")?.addEventListener("change", async () => {
  try {
    await saveTimezone($("timezoneSelect").value);
    await refreshFromNeon();
    toast("Timezone saved.");
  } catch (err) {
    console.error(err);
    toast("Could not save timezone.");
  }
});

async function previewSelectedTimetableFile() {
  const file = $("timetableFile").files[0];
  if (!file) return toast("Choose a CSV or Excel file first.");
  try {
    const matrix = await parseUploadFile(file);
    const parsed = rowsToObjects(matrix);
    const result = validateTimetableRecords(parsed.records, state.members, parsed.missing);
    pendingUpload = result;
    const box = $("uploadPreview");
    box.classList.remove("hidden");
    box.innerHTML =
      "<b>Upload preview</b>" +
      (result.errors.length
        ? "<p>These rows will not be imported:</p>" + result.errors.map(e =>
            '<div class="preview-error">Row ' + e.rowNumber + ": " + esc(e.message) + "</div>"
          ).join("")
        : '<div class="preview-ok">All rows look valid.</div>') +
      "<p class=\"muted\">Valid rows ready: " + result.valid.length + "</p>" +
      result.valid.map(r =>
        '<div class="item-card"><b>' + esc(r.task) + "</b><div class=\"item-meta\"><span>" + esc(r.employeeKey) +
        "</span><span>" + esc(r.day) + "</span><span>" + esc(formatSlotLabel(r.start, r.end)) + "</span></div></div>"
      ).join("") +
      (result.valid.length
        ? '<p class="muted">Saving replaces the current timetable for the employees in this file, using these rows exactly as written.</p>' +
          '<button type="button" class="primary full" id="confirmReplaceBtn">Replace timetable for these employees</button>'
        : "");
    box.scrollIntoView({ block: "start" });
  } catch (err) {
    console.error(err);
    toast("Could not read that file.");
  }
}

async function importPendingUpload() {
  if (!pendingUpload) return;
  if (!pendingUpload.valid.length) return toast("There are no valid rows to import.");
  const keys = [...new Set(pendingUpload.valid.map(r => r.employeeKey))];
  if (!confirm("Replace the existing timetable for: " + keys.join(", ") + "? The uploaded rows will be saved exactly as written.")) return;
  await deleteTimetableForEmployees(keys);
  let added = 0;
  for (const row of pendingUpload.valid) {
    await insertTimetableSlot({
      id: newId(),
      employeeKey: row.employeeKey,
      day: row.day,
      start: row.start,
      end: row.end,
      task: row.task,
      details: row.details,
      createdAt: new Date().toISOString()
    });
    added++;
  }
  pendingUpload = null;
  $("timetableFile").value = "";
  await refreshFromNeon();
  renderTimetableAdmin();
  $("uploadPreview").classList.add("hidden");
  toast("Replaced timetable with " + added + " uploaded row(s).");
}

$("uploadTimetableBtn")?.addEventListener("click", () => {
  $("timetableFile").value = "";
  $("timetableFile").click();
});

$("timetableFile")?.addEventListener("change", previewSelectedTimetableFile);

$("uploadPreview")?.addEventListener("click", async e => {
  if (e.target.id === "confirmReplaceBtn") await importPendingUpload();
});

$("addSlotBtn")?.addEventListener("click", () => {
  $("slotModalTitle").textContent = "Add Task Manually";
  $("slotId").value = "";
  openModal("slotModal");
  $("slotEmployee").innerHTML = employeeSelectHtml(true);
  $("slotDay").innerHTML = DAY_OPTIONS.map(d => '<option value="' + d + '">' + d + "</option>").join("");
  $("slotEmployee").value = $("slotFilterEmployee").value || "ALL";
  $("slotDay").value = $("slotFilterDay").value || "Monday";
  $("slotStart").value = "";
  $("slotEnd").value = "";
  $("slotTask").value = "";
  $("slotDetails").value = "";
});

$("slotAdminList")?.addEventListener("click", async e => {
  const editId = e.target.dataset.editSlot;
  const delId = e.target.dataset.deleteSlot;
  if (editId) {
    const slot = state.slots.find(s => s.id === editId);
    if (!slot) return;
    openModal("slotModal");
    $("slotEmployee").innerHTML = employeeSelectHtml(true);
    $("slotDay").innerHTML = DAY_OPTIONS.map(d => '<option value="' + d + '">' + d + "</option>").join("");
    $("slotModalTitle").textContent = "Edit timetable row";
    $("slotId").value = slot.id;
    $("slotEmployee").value = slot.employeeKey;
    $("slotDay").value = slot.day;
    $("slotStart").value = slot.start;
    $("slotEnd").value = slot.end;
    $("slotTask").value = slot.task;
    $("slotDetails").value = slot.details || "";
  }
  if (delId) {
    if (!confirm("Delete this timetable row? Past reports will stay unchanged.")) return;
    await deleteTimetableSlot(delId);
    await refreshFromNeon();
    renderTimetableAdmin();
    toast("Row deleted.");
  }
});

$("slotForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const slot = {
    id: $("slotId").value || newId(),
    employeeKey: $("slotEmployee").value,
    day: $("slotDay").value,
    start: normalizeTime($("slotStart").value),
    end: normalizeTime($("slotEnd").value),
    task: $("slotTask").value,
    details: $("slotDetails").value,
    createdAt: new Date().toISOString()
  };
  if (!slot.start || !slot.end || timeToMinutes(slot.end) <= timeToMinutes(slot.start)) {
    return toast("End time must be after start time.");
  }
  try {
    if ($("slotId").value) await updateTimetableSlot(slot);
    else await insertTimetableSlot(slot);
    await refreshFromNeon();
    $("slotFilterEmployee").value = slot.employeeKey;
    if (ADMIN_DAYS.includes(slot.day)) $("slotFilterDay").value = slot.day;
    closeModal("slotModal");
    renderTimetableAdmin();
    toast("Timetable saved. Past reports were not changed.");
  } catch (err) {
    console.error(err);
    toast("Could not save timetable row.");
  }
});

$("resetTimetableBtn")?.addEventListener("click", async () => {
  if (currentUser?.role !== "admin") return;
  if (!confirm("Reset all timetables for every employee? Nobody will have a timetable. Past reports will stay unchanged.")) return;
  try {
    await deleteAllTimetableSlots();
    await saveSetting("timetable_seeded", "1");
    await refreshFromNeon();
    renderTimetableAdmin();
    toast("All timetables were reset.");
  } catch (err) {
    console.error(err);
    toast("Could not reset timetables.");
  }
});

$("copyDayBtn")?.addEventListener("click", () => {
  openModal("copyDayModal");
  $("copyEmployee").innerHTML = employeeSelectHtml(true);
  $("copyFromDay").innerHTML = DAY_OPTIONS.map(d => '<option value="' + d + '">' + d + "</option>").join("");
  $("copyEmployee").value = $("slotFilterEmployee").value || "ALL";
  $("copyFromDay").value = $("slotFilterDay").value || "Monday";
});

$("copyDayForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const employee = $("copyEmployee").value;
  const fromDay = $("copyFromDay").value;
  const targets = [...document.querySelectorAll('input[name="copyTo"]:checked')].map(i => i.value).filter(d => d !== fromDay);
  if (!targets.length) return toast("Choose at least one target day.");
  const source = state.slots.filter(s => s.employeeKey === employee && (s.day === fromDay || s.day === "Daily"));
  if (!source.length) return toast("No rows found for that employee and day.");
  try {
    for (const day of targets) {
      for (const s of source) {
        const exists = state.slots.some(row =>
          row.employeeKey === employee && row.day === day && row.start === s.start && row.end === s.end && row.task === s.task
        );
        if (exists) continue;
        await insertTimetableSlot({
          id: newId(),
          employeeKey: employee,
          day,
          start: s.start,
          end: s.end,
          task: s.task,
          details: s.details,
          createdAt: new Date().toISOString()
        });
      }
    }
    await refreshFromNeon();
    closeModal("copyDayModal");
    renderTimetableAdmin();
    toast("Day copied.");
  } catch (err) {
    console.error(err);
    toast("Could not copy that day.");
  }
});

$("slotFilterEmployee")?.addEventListener("change", renderTimetableAdmin);
$("slotFilterDay")?.addEventListener("change", renderTimetableAdmin);

$("logoutBtn").addEventListener("click", logout);

$("profileMenuBtn").addEventListener("click", () => {
  $("profileSheet").classList.toggle("hidden");
});

$("profileSheet").addEventListener("click", e => {
  if (e.target === $("profileSheet")) closeProfileSheet();
});

document.querySelectorAll(".nav-item").forEach(b =>
  b.addEventListener("click", () => showView(b.dataset.view))
);
document.querySelectorAll("[data-goto]").forEach(b =>
  b.addEventListener("click", () => showView(b.dataset.goto))
);

$("exportBtn").addEventListener("click", exportCSV);
$("filterDate").addEventListener("change", renderReports);
$("filterEmployee").addEventListener("change", renderReports);
$("filterStatus")?.addEventListener("change", renderReports);
$("filterFlagged")?.addEventListener("change", renderReports);
$("reportsMobileMode")?.addEventListener("click", () => setReportsMode("mobile"));
$("reportsPcMode")?.addEventListener("click", () => setReportsMode("pc"));

$("orgList").addEventListener("change", async e => {
  const select = e.target.closest("[data-member-timezone]");
  if (!select) return;
  const memberId = select.dataset.memberTimezone;
  const timezone = select.value || DEFAULT_TZ;
  try {
    await updateMemberTimezone(memberId, timezone);
    await refreshFromNeon();
    refreshEmployeeFilter();
    renderOrg();
    toast("Timezone saved.");
  } catch (err) {
    console.error(err);
    toast("Could not save timezone.");
  }
});

async function boot() {
  document.addEventListener("gesturestart", e => e.preventDefault(), { passive: false });
  document.addEventListener(
    "touchmove",
    e => {
      if (e.touches.length > 1) e.preventDefault();
    },
    { passive: false }
  );

  refreshLoginOptions();

  try {
    await refreshFromNeon();
    refreshLoginOptions();
    $("workDate").value = today();
    if ($("timetableDate")) $("timetableDate").value = today();
    if ($("filterDate") && !$("filterDate").value) $("filterDate").value = today();

    const session = readSession();
    if (session && allPeople().some(p => p.id === session.userId)) {
      login(session.userId, session.view, session);
    }
  } catch (err) {
    console.error(err);
    refreshLoginOptions();
    toast("Unable to load workspace. Please refresh.");
  }
}

boot();
setInterval(async () => {
  if (!currentUser) return;
  try {
    await syncServerClock();
  } catch (err) {
    console.error(err);
  }
  if (currentUser.role === "member" && activeView === "home") {
    const active = document.activeElement;
    if (active && active.closest && active.closest("#timetableList")) return;
    renderMemberTimetable();
  }
}, 30000);
