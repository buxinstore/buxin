import { fetchAllData, insertMember, insertReport } from "./db.js";

const SESSION_KEY = "teambuxin_session_v1";
const ADMIN_FALLBACK = { id: "admin", name: "Administrator", phone: "0000", role: "admin", addedAt: new Date().toISOString() };
let state = { members: [], reports: [] };
let currentUser = null;
let activeView = "home";
const $ = (id) => document.getElementById(id);
const today = () => new Date().toISOString().slice(0, 10);
const esc = (s = "") => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

function readSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (!raw || !raw.userId) return null;
    return {
      userId: String(raw.userId),
      view: ["home", "reports", "team"].includes(raw.view) ? raw.view : "home"
    };
  } catch (e) {
    return null;
  }
}

function writeSession(userId, view) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ userId, view }));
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

function teamMembersOnly() {
  return state.members.filter(m => m.role !== "admin");
}

function refreshLoginOptions() {
  const sel = $("loginName");
  sel.innerHTML = '<option value="">Select your name</option>' + allPeople().map(p =>
    '<option value="' + esc(p.id) + '">' + esc(p.name) + "</option>"
  ).join("");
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
  const data = await fetchAllData();
  state.members = data.members;
  state.reports = data.reports;
}

function login(id, view = "home") {
  currentUser = allPeople().find(p => p.id === id);
  if (!currentUser) return false;
  const allowedView = view === "team" && currentUser.role !== "admin" ? "home" : view;
  document.body.classList.toggle("is-admin", currentUser.role === "admin");
  syncProfileUI();
  $("loginView").classList.add("hidden");
  $("appView").classList.remove("hidden");
  $("workDate").value = today();
  closeProfileSheet();
  writeSession(currentUser.id, allowedView);
  showView(allowedView);
  renderAll();
  return true;
}

function logout() {
  currentUser = null;
  clearSession();
  document.body.classList.remove("is-admin");
  $("appView").classList.add("hidden");
  $("loginView").classList.remove("hidden");
  $("loginPhone").value = "";
  closeProfileSheet();
  refreshLoginOptions();
}

function closeProfileSheet() {
  $("profileSheet").classList.add("hidden");
}

function showView(view) {
  if (view === "team" && currentUser?.role !== "admin") view = "home";
  activeView = view;
  if (currentUser) writeSession(currentUser.id, view);
  document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
  $(view + "View").classList.remove("hidden");
  document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  const titles = { home: "Overview", reports: "Work reports", team: "Team members" };
  $("pageTitle").textContent = titles[view];
  $("topEyebrow").textContent = currentUser?.role === "admin" ? "ADMIN WORKSPACE" : "TEAM WORKSPACE";
  closeProfileSheet();
  document.querySelector(".app-main")?.scrollTo(0, 0);
  if (view === "reports") renderReports();
  if (view === "team") renderTeam();
}

function visibleReports() {
  return currentUser.role === "admin"
    ? state.reports
    : state.reports.filter(r => r.memberId === currentUser.id);
}

function renderStats() {
  const reports = visibleReports();
  const todayReports = reports.filter(r => r.workDate === today());
  const people = currentUser.role === "admin" ? teamMembersOnly().length : 1;
  const stats = [
    { label: "Today", num: todayReports.length },
    {
      label: currentUser.role === "admin" ? "Members" : "Yours",
      num: currentUser.role === "admin" ? people : reports.length
    },
    { label: "All", num: reports.length }
  ];
  $("statsGrid").innerHTML = stats.map(s =>
    '<div class="stat-card"><div class="stat-top">' + s.label + '</div><div class="stat-number">' + s.num + "</div></div>"
  ).join("");
}

function renderRecent() {
  const reports = visibleReports()
    .filter(r => r.workDate === today())
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 5);
  $("recentHeading").textContent = currentUser.role === "admin" ? "Today's team activity" : "Today's work";
  $("recentList").innerHTML = reports.length
    ? reports.map(r =>
        '<div class="item-card"><b>' + esc(r.title) + '</b><p class="desc">' + esc(r.description) +
        '</p><div class="item-meta">' +
        (currentUser.role === "admin" ? "<span>" + esc(r.memberName) + "</span>" : "") +
        "<span>" + fmtTime(r.createdAt) + "</span></div></div>"
      ).join("")
    : '<div class="empty"><div>▤</div><b>No work submitted today</b><p>Your submitted reports will appear here.</p></div>';
}

function renderHome() {
  const h = new Date().getHours();
  $("welcomeTitle").textContent =
    (h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening") +
    ", " + currentUser.name.split(" ")[0];
  $("welcomeSubtitle").textContent =
    currentUser.role === "admin"
      ? "Here is what is happening across your team."
      : "Keep your daily progress up to date.";
  $("todayLabel").textContent = new Date().toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short"
  });
  $("workFormPanel").classList.toggle("hidden", currentUser.role === "admin");
  renderStats();
  renderRecent();
}

