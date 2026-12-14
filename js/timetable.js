export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const DAY_OPTIONS = ["Daily", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function pad2(n) {
  return String(n).padStart(2, "0");
}

export function normalizeTime(value) {
  if (value == null) return "";
  let s = String(value).trim();
  if (!s) return "";
  if (/^\d+(\.\d+)?$/.test(s) && Number(s) < 1.5) {
    const total = Math.round(Number(s) * 24 * 60);
    const h = Math.floor(total / 60);
    const m = total % 60;
    return pad2(h) + ":" + pad2(m);
  }
  s = s.replace(".", ":");
  const ampm = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const m = Number(ampm[2] || 0);
    const ap = ampm[3].toUpperCase();
    if (ap === "PM" && h < 12) h += 12;
    if (ap === "AM" && h === 12) h = 0;
    return pad2(h) + ":" + pad2(m);
  }
  const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return "";
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return "";
  return pad2(h) + ":" + pad2(min);
}

export function timeToMinutes(t) {
  const n = normalizeTime(t);
  if (!n) return NaN;
  const [h, m] = n.split(":").map(Number);
  return h * 60 + m;
}

export function format12h(t) {
  const n = normalizeTime(t);
  if (!n) return t || "";
  let [h, m] = n.split(":").map(Number);
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12;
  if (h === 0) h = 12;
  return h + ":" + pad2(m) + " " + ap;
}

export function formatSlotLabel(start, end) {
  return format12h(start) + " – " + format12h(end);
}

export function zonedNow(timeZone, instant) {
  const tz = timeZone || "Asia/Kolkata";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(instant instanceof Date ? instant : new Date());
  const get = type => parts.find(p => p.type === type)?.value;
  const date = get("year") + "-" + get("month") + "-" + get("day");
  const seconds = Number(get("second") || 0);
  return {
    date,
    weekday: get("weekday"),
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
    seconds,
    minuteExact: Number(get("hour")) * 60 + Number(get("minute")) + seconds / 60,
    timeZone: tz
  };
}

export function weekdayForDate(dateStr, timeZone) {
  const tz = timeZone || "Asia/Kolkata";
  const noonUtc = new Date(dateStr + "T12:00:00Z");
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long" }).format(noonUtc);
}

export function slotsForMemberDay(slots, memberName, weekday) {
  const dayRows = slots.filter(s => s.day === "Daily" || s.day === weekday);
  const specific = dayRows.filter(s => s.employeeKey === memberName);
  const all = dayRows.filter(s => s.employeeKey === "ALL");
  const used = new Set(specific.map(s => s.start + "|" + s.end));
  const merged = [
    ...specific,
    ...all.filter(s => !used.has(s.start + "|" + s.end))
  ];
  return merged.sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start) || a.task.localeCompare(b.task));
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = "";
  let inQuotes = false;
  const src = String(text || "").replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"' && src[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        cur += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(cur);
      cur = "";
    } else if (c === "\n") {
      row.push(cur);
      rows.push(row);
      row = [];
      cur = "";
    } else if (c !== "\r") {
      cur += c;
    }
  }
  if (cur.length || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter(r => r.some(cell => String(cell).trim() !== ""));
}

export function rowsToObjects(matrix) {
  if (!matrix.length) return { headers: [], records: [], missing: ["Employee", "Day", "Start", "End", "Task", "Details"] };
  const headers = matrix[0].map(h => String(h).trim());
  const needed = ["Employee", "Day", "Start", "End", "Task"];
  const missing = needed.filter(n => !headers.some(h => h.toLowerCase() === n.toLowerCase()));
  const idx = name => headers.findIndex(h => h.toLowerCase() === name.toLowerCase());
  const records = matrix.slice(1).map((cells, i) => ({
    rowNumber: i + 2,
    employee: String(cells[idx("Employee")] ?? "").trim(),
    day: String(cells[idx("Day")] ?? "").trim(),
    start: String(cells[idx("Start")] ?? "").trim(),
    end: String(cells[idx("End")] ?? "").trim(),
    task: String(cells[idx("Task")] ?? ""),
    details: idx("Details") >= 0 ? String(cells[idx("Details")] ?? "") : ""
  }));
  return { headers, records, missing };
}

