import { MEALS, totalDifference } from './calorie-math.mjs';

export function monthDates(month) {
  const first = new Date(month + '-01T00:00:00Z');
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  first.setUTCDate(1 - (first.getUTCDay() + 6) % 7);
  last.setUTCDate(last.getUTCDate() + (7 - last.getUTCDay()) % 7);
  const days = [];
  for (let date = first; date <= last; date.setUTCDate(date.getUTCDate() + 1)) {
    days.push(date.toISOString().slice(0, 10));
  }
  return days;
}

export function dailyTotals(meals, entries) {
  const records = new Map();
  for (const row of [...meals.filter(r => MEALS.includes(r.meal)), ...entries]) {
    if (!records.has(row.day)) records.set(row.day, []);
    records.get(row.day).push(row);
  }
  const totals = new Map();
  for (const [day, rows] of records) {
    const exercise = rows.filter(r => r.kind === 'exercise');
    const food = rows.filter(r => r.kind !== 'exercise');
    totals.set(day, {
      intake: food.reduce((sum, r) => sum + r.calories, 0),
      meals: food.filter(r => r.meal).length,
      calories: exercise.reduce((sum, r) => sum + r.calories, 0),
      minutes: exercise.reduce((sum, r) => sum + (r.duration_minutes ?? 0), 0),
      missing: exercise.filter(r => r.duration_minutes == null).length,
      count: exercise.length,
      net: totalDifference(rows)
    });
  }
  return totals;
}

export function validDuration(value) {
  return value === '' || (Number.isInteger(Number(value)) && Number(value) > 0 && Number(value) <= 1440);
}
export function weekTotals(totals, endDay) {
  const end = Date.parse(`${endDay}T00:00:00Z`);
  const week = { firstDay: new Date(end - 6 * 86400000).toISOString().slice(0, 10),
    count: 0, activeDays: 0, calories: 0, minutes: 0, missing: 0, net: 0 };
  for (const [day, item] of totals) {
    if (day < week.firstDay || day > endDay) continue;
    if (item.count) week.activeDays++;
    week.count += item.count;
    week.calories += item.calories;
    week.minutes += item.minutes;
    week.missing += item.missing;
    week.net += item.net;
  }
  return week;
}
export function shortcutDescription(kind, note) {
  const text = note.trim().replace(/\s+/g, ' ');
  if (kind === 'exercise') {
    // Keep the route and activity details; matching calories do not imply the same activity.
    return text.replace(/\d+(?:\.\d+)?\s*(?:分钟|小时)/g, '').replace(/\s+/g, ' ').trim() || text;
  }
  return text.replace(/^一个(.+)$/, '$1（1个）');
}
export function activityShortcuts(entries, kind) {
  const groups = new Map();
  for (const row of entries.filter(r => r.kind === kind).sort((a,b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))) {
    if (row.note === '此前记录的当日总量') continue;
    const note = shortcutDescription(kind, row.note);
    const key = JSON.stringify([note, row.calories]);
    if (!groups.has(key)) groups.set(key, { note, calories: row.calories, count: 0, duration_minutes: null });
    const item = groups.get(key); item.count++;
    if (row.duration_minutes != null) item.duration_minutes = row.duration_minutes;
  }
  return [...groups.values()].filter(r => r.count >= 3).sort((a,b) => b.count - a.count || a.note.localeCompare(b.note) || a.calories - b.calories);
}