function renderReports() {
  let list = visibleReports();
  const date = $("filterDate").value;
  const emp = $("filterEmployee").value;
  if (date) list = list.filter(r => r.workDate === date);
  if (currentUser.role === "admin" && emp) list = list.filter(r => r.memberId === emp);
  list.sort((a, b) => b.workDate.localeCompare(a.workDate) || String(b.createdAt).localeCompare(String(a.createdAt)));
  $("reportsList").innerHTML = list.map(r =>
    '<div class="item-card"><b>' + esc(r.title) + '</b><span class="desc">' + esc(r.description) +
    '</span><div class="item-meta"><span>' + esc(r.memberName) + "</span><span>" + fmtDate(r.workDate) +
    "</span><span>" + fmtTime(r.createdAt) + "</span></div></div>"
  ).join("");
  $("emptyReports").classList.toggle("hidden", list.length > 0);
  $("reportsList").classList.toggle("hidden", !list.length);
}

function renderTeam() {
  const members = teamMembersOnly();
  $("teamList").innerHTML = members.map(m =>
    '<div class="item-card member-card"><div class="avatar">' + esc(m.name.slice(0, 1).toUpperCase()) +
    '</div><div class="meta"><b>' + esc(m.name) + "</b><small>" + esc(m.phone) + " · Added " +
    fmtDate(String(m.addedAt).slice(0, 10)) + '</small></div><span class="status">Active</span></div>'
  ).join("");
  $("emptyTeam").classList.toggle("hidden", members.length > 0);
  $("teamList").classList.toggle("hidden", !members.length);
}

function renderAll() {
  renderHome();
  refreshEmployeeFilter();
  if (activeView === "reports") renderReports();
  if (activeView === "team") renderTeam();
}

function refreshEmployeeFilter() {
  const s = $("filterEmployee");
  const old = s.value;
  s.innerHTML = '<option value="">All team members</option>' + teamMembersOnly().map(m =>
    '<option value="' + esc(m.id) + '">' + esc(m.name) + "</option>"
  ).join("");
  s.value = old;
}

function exportCSV() {
  const list = visibleReports().slice().sort((a, b) => a.workDate.localeCompare(b.workDate));
  const rows = [
    ["Employee", "Work date", "Work title", "Description", "Submitted at"],
    ...list.map(r => [r.memberName, r.workDate, r.title, r.description, new Date(r.createdAt).toLocaleString()])
  ];
  const csv = rows.map(row => row.map(v => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(",")).join("\r\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "team-work-reports-" + today() + ".csv";
  a.click();
  URL.revokeObjectURL(url);
  toast("Report exported. Open the CSV file in Excel.");
}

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
    createdAt: new Date().toISOString()
  };
  try {
    await insertReport(report);
    await refreshFromNeon();
    $("workForm").reset();
    $("workDate").value = today();
    renderAll();
    toast("Work submitted successfully.");
  } catch (err) {
    console.error(err);
    toast("Could not save report. Please try again.");
  }
});

$("addMemberBtn").addEventListener("click", () => $("memberModal").classList.remove("hidden"));

function closeModal() {
  $("memberModal").classList.add("hidden");
  $("memberForm").reset();
}

$("closeModal").addEventListener("click", closeModal);
$("cancelModal").addEventListener("click", closeModal);
$("memberModal").addEventListener("click", e => {
  if (e.target === $("memberModal")) closeModal();
});

$("memberForm").addEventListener("submit", async e => {
  e.preventDefault();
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
    addedAt: new Date().toISOString()
  };
  try {
    await insertMember(member);
    await refreshFromNeon();
    closeModal();
    refreshLoginOptions();
    renderTeam();
    refreshEmployeeFilter();
    toast("Team member added.");
  } catch (err) {
    console.error(err);
    toast("Could not add member. Please try again.");
  }
});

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

async function boot() {
  // Keep the app at a fixed scale unless the user intentionally zooms via browser UI.
  document.addEventListener("gesturestart", e => e.preventDefault(), { passive: false });
  document.addEventListener(
    "touchmove",
    e => {
      if (e.touches.length > 1) e.preventDefault();
    },
    { passive: false }
  );

  try {
    await refreshFromNeon();
    refreshLoginOptions();
    $("workDate").value = today();

    const session = readSession();
    if (session && allPeople().some(p => p.id === session.userId)) {
      login(session.userId, session.view);
    }
  } catch (err) {
    console.error(err);
    refreshLoginOptions();
    toast("Unable to load workspace. Please refresh.");
  }
}

boot();