function titleCaseDay(day) {
  const d = String(day || "").trim();
  if (!d) return "";
  if (d.toLowerCase() === "daily") return "Daily";
  return d.charAt(0).toUpperCase() + d.slice(1).toLowerCase();
}

export function validateTimetableRecords(records, members, missingColumns = []) {
  const memberList = members.filter(m => m.role !== "admin");
  const names = new Set(memberList.map(m => m.name));
  const nameByLower = new Map(memberList.map(m => [m.name.toLowerCase(), m.name]));
  const errors = [];
  const valid = [];

  if (missingColumns.length) {
    errors.push({ rowNumber: 1, message: "Missing columns: " + missingColumns.join(", ") });
    return { errors, valid };
  }
  if (!records.length) {
    errors.push({ rowNumber: 1, message: "The file is empty. Add timetable rows under the header." });
    return { errors, valid };
  }

  const normalized = records.map(r => ({
    ...r,
    day: titleCaseDay(r.day),
    startN: normalizeTime(r.start),
    endN: normalizeTime(r.end),
    employeeKey: r.employee.toUpperCase() === "ALL" ? "ALL" : (nameByLower.get(r.employee.toLowerCase()) || r.employee)
  }));

  for (const r of normalized) {
    const rowErrors = [];
    if (!r.employee) rowErrors.push("Employee is required");
    else if (r.employee.toUpperCase() !== "ALL" && !nameByLower.has(r.employee.toLowerCase())) rowErrors.push('Unknown employee name "' + r.employee + '"');
    if (!DAY_OPTIONS.includes(r.day)) rowErrors.push("Day must be Monday–Sunday or Daily");
    if (!r.startN) rowErrors.push("Start time is invalid");
    if (!r.endN) rowErrors.push("End time is invalid");
    if (r.startN && r.endN && timeToMinutes(r.endN) <= timeToMinutes(r.startN)) rowErrors.push("End time must be after start time");
    if (!String(r.task).trim()) rowErrors.push("Task is required");
    if (rowErrors.length) {
      errors.push({ rowNumber: r.rowNumber, message: rowErrors.join("; ") });
    } else {
      valid.push({
        rowNumber: r.rowNumber,
        employeeKey: r.employeeKey,
        day: r.day,
        start: r.startN,
        end: r.endN,
        task: r.task,
        details: r.details || ""
      });
    }
  }

  const memberNames = [...names];
  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  for (const name of memberNames) {
    for (const day of days) {
      const applicable = valid.filter(r =>
        (r.employeeKey === "ALL" || r.employeeKey === name) &&
        (r.day === "Daily" || r.day === day)
      );
      const resolved = [];
      const specificKeys = new Set(
        applicable.filter(r => r.employeeKey === name).map(r => r.start + "|" + r.end)
      );
      for (const r of applicable) {
        if (r.employeeKey === "ALL" && specificKeys.has(r.start + "|" + r.end)) continue;
        resolved.push(r);
      }
      for (let i = 0; i < resolved.length; i++) {
        for (let j = i + 1; j < resolved.length; j++) {
          const a = resolved[i];
          const b = resolved[j];
          const a0 = timeToMinutes(a.start);
          const a1 = timeToMinutes(a.end);
          const b0 = timeToMinutes(b.start);
          const b1 = timeToMinutes(b.end);
          if (a0 < b1 && b0 < a1 && !(a.start === b.start && a.end === b.end && a.employeeKey !== b.employeeKey)) {
            const message = "Overlapping slots for " + name + " on " + day + " (" + a.start + "–" + a.end + " and " + b.start + "–" + b.end + ")";
            errors.push({ rowNumber: a.rowNumber, message });
            errors.push({ rowNumber: b.rowNumber, message });
          }
        }
      }
    }
  }

  const uniqueErrors = [];
  const seen = new Set();
  for (const e of errors) {
    const k = e.rowNumber + "|" + e.message;
    if (seen.has(k)) continue;
    seen.add(k);
    uniqueErrors.push(e);
  }

  const badRows = new Set(uniqueErrors.map(e => e.rowNumber));
  return {
    errors: uniqueErrors,
    valid: valid.filter(r => !badRows.has(r.rowNumber))
  };
}

export const SAMPLE_TEMPLATE_CSV = `Employee,Day,Start,End,Task,Details`;
