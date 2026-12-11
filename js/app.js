import {
  fetchAllData,
  insertCompany,
  insertTeam,
  insertMember,
  insertReport,
  deleteCompany,
  deleteTeam,
  deleteMember
} from "./db.js";

const SESSION_KEY = "teambuxin_session_v1";
const ADMIN_FALLBACK = { id: "admin", name: "Administrator", phone: "0000", role: "admin", addedAt: new Date().toISOString() };
let state = { companies: [], teams: [], members: [], reports: [] };
let currentUser = null;
let activeView = "home";
let orgLevel = "companies"; // companies | teams | members
let selectedCompanyId = null;
let selectedTeamId = null;

const $ = (id) => document.getElementById(id);
const today = () => new Date().toISOString().slice(0, 10);
const esc = (s = "") => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

function readSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (!raw || !raw.userId) return null;
    const view = ["home", "reports", "company"].includes(raw.view) ? raw.view : "home";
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
  const data = await fetchAllData();
  state.companies = data.companies;
  state.teams = data.teams;
  state.members = data.members;
  state.reports = data.reports;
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
  const allowedView = view === "company" && currentUser.role !== "admin" ? "home" : view;
  document.body.classList.toggle("is-admin", currentUser.role === "admin");
  syncProfileUI();
  $("loginView").classList.add("hidden");
  $("appView").classList.remove("hidden");
  $("workDate").value = today();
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
  if (view === "company" && currentUser?.role !== "admin") view = "home";
  if (view === "team") view = "company";
  activeView = view;
  if (currentUser) writeSession(currentUser.id, view);
  document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
  $(view + "View").classList.remove("hidden");
  document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  const titles = { home: "Overview", reports: "Work reports", company: "Companies" };
  $("pageTitle").textContent = titles[view] || "Overview";
  $("topEyebrow").textContent = currentUser?.role === "admin" ? "ADMIN WORKSPACE" : "TEAM WORKSPACE";
  closeProfileSheet();
  document.querySelector(".app-main")?.scrollTo(0, 0);
  if (view === "reports") renderReports();
  if (view === "company") renderOrg();
}

function visibleReports() {
  return currentUser.role === "admin"
    ? state.reports
    : state.reports.filter(r => r.memberId === currentUser.id);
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
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 5);
  $("recentHeading").textContent = currentUser.role === "admin" ? "Today's company activity" : "Today's work";
  $("recentList").innerHTML = reports.length
    ? reports.map(r => {
        const member = state.members.find(m => m.id === r.memberId);
        const org = member && currentUser.role === "admin" ? memberOrgLabel(member) : "";
        return '<div class="item-card"><b>' + esc(r.title) + '</b><p class="desc">' + esc(r.description) +
          '</p><div class="item-meta">' +
          (currentUser.role === "admin" ? "<span>" + esc(r.memberName) + "</span>" : "") +
          (org ? "<span>" + esc(org) + "</span>" : "") +
          "<span>" + fmtTime(r.createdAt) + "</span></div></div>";
      }).join("")
    : '<div class="empty"><div>▤</div><b>No work submitted today</b><p>Submitted reports will appear here.</p></div>';
}

function renderHome() {
  const h = new Date().getHours();
  $("welcomeTitle").textContent =
    (h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening") +
    ", " + currentUser.name.split(" ")[0];
  $("welcomeSubtitle").textContent =
    currentUser.role === "admin"
      ? "Manage companies, teams, and daily work reports."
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
  $("reportsList").innerHTML = list.map(r => {
    const member = state.members.find(m => m.id === r.memberId);
    const org = member ? memberOrgLabel(member) : "";
    return '<div class="item-card"><b>' + esc(r.title) + '</b><span class="desc">' + esc(r.description) +
      '</span><div class="item-meta"><span>' + esc(r.memberName) + "</span>" +
      (org ? "<span>" + esc(org) + "</span>" : "") +
      "<span>" + fmtDate(r.workDate) + "</span><span>" + fmtTime(r.createdAt) + "</span></div></div>";
  }).join("");
  $("emptyReports").classList.toggle("hidden", list.length > 0);
  $("reportsList").classList.toggle("hidden", !list.length);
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
      fmtDate(String(m.addedAt).slice(0, 10)) + '</small></div>' +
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
}

function refreshEmployeeFilter() {
  const s = $("filterEmployee");
  const old = s.value;
  s.innerHTML = '<option value="">All members</option>' + companyMembersOnly().map(m =>
    '<option value="' + esc(m.id) + '">' + esc(m.name) + " (" + esc(memberOrgLabel(m)) + ")</option>"
  ).join("");
  s.value = old;
}

function exportCSV() {
  const list = visibleReports().slice().sort((a, b) => a.workDate.localeCompare(b.workDate));
  const rows = [
    ["Employee", "Company", "Team", "Work date", "Work title", "Description", "Submitted at"],
    ...list.map(r => {
      const member = state.members.find(m => m.id === r.memberId);
      const team = member ? getTeam(member.teamId) : null;
      const company = team ? getCompany(team.companyId) : null;
      return [
        r.memberName,
        company?.name || "",
        team?.name || "",
        r.workDate,
        r.title,
        r.description,
        new Date(r.createdAt).toLocaleString()
      ];
    })
  ];
  const csv = rows.map(row => row.map(v => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(",")).join("\r\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "work-reports-" + today() + ".csv";
  a.click();
  URL.revokeObjectURL(url);
  toast("Report exported.");
}

function openModal(id) {
  $(id).classList.remove("hidden");
}

function closeModal(id) {
  $(id).classList.add("hidden");
  const form = $(id).querySelector("form");
  if (form) form.reset();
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

$("orgAddBtn").addEventListener("click", () => {
  if (orgLevel === "companies") openModal("companyModal");
  else if (orgLevel === "teams") openModal("teamModal");
  else openModal("memberModal");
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

["companyModal", "teamModal", "memberModal"].forEach(id => {
  $(id).addEventListener("click", e => {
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
  document.addEventListener("gesturestart", e => e.preventDefault(), { passive: false });
  document.addEventListener(
    "touchmove",
    e => {
      if (e.touches.length > 1) e.preventDefault();
    },
    { passive: false }
  );

  // Show at least the admin option immediately, then refresh from Neon.
  refreshLoginOptions();

  try {
    await refreshFromNeon();
    refreshLoginOptions();
    $("workDate").value = today();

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
