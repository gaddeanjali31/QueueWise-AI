import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";

import { DoctorStatCards, MissedAppointmentsList } from "../src/components/DoctorStats.jsx";

const text = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const stats = {
  active: 7,
  today: 3,
  missed: 2,
  recentMissed: [
    { _id: "m1", patientName: "Asha Rao", appointmentDate: new Date(2026, 2, 13, 9, 30).toISOString() },
    { _id: "m2", patientName: "Ben Cole", appointmentDate: new Date(2026, 2, 12, 16, 0).toISOString() },
  ],
};

test("the three statistics cards show the doctor's numbers", () => {
  const body = text(renderToString(h(DoctorStatCards, { stats })));
  assert.match(body, /Active Appointments 7/);
  assert.match(body, /Today's Appointments 3/);
  assert.match(body, /Missed Appointments 2/);
});

test("zero is shown as 0 - an empty doctor is not an error", () => {
  const body = text(
    renderToString(h(DoctorStatCards, { stats: { active: 0, today: 0, missed: 0, recentMissed: [] } }))
  );
  assert.match(body, /Active Appointments 0/);
  assert.match(body, /Today's Appointments 0/);
  assert.match(body, /Missed Appointments 0/);
});

test("before statistics load, or if they fail, the cards show '--' instead of a misleading 0", () => {
  for (const missing of [null, undefined]) {
    const body = text(renderToString(h(DoctorStatCards, { stats: missing })));
    assert.match(body, /Active Appointments --/);
    assert.match(body, /Today's Appointments --/);
    assert.match(body, /Missed Appointments --/);
  }
});

test("the missed list shows patient names and scheduled times", () => {
  const html = renderToString(h(MissedAppointmentsList, { stats }));
  const body = text(html);
  assert.match(body, /Missed Appointments/);
  assert.match(body, /Asha Rao/);
  assert.match(body, /Ben Cole/);
  assert.match(body, /9:30 AM|9:30\s?am/i);
  assert.match(html, /<th scope="col">Patient<\/th>/);
  assert.match(html, /<caption class="visually-hidden">/);
});

test("the missed list has a clear empty state", () => {
  for (const empty of [null, { recentMissed: [] }]) {
    const body = text(renderToString(h(MissedAppointmentsList, { stats: empty })));
    assert.match(body, /No missed appointments\./);
  }
});
