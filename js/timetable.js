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

export function zonedNow(timeZone) {
  const tz = timeZone || "Asia/Kolkata";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());
  const get = type => parts.find(p => p.type === type)?.value;
  const date = get("year") + "-" + get("month") + "-" + get("day");
  return {
    date,
    weekday: get("weekday"),
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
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
    task: String(cells[idx("Task")] ?? "").trim(),
    details: idx("Details") >= 0 ? String(cells[idx("Details")] ?? "").trim() : ""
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
  const names = new Set(members.filter(m => m.role !== "admin").map(m => m.name));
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
    employeeKey: r.employee === "ALL" ? "ALL" : r.employee
  }));

  for (const r of normalized) {
    const rowErrors = [];
    if (!r.employee) rowErrors.push("Employee is required");
    else if (r.employee !== "ALL" && !names.has(r.employee)) rowErrors.push('Unknown employee name "' + r.employee + '"');
    if (!DAY_OPTIONS.includes(r.day)) rowErrors.push("Day must be Monday–Sunday or Daily");
    if (!r.startN) rowErrors.push("Start time is invalid");
    if (!r.endN) rowErrors.push("End time is invalid");
    if (r.startN && r.endN && timeToMinutes(r.endN) <= timeToMinutes(r.startN)) rowErrors.push("End time must be after start time");
    if (!r.task) rowErrors.push("Task is required");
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

export const SAMPLE_TEMPLATE_CSV = `Employee,Day,Start,End,Task,Details
ALL,Daily,10:00,10:30,Short break,Rest for a few minutes
ALL,Daily,12:00,12:30,Lunch break,Eat lunch
ALL,Daily,12:30,13:00,Lunch break,Finish lunch
Fatu Bah,Monday,08:00,08:30,Open student inquiry list,Write down every new inquiry
Fatu Bah,Monday,08:30,09:00,Investor research,Find 5 new investors
Fatu Bah,Monday,09:00,09:30,Prepare class attendance sheet,List students expected in class
Fatu Bah,Monday,09:30,10:00,Mark morning attendance,Record who is present and absent
Fatu Bah,Monday,10:30,11:00,Prepare the morning lesson,Set out lesson notes and materials
Fatu Bah,Monday,11:00,11:30,Print class worksheets,Print one worksheet for each student
Fatu Bah,Monday,11:30,12:00,Write morning class notes,Record what was taught today
Fatu Bah,Monday,13:00,13:30,Grade submitted homework,Mark each homework and write the score
Fatu Bah,Monday,13:30,14:00,Enter homework scores,Put today's scores into the student file
Fatu Bah,Monday,14:00,14:30,Call parents about absences,Call parents of students who missed class
Fatu Bah,Monday,14:30,15:00,Check completed student work,Review finished work and note mistakes
Fatu Bah,Monday,15:00,15:30,Update the class report,Write today's attendance and progress
Fatu Bah,Monday,15:30,16:00,Send end-of-day summary,Send the class summary to the administrator
Fatu Bah,Tuesday,08:00,08:30,Read parent messages,Reply to messages that arrived since yesterday
Fatu Bah,Tuesday,08:30,09:00,Confirm Tuesday class list,Check which students are booked today
Fatu Bah,Tuesday,09:00,09:30,Prepare Tuesday lesson materials,Lay out books and worksheets for class
Fatu Bah,Tuesday,09:30,10:00,Take Tuesday attendance,Mark present and absent students
Fatu Bah,Tuesday,10:30,11:00,Teach the Tuesday lesson,Deliver the planned lesson for this class
Fatu Bah,Tuesday,11:00,11:30,Collect Tuesday classwork,Gather finished classwork from students
Fatu Bah,Tuesday,11:30,12:00,Mark Tuesday classwork,Score the collected classwork
Fatu Bah,Tuesday,13:00,13:30,Follow up missing homework,List students who have not submitted homework
Fatu Bah,Tuesday,13:30,14:00,Call students about missing work,Contact students with missing homework
Fatu Bah,Tuesday,14:00,14:30,Update student progress notes,Write notes for students who need support
Fatu Bah,Tuesday,14:30,15:00,Prepare Wednesday worksheets,Print worksheets needed for tomorrow
Fatu Bah,Tuesday,15:00,15:30,File today's class records,Put attendance and scores into the class folder
Fatu Bah,Tuesday,15:30,16:00,Report Tuesday progress,Write what was completed and what is left
Fatu Bah,Wednesday,08:00,08:30,Check unread student emails,List emails that still need a reply
Fatu Bah,Wednesday,08:30,09:00,Reply to student emails,Answer questions about class and homework
Fatu Bah,Wednesday,09:00,09:30,Prepare Wednesday lesson,Set out books and the lesson outline
Fatu Bah,Wednesday,09:30,10:00,Take Wednesday attendance,Mark present and absent students
Fatu Bah,Wednesday,10:30,11:00,Teach the Wednesday lesson,Deliver the planned Wednesday lesson
Fatu Bah,Wednesday,11:00,11:30,Collect Wednesday homework,Gather homework handed in this morning
Fatu Bah,Wednesday,11:30,12:00,Sort homework by student,Place each paper in the student folder
Fatu Bah,Wednesday,13:00,13:30,Grade Wednesday homework,Mark the homework and write comments
Fatu Bah,Wednesday,13:30,14:00,Return graded homework,Give marked homework back to students
Fatu Bah,Wednesday,14:00,14:30,Help students with corrections,Explain mistakes on the returned homework
Fatu Bah,Wednesday,14:30,15:00,Prepare Thursday class materials,Print the worksheets for tomorrow
Fatu Bah,Wednesday,15:00,15:30,Update Wednesday class notes,Write what the class finished today
Fatu Bah,Wednesday,15:30,16:00,Send Wednesday progress note,Send the progress note to the administrator
Fatu Bah,Thursday,08:00,08:30,Review student progress list,Note students who are behind on work
Fatu Bah,Thursday,08:30,09:00,Plan support for struggling students,Write the help each student needs today
Fatu Bah,Thursday,09:00,09:30,Prepare Thursday lesson,Set out the lesson notes and examples
Fatu Bah,Thursday,09:30,10:00,Take Thursday attendance,Mark present and absent students
Fatu Bah,Thursday,10:30,11:00,Teach the Thursday lesson,Deliver the planned Thursday lesson
Fatu Bah,Thursday,11:00,11:30,Run a short class quiz,Give the quiz and collect the papers
Fatu Bah,Thursday,11:30,12:00,Mark the Thursday quiz,Score each quiz paper
Fatu Bah,Thursday,13:00,13:30,Enter quiz scores,Put quiz scores into the student file
Fatu Bah,Thursday,13:30,14:00,Meet students who scored low,Go over quiz mistakes with those students
Fatu Bah,Thursday,14:00,14:30,Call parents about low scores,Tell parents which topics need practice
Fatu Bah,Thursday,14:30,15:00,Prepare Friday worksheets,Print worksheets needed for Friday
Fatu Bah,Thursday,15:00,15:30,File Thursday quiz papers,Put marked quizzes into student folders
Fatu Bah,Thursday,15:30,16:00,Report Thursday results,Write quiz results for the administrator
Fatu Bah,Friday,08:00,08:30,Check weekly homework list,List homework still missing this week
Fatu Bah,Friday,08:30,09:00,Collect late homework,Gather homework submitted this morning
Fatu Bah,Friday,09:00,09:30,Prepare Friday lesson,Set out the review notes for class
Fatu Bah,Friday,09:30,10:00,Take Friday attendance,Mark present and absent students
Fatu Bah,Friday,10:30,11:00,Teach the Friday review,Review the topics taught this week
Fatu Bah,Friday,11:00,11:30,Collect weekly classwork,Gather the week's classwork from students
Fatu Bah,Friday,11:30,12:00,Mark late homework,Score homework that arrived late
Fatu Bah,Friday,13:00,13:30,Update weekly student scores,Enter this week's scores into student files
Fatu Bah,Friday,13:30,14:00,Write weekly student comments,Add a short comment for each student
Fatu Bah,Friday,14:00,14:30,Prepare next week lesson plan,Write the lesson plan for next Monday
Fatu Bah,Friday,14:30,15:00,Print next week worksheets,Print worksheets for next week's first class
Fatu Bah,Friday,15:00,15:30,File the weekly class records,Put this week's attendance and scores away
Fatu Bah,Friday,15:30,16:00,Send weekly progress report,Send the weekly report to the administrator
Fatu Bah,Saturday,08:00,08:30,Open weekend inquiry list,Write down inquiries received on Friday evening
Fatu Bah,Saturday,08:30,09:00,Call families about enrollment,Answer enrollment questions from families
Fatu Bah,Saturday,09:00,09:30,Prepare Saturday class list,List students booked for the Saturday class
Fatu Bah,Saturday,09:30,10:00,Take Saturday attendance,Mark present and absent students
Fatu Bah,Saturday,10:30,11:00,Teach the Saturday class,Deliver the Saturday lesson
Fatu Bah,Saturday,11:00,11:30,Collect Saturday classwork,Gather finished classwork from students
Fatu Bah,Saturday,11:30,12:00,Mark Saturday classwork,Score the Saturday classwork
Fatu Bah,Saturday,13:00,13:30,Enter Saturday scores,Put Saturday scores into student files
Fatu Bah,Saturday,13:30,14:00,Write Saturday class notes,Record what the Saturday class covered
Fatu Bah,Saturday,14:00,14:30,Call parents with class updates,Share Saturday progress with parents
Fatu Bah,Saturday,14:30,15:00,Prepare next Saturday materials,Print worksheets for the next Saturday class
Fatu Bah,Saturday,15:00,15:30,File Saturday records,Put Saturday attendance and scores away
Fatu Bah,Saturday,15:30,16:00,Send Saturday summary,Send the Saturday summary to the administrator
Fatu Bah,Sunday,08:00,08:30,Review next week class list,Check students expected next week
Fatu Bah,Sunday,08:30,09:00,Confirm Monday lesson plan,Check that Monday lesson notes are ready
Fatu Bah,Sunday,09:00,09:30,Prepare Monday attendance sheet,Write the attendance sheet for Monday
Fatu Bah,Sunday,09:30,10:00,Check Monday worksheets,Confirm Monday worksheets are printed
Fatu Bah,Sunday,10:30,11:00,Organize student folders,Put loose papers into the correct folders
Fatu Bah,Sunday,11:00,11:30,Update missing student notes,Fill notes that were left incomplete
Fatu Bah,Sunday,11:30,12:00,Prepare parent message list,List parents who need an update on Monday
Fatu Bah,Sunday,13:00,13:30,Review unpaid homework list,Note homework still missing from last week
Fatu Bah,Sunday,13:30,14:00,Write Monday reminder list,List reminders to give students on Monday
Fatu Bah,Sunday,14:00,14:30,Check classroom supplies,Confirm paper and markers are ready
Fatu Bah,Sunday,14:30,15:00,Set out Monday materials,Place Monday books and worksheets together
Fatu Bah,Sunday,15:00,15:30,Save weekly class files,Store the week's class files in one folder
Fatu Bah,Sunday,15:30,16:00,Send Monday preparation note,Tell the administrator that Monday is ready
Foday,Monday,08:00,08:30,Open the classroom,Unlock the room and set out chairs
Foday,Monday,08:30,09:00,Check teaching supplies,Count markers books and worksheets
Foday,Monday,09:00,09:30,Set up the projector,Test the projector before class starts
Foday,Monday,09:30,10:00,Welcome arriving students,Greet students and seat them
Foday,Monday,10:30,11:00,Support the morning class,Help students during the lesson
Foday,Monday,11:00,11:30,Collect classroom materials,Gather books and worksheets after class
Foday,Monday,11:30,12:00,Clean the classroom desks,Clear desks and return supplies
Foday,Monday,13:00,13:30,Prepare afternoon activity,Set out materials for the afternoon session
Foday,Monday,13:30,14:00,Run the afternoon activity,Guide students through the activity
Foday,Monday,14:00,14:30,Check returned books,Count books that students returned
Foday,Monday,14:30,15:00,Replace damaged worksheets,Replace torn or missing worksheets
Foday,Monday,15:00,15:30,Restock classroom supplies,Refill paper markers and notebooks
Foday,Monday,15:30,16:00,Lock and close classroom,Turn off equipment and lock the room
Foday,Tuesday,08:00,08:30,Open the lab room,Unlock the lab and turn on the lights
Foday,Tuesday,08:30,09:00,Check computers before class,Start each computer and note faults
Foday,Tuesday,09:00,09:30,Prepare lab worksheets,Place a lab worksheet at each seat
Foday,Tuesday,09:30,10:00,Seat students in the lab,Assign each student a computer
Foday,Tuesday,10:30,11:00,Assist the lab session,Help students complete the lab exercise
Foday,Tuesday,11:00,11:30,Save student lab files,Check that each student saved their work
Foday,Tuesday,11:30,12:00,Shut down lab computers,Close files and shut down each computer
Foday,Tuesday,13:00,13:30,Sort returned lab sheets,Group finished lab sheets by class
Foday,Tuesday,13:30,14:00,Mark lab attendance sheet,Confirm who attended the lab session
Foday,Tuesday,14:00,14:30,Report computer problems,Write down computers that need repair
Foday,Tuesday,14:30,15:00,Prepare tomorrow lab files,Copy the files needed for the next lab
Foday,Tuesday,15:00,15:30,Clean the lab tables,Wipe tables and put chairs back
Foday,Tuesday,15:30,16:00,Lock the lab room,Turn off lights and lock the lab
Foday,Wednesday,08:00,08:30,Open the library room,Unlock the library and turn on the lights
Foday,Wednesday,08:30,09:00,Sort returned library books,Place returned books on the correct shelf
Foday,Wednesday,09:00,09:30,Check overdue book list,List books that students have not returned
Foday,Wednesday,09:30,10:00,Prepare reading materials,Set out books for the reading session
Foday,Wednesday,10:30,11:00,Help students find books,Guide students to the books they need
Foday,Wednesday,11:00,11:30,Record borrowed books,Write each borrowed book in the register
Foday,Wednesday,11:30,12:00,Shelve books left on tables,Return loose books to their shelves
Foday,Wednesday,13:00,13:30,Check damaged books,List books that need repair
Foday,Wednesday,13:30,14:00,Repair loose book covers,Tape covers that are coming loose
Foday,Wednesday,14:00,14:30,Update the library register,Correct names and book titles in the register
Foday,Wednesday,14:30,15:00,Prepare Thursday reading list,Set aside books needed tomorrow
Foday,Wednesday,15:00,15:30,Count books on each shelf,Check that shelf counts match the register
Foday,Wednesday,15:30,16:00,Lock the library room,Turn off lights and lock the library
Foday,Thursday,08:00,08:30,Open the activity room,Unlock the room and set out tables
Foday,Thursday,08:30,09:00,Check activity supplies,Count paper glue and scissors
Foday,Thursday,09:00,09:30,Set out activity materials,Place materials at each student seat
Foday,Thursday,09:30,10:00,Seat students for the activity,Assign each student a place at the table
Foday,Thursday,10:30,11:00,Guide the morning activity,Help students complete the activity
Foday,Thursday,11:00,11:30,Collect finished activity work,Gather completed work from each table
Foday,Thursday,11:30,12:00,Label student activity work,Write the student name on each piece
Foday,Thursday,13:00,13:30,Prepare afternoon craft materials,Set out materials for the afternoon craft
Foday,Thursday,13:30,14:00,Guide the afternoon craft,Help students finish the craft
Foday,Thursday,14:00,14:30,Dry and store craft work,Place finished craft work on the drying shelf
Foday,Thursday,14:30,15:00,Clean activity tables,Wipe tables and put materials away
Foday,Thursday,15:00,15:30,Restock activity supplies,Refill paper glue and scissors
Foday,Thursday,15:30,16:00,Lock the activity room,Turn off lights and lock the room
Foday,Friday,08:00,08:30,Open the classroom,Unlock the room and set out chairs
Foday,Friday,08:30,09:00,Check weekly supply count,Count supplies used during the week
Foday,Friday,09:00,09:30,Prepare Friday class materials,Set out books and worksheets for class
Foday,Friday,09:30,10:00,Welcome Friday students,Greet students and seat them
Foday,Friday,10:30,11:00,Support the Friday class,Help students during the Friday lesson
Foday,Friday,11:00,11:30,Collect Friday class materials,Gather books and worksheets after class
Foday,Friday,11:30,12:00,Sort lost classroom items,Place found items in the lost box
Foday,Friday,13:00,13:30,Clean classroom cupboards,Organize books and supplies in the cupboards
Foday,Friday,13:30,14:00,Write the weekly supply list,List supplies that need to be bought
Foday,Friday,14:00,14:30,Prepare next week classroom,Set chairs and tables for Monday
Foday,Friday,14:30,15:00,Check projector and cables,Confirm the projector works for next week
Foday,Friday,15:00,15:30,Sweep and clean the classroom,Clean the floor and empty the bin
Foday,Friday,15:30,16:00,Lock the classroom for the weekend,Turn off equipment and lock the room
Foday,Saturday,08:00,08:30,Open the Saturday classroom,Unlock the room and set out chairs
Foday,Saturday,08:30,09:00,Check Saturday supplies,Count worksheets and markers for today
Foday,Saturday,09:00,09:30,Set up Saturday equipment,Test the projector and speakers
Foday,Saturday,09:30,10:00,Welcome Saturday students,Greet students and seat them
Foday,Saturday,10:30,11:00,Support the Saturday class,Help students during the Saturday lesson
Foday,Saturday,11:00,11:30,Collect Saturday materials,Gather books and worksheets after class
Foday,Saturday,11:30,12:00,Clean Saturday classroom desks,Clear desks and return supplies
Foday,Saturday,13:00,13:30,Prepare Saturday activity,Set out materials for the afternoon activity
Foday,Saturday,13:30,14:00,Guide the Saturday activity,Help students complete the activity
Foday,Saturday,14:00,14:30,Collect Saturday activity work,Gather finished activity work
Foday,Saturday,14:30,15:00,Clean the Saturday classroom,Wipe tables and put chairs back
Foday,Saturday,15:00,15:30,Restock Saturday supplies,Refill paper and markers
Foday,Saturday,15:30,16:00,Lock the Saturday classroom,Turn off equipment and lock the room
Foday,Sunday,08:00,08:30,Check classroom doors and lights,Confirm rooms are locked and lights are off
Foday,Sunday,08:30,09:00,Count Monday classroom supplies,Confirm Monday supplies are ready
Foday,Sunday,09:00,09:30,Set out Monday chairs,Arrange chairs for Monday classes
Foday,Sunday,09:30,10:00,Place Monday worksheets,Put Monday worksheets on the teacher desk
Foday,Sunday,10:30,11:00,Test Monday projector,Confirm the projector starts correctly
Foday,Sunday,11:00,11:30,Check lab computers,Start each lab computer and note faults
Foday,Sunday,11:30,12:00,Prepare Monday lab seats,Place a worksheet at each lab seat
Foday,Sunday,13:00,13:30,Check library shelves,Confirm books are on the correct shelves
Foday,Sunday,13:30,14:00,Set aside Monday reading books,Place Monday reading books on the table
Foday,Sunday,14:00,14:30,Check activity room supplies,Confirm paper and glue are ready
Foday,Sunday,14:30,15:00,Write Monday setup list,List rooms that are ready for Monday
Foday,Sunday,15:00,15:30,Clean shared tables,Wipe tables used across the rooms
Foday,Sunday,15:30,16:00,Lock rooms after setup,Turn off lights and lock each room
Ibrahim Sarr,Monday,08:00,08:30,Open the student register,Open today's register and check names
Ibrahim Sarr,Monday,08:30,09:00,Record new enrollments,Add new students to the register
Ibrahim Sarr,Monday,09:00,09:30,Check fee payment list,List students whose fees are due
Ibrahim Sarr,Monday,09:30,10:00,Call families about fees,Remind families of unpaid fees
Ibrahim Sarr,Monday,10:30,11:00,File enrollment forms,Put signed forms into student folders
Ibrahim Sarr,Monday,11:00,11:30,Update contact numbers,Correct phone numbers in the student list
Ibrahim Sarr,Monday,11:30,12:00,Print attendance reports,Print attendance for the morning classes
Ibrahim Sarr,Monday,13:00,13:30,Enter afternoon attendance,Record afternoon attendance in the register
Ibrahim Sarr,Monday,13:30,14:00,Check missing student files,List folders that are incomplete
Ibrahim Sarr,Monday,14:00,14:30,Complete missing student files,Add missing documents to those folders
Ibrahim Sarr,Monday,14:30,15:00,Prepare tomorrow register,Create the attendance sheet for tomorrow
Ibrahim Sarr,Monday,15:00,15:30,Save daily records,Store today's register and fee notes
Ibrahim Sarr,Monday,15:30,16:00,Send records summary,Send the records summary to the administrator
Ibrahim Sarr,Tuesday,08:00,08:30,Review yesterday register,Check yesterday attendance for mistakes
Ibrahim Sarr,Tuesday,08:30,09:00,Correct attendance errors,Fix wrong attendance marks
Ibrahim Sarr,Tuesday,09:00,09:30,List absent students,Write the names of students absent yesterday
Ibrahim Sarr,Tuesday,09:30,10:00,Call parents of absent students,Ask why those students were absent
Ibrahim Sarr,Tuesday,10:30,11:00,Update absence notes,Record each parent's reply
Ibrahim Sarr,Tuesday,11:00,11:30,Prepare weekly attendance,Combine this week's attendance marks
Ibrahim Sarr,Tuesday,11:30,12:00,Print the absence list,Print names of students with repeated absences
Ibrahim Sarr,Tuesday,13:00,13:30,File absence replies,Put parent replies into student folders
Ibrahim Sarr,Tuesday,13:30,14:00,Check student ID copies,Confirm each folder has an ID copy
Ibrahim Sarr,Tuesday,14:00,14:30,Request missing ID copies,Note students who still need an ID copy
Ibrahim Sarr,Tuesday,14:30,15:00,Update the student directory,Add new names and remove leavers
Ibrahim Sarr,Tuesday,15:00,15:30,Back up student records,Save a copy of today's records
Ibrahim Sarr,Tuesday,15:30,16:00,Report records completed,Write which records were finished today
Ibrahim Sarr,Wednesday,08:00,08:30,Open the fee ledger,Check payments recorded yesterday
Ibrahim Sarr,Wednesday,08:30,09:00,Record new fee payments,Enter payments received this morning
Ibrahim Sarr,Wednesday,09:00,09:30,Print fee receipts,Print a receipt for each payment
Ibrahim Sarr,Wednesday,09:30,10:00,Give receipts to families,Hand or send receipts to families
Ibrahim Sarr,Wednesday,10:30,11:00,List unpaid fees,Write students whose fees are still unpaid
Ibrahim Sarr,Wednesday,11:00,11:30,Call families with unpaid fees,Remind those families of the amount due
Ibrahim Sarr,Wednesday,11:30,12:00,Record fee reminder notes,Write each family's reply in the ledger
Ibrahim Sarr,Wednesday,13:00,13:30,Match payments to receipts,Confirm each payment has a receipt
Ibrahim Sarr,Wednesday,13:30,14:00,File fee receipts,Put printed receipts into the fee folder
Ibrahim Sarr,Wednesday,14:00,14:30,Update the fee balance sheet,Correct balances after today's payments
Ibrahim Sarr,Wednesday,14:30,15:00,Prepare tomorrow fee list,List payments expected tomorrow
Ibrahim Sarr,Wednesday,15:00,15:30,Save the fee ledger,Store today's fee records
Ibrahim Sarr,Wednesday,15:30,16:00,Send fee summary,Send today's fee summary to the administrator
Ibrahim Sarr,Thursday,08:00,08:30,Open enrollment applications,List applications received this week
Ibrahim Sarr,Thursday,08:30,09:00,Check application documents,Confirm each application has the required papers
Ibrahim Sarr,Thursday,09:00,09:30,Call applicants with missing papers,Ask families to send missing documents
Ibrahim Sarr,Thursday,09:30,10:00,Record new applications,Add complete applications to the register
Ibrahim Sarr,Thursday,10:30,11:00,Create folders for new students,Prepare a folder for each new student
Ibrahim Sarr,Thursday,11:00,11:30,File application documents,Put application papers into the new folders
Ibrahim Sarr,Thursday,11:30,12:00,Print new student name list,Print names of students enrolled this week
Ibrahim Sarr,Thursday,13:00,13:30,Add new students to class lists,Place each new student on the correct class list
Ibrahim Sarr,Thursday,13:30,14:00,Send enrollment confirmations,Tell families that enrollment is complete
Ibrahim Sarr,Thursday,14:00,14:30,Update emergency contacts,Add emergency numbers for new students
Ibrahim Sarr,Thursday,14:30,15:00,Check duplicate student records,Merge records entered twice
Ibrahim Sarr,Thursday,15:00,15:30,Save enrollment records,Store today's enrollment files
Ibrahim Sarr,Thursday,15:30,16:00,Report new enrollments,Send the new enrollment list to the administrator
Ibrahim Sarr,Friday,08:00,08:30,Review the weekly register,Check this week's attendance records
Ibrahim Sarr,Friday,08:30,09:00,Correct weekly attendance errors,Fix wrong marks found in the register
Ibrahim Sarr,Friday,09:00,09:30,Prepare weekly attendance report,Combine attendance for the whole week
Ibrahim Sarr,Friday,09:30,10:00,Print the weekly attendance report,Print the report for the administrator
Ibrahim Sarr,Friday,10:30,11:00,Review weekly fee payments,Check fees received during the week
Ibrahim Sarr,Friday,11:00,11:30,List unpaid weekly fees,Write fees still unpaid this week
Ibrahim Sarr,Friday,11:30,12:00,File weekly fee receipts,Put this week's receipts into the fee folder
Ibrahim Sarr,Friday,13:00,13:30,Update weekly student records,Correct names phones and class lists
Ibrahim Sarr,Friday,13:30,14:00,Archive completed student files,Move finished files into the archive box
Ibrahim Sarr,Friday,14:00,14:30,Prepare next week register,Create attendance sheets for next week
Ibrahim Sarr,Friday,14:30,15:00,Back up weekly records,Save a copy of this week's records
Ibrahim Sarr,Friday,15:00,15:30,Write the weekly records report,List records completed and records still open
Ibrahim Sarr,Friday,15:30,16:00,Send weekly records report,Send the weekly report to the administrator
Ibrahim Sarr,Saturday,08:00,08:30,Open Saturday attendance sheet,Prepare the register for Saturday classes
Ibrahim Sarr,Saturday,08:30,09:00,Record Saturday arrivals,Mark students as they arrive
Ibrahim Sarr,Saturday,09:00,09:30,Check Saturday fee payments,Record fees paid this morning
Ibrahim Sarr,Saturday,09:30,10:00,Print Saturday fee receipts,Print receipts for Saturday payments
Ibrahim Sarr,Saturday,10:30,11:00,File Saturday enrollment forms,Put Saturday forms into student folders
Ibrahim Sarr,Saturday,11:00,11:30,Update Saturday contact list,Correct phone numbers given today
Ibrahim Sarr,Saturday,11:30,12:00,Print Saturday attendance,Print the Saturday attendance sheet
Ibrahim Sarr,Saturday,13:00,13:30,Enter Saturday afternoon attendance,Record afternoon attendance
Ibrahim Sarr,Saturday,13:30,14:00,Check Saturday student files,List folders updated today
Ibrahim Sarr,Saturday,14:00,14:30,File Saturday receipts,Put Saturday receipts into the fee folder
Ibrahim Sarr,Saturday,14:30,15:00,Save Saturday records,Store today's register and payments
Ibrahim Sarr,Saturday,15:00,15:30,Back up Saturday records,Save a copy of Saturday records
Ibrahim Sarr,Saturday,15:30,16:00,Send Saturday records summary,Send the Saturday summary to the administrator
Ibrahim Sarr,Sunday,08:00,08:30,Review Monday class lists,Check names expected in Monday classes
Ibrahim Sarr,Sunday,08:30,09:00,Prepare Monday attendance sheets,Print attendance sheets for Monday
Ibrahim Sarr,Sunday,09:00,09:30,Check Monday fee due list,List fees due on Monday
Ibrahim Sarr,Sunday,09:30,10:00,Prepare Monday receipt book,Confirm receipt numbers are ready
Ibrahim Sarr,Sunday,10:30,11:00,Organize student folders,Put folders in name order
Ibrahim Sarr,Sunday,11:00,11:30,Check missing Monday documents,List folders missing a required paper
Ibrahim Sarr,Sunday,11:30,12:00,Write Monday records checklist,List records that must be done on Monday
Ibrahim Sarr,Sunday,13:00,13:30,Update the student directory,Correct names and phone numbers
Ibrahim Sarr,Sunday,13:30,14:00,Archive last week files,Move last week's finished files to archive
Ibrahim Sarr,Sunday,14:00,14:30,Check record backups,Confirm last week's backup can be opened
Ibrahim Sarr,Sunday,14:30,15:00,Prepare Monday enrollment forms,Print blank forms for new students
Ibrahim Sarr,Sunday,15:00,15:30,Save Sunday record checks,Store the checklist and folder notes
Ibrahim Sarr,Sunday,15:30,16:00,Send Monday records note,Tell the administrator that Monday records are ready`;
