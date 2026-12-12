import { app } from './cloudbase-client.js';
import { dailyTotals, monthDates, weekTotals, activityShortcuts, validDuration } from './activity-tools.mjs';
import { MEALS, ACTIVITY_TYPES, todayShanghai, endDate, planDays, planProgress, difference, targetKcal, validCalories, describeDifference } from './calorie-math.mjs';

const $ = id => document.getElementById(id);
const { adminUid } = window.CLOUDBASE_CONFIG;
const names = { breakfast: '早餐', lunch: '中餐', dinner: '晚餐', snack: '加餐', exercise: '运动消耗' };
const auth = app.auth, db = app.rdb();
const defaultPlan = () => ({ id: 'main', start_date: todayShanghai(), breakfast: 550, lunch: 880, dinner: 770 });
const blankEditor = () => ({ id: null, note: '', calories: '', duration: '' });
let plan = defaultPlan(), meals = [], entries = [], fixedShortcuts = [], loaded = false, allowed = false, busy = false;
const drafts = {};
const editors = { snack: blankEditor(), exercise: blankEditor() };
let summaryDay = todayShanghai();
let calendarMonth = summaryDay.slice(0, 7);
let totals = new Map();

$('date').value = todayShanghai();
$('date').max = todayShanghai();
function checked(result) { if (result.error) throw result.error; return result.data; }
function status(message, error = false) { if (!error) $('retry').hidden = true; $('status').textContent = message; $('status').classList.toggle('error', error); }
function admin(session) { return session?.user?.id === adminUid; }
function selectedDay() { return $('date').value; }
function validDay(day) { return /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= todayShanghai(); }
function controls() {
  document.querySelectorAll('button').forEach(b => { b.disabled = busy || (!loaded && !!b.closest('#meals, #activities, #settings-form')); });
  $('next-month').disabled = busy || calendarMonth >= summaryDay.slice(0, 7);
  $('prev-month').disabled = busy || calendarMonth === '0001-01';
  $('date').disabled = busy;
  document.querySelectorAll('#meals input, #activities input').forEach(i => { i.disabled = busy || !loaded; });
}
function mealCard(meal, day) {
  const row = meals.find(r => r.day === day && r.meal === meal);
  const form = document.createElement('form'); form.className = 'meal';
  form.innerHTML = `<div class="meal-top"><h2>${names[meal]}</h2><span>${row ? '已记录' : '未记录'}</span></div><p class="baseline">对比基准 ${row ? row.baseline : plan[meal]} 千卡</p><label>本餐总摄入 · 千卡<input type="number" min="0" max="10000" step="1" placeholder="输入千卡" required></label><p class="result${difference(row) < 0 ? ' over' : ''}">${row ? describeDifference(difference(row)) : '差额 0 千卡'}</p><div class="meal-actions"><button type="submit">${row ? '更新记录' : '保存记录'}</button>${row ? '<button class="secondary" type="button">清除记录</button>' : ''}</div>`;
  const input = form.querySelector('input'), key = `${day}_${meal}`;
  input.value = drafts[key] ?? (row ? row.calories : '');
  input.addEventListener('input', () => { drafts[key] = input.value; });
  form.addEventListener('submit', event => { event.preventDefault(); void run(async () => {
    if (!validDay(day)) throw new Error('请选择今天或之前的日期。');
    if (!validCalories(input.value)) throw new Error('请输入 0–10000 的整数千卡。');
    await requireAdmin();
    checked(await db.from('calorie_meals').upsert({ id: key, day, meal, calories: Number(input.value), baseline: row ? row.baseline : plan[meal] }, { onConflict: 'id' }));
    delete drafts[key]; await afterSave(`${day} 的${names[meal]}已保存。`);
  }); });
  form.querySelector('.secondary')?.addEventListener('click', () => {
    if (!confirm(`清除 ${day} 的${names[meal]}记录？`)) return;
    void run(async () => { await requireAdmin(); checked(await db.from('calorie_meals').delete().eq('id', row.id)); delete drafts[key]; await afterSave('记录已清除。'); });
  });
  return form;
}
function activityCard(kind, day) {
  const rows = entries.filter(r => r.day === day && r.kind === kind);
  const sum = rows.reduce((n, r) => n + r.calories, 0), editor = editors[kind];
  const card = document.createElement('section'); card.className = 'meal activity';
  card.innerHTML = `<div class="meal-top"><h2>${names[kind]}</h2><span>${rows.length} 条记录</span></div><p class="baseline">${kind === 'snack' ? '摄入抵扣净减少' : '消耗计入净减少'}</p><p class="result${kind === 'snack' && sum ? ' over' : ''}">${kind === 'snack' ? '摄入' : '消耗'}合计 ${sum.toLocaleString()} 千卡</p><div class="activity-list"></div><form class="activity-form"><label>做了什么<input name="note" type="text" maxlength="200" placeholder="${kind === 'snack' ? '例如：一杯奶茶' : '例如：快走 30 分钟'}" required></label><label>热量 · 千卡<input name="calories" type="number" min="0" max="10000" step="1" placeholder="输入千卡" required></label><div class="meal-actions"><button type="submit">${editor.id ? '保存修改' : '添加记录'}</button>${editor.id ? '<button class="secondary cancel-edit" type="button">取消编辑</button>' : ''}</div></form>`;
  const list = card.querySelector('.activity-list');
  for (const row of rows) {
    const item = document.createElement('div'); item.className = 'activity-item';
    const detail = document.createElement('span'); detail.textContent = `${row.note} · ${row.calories.toLocaleString()} 千卡${kind === 'exercise' ? ` · ${row.duration_minutes == null ? '时长待补充' : row.duration_minutes + ' 分钟'}` : ''}`;
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'secondary'; edit.textContent = '编辑';
    edit.addEventListener('click', () => { editors[kind] = { id: row.id, note: row.note, calories: String(row.calories), duration: row.duration_minutes == null ? '' : String(row.duration_minutes) }; render(); });
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'secondary'; remove.textContent = '删除';
    remove.addEventListener('click', () => { if (!confirm(`删除“${row.note}”这条记录？`)) return; void run(async () => {
      await requireAdmin(); checked(await db.from('calorie_entries').delete().eq('id', row.id));
      if (editors[kind].id === row.id) editors[kind] = blankEditor();
      await afterSave('记录已删除。');
    }); });
    item.append(detail, edit, remove); list.append(item);
  }
  if (!rows.length) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = '当天暂无记录'; list.append(empty); }
  const form = card.querySelector('form'), note = form.elements.namedItem('note'), calories = form.elements.namedItem('calories');
  let duration;
  if (kind === 'exercise') {
    const label = document.createElement('label'); label.textContent = '运动时长 · 分钟';
    duration = document.createElement('input'); duration.type = 'number'; duration.min = '1'; duration.max = '1440'; duration.step = '1'; duration.placeholder = '可留空，之后补充';
    duration.value = editor.duration; label.append(duration); calories.closest('label').after(label);
    duration.addEventListener('input', () => { editor.duration = duration.value; });
  }
  note.value = editor.note; calories.value = editor.calories;
  note.addEventListener('input', () => { editor.note = note.value; });
  calories.addEventListener('input', () => { editor.calories = calories.value; });
  const shortcuts = document.createElement('div'); shortcuts.className = 'shortcuts';
  const caption = document.createElement('p'); caption.className = 'empty'; caption.textContent = '常用项 · 点击只填入，不保存'; shortcuts.append(caption);
  const fixed = fixedShortcuts.filter(item => item.kind === kind).map(item => ({ ...item, fixed: true }));
  const items = [...fixed, ...activityShortcuts(entries, kind).filter(item => !fixed.some(f => f.note === item.note && f.calories === item.calories))];
  for (const item of items) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'shortcut';
    button.textContent = `${item.note} · ${item.calories} 千卡${kind === 'exercise' && item.duration_minutes != null ? ` · ${item.duration_minutes} 分钟` : ''}`;
    button.title = item.fixed ? '固定快捷项；点击填入，可继续修改' : `已记录 ${item.count} 次${kind === 'exercise' ? '；时长参考最近一次已填写的记录，可调整' : ''}`;
    button.addEventListener('click', () => {
      note.value = editor.note = item.note; calories.value = editor.calories = String(item.calories);
      if (duration) duration.value = editor.duration = item.duration_minutes == null ? '' : String(item.duration_minutes);
      note.focus();
    });
    shortcuts.append(button);
  }
  if (!items.length) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = '同类项目、相同热量累计记录 3 次后会显示在这里。'; shortcuts.append(empty); }
  card.append(shortcuts);
  form.addEventListener('submit', event => { event.preventDefault(); void run(async () => {
    const text = note.value.trim();
    if (!validDay(day)) throw new Error('请选择今天或之前的日期。');
    if (!text || text.length > 200) throw new Error('备注需填写 1–200 个字符。');
    if (!validCalories(calories.value)) throw new Error('请输入 0–10000 的整数千卡。');
    if (duration && !validDuration(duration.value)) throw new Error('运动时长需填写 1–1440 的整数分钟，或暂时留空。');
    const durationMinutes = duration && duration.value !== '' ? Number(duration.value) : null;
    await requireAdmin();
    if (editor.id) checked(await db.from('calorie_entries').update({ note: text, calories: Number(calories.value), duration_minutes: durationMinutes }).eq('id', editor.id).eq('day', day).eq('kind', kind));
    else checked(await db.from('calorie_entries').insert({ id: crypto.randomUUID(), day, kind, note: text, calories: Number(calories.value), duration_minutes: durationMinutes }));
    editors[kind] = blankEditor(); await afterSave(editor.id ? '记录已修改。' : '记录已添加。');
  }); });
  card.querySelector('.cancel-edit')?.addEventListener('click', () => { editors[kind] = blankEditor(); render(); });
  return card;
}
function render() {
  const day = selectedDay();
  totals = dailyTotals(meals, entries);
  const selected = totals.get(day) ?? { intake: 0, meals: 0, net: 0 };
  renderPlanSummary();
  $('start-date').value = plan.start_date;
  MEALS.forEach(m => { $(`base-${m}`).value = plan[m]; });
  $('intake').textContent = loaded ? `${selected.intake.toLocaleString()} 千卡` : '—';
  $('coverage').textContent = loaded ? `${selected.meals} / 3 餐已记录` : '登录后查看';
  $('day-diff').textContent = loaded ? `${selected.net.toLocaleString()} 千卡` : '—';
  $('estimate').hidden = !loaded;
  if (!loaded || $('estimate').dataset.day !== day) resetEstimate();
  $('estimate').dataset.day = day;
  $('meals').replaceChildren(...MEALS.map(m => mealCard(m, day)));
  $('activities').replaceChildren(...ACTIVITY_TYPES.map(k => activityCard(k, day)));
  renderWeek(day);
  renderCalendar();
  controls();
}
function renderPlanSummary() {
  summaryDay = todayShanghai();
  const all = [...meals.filter(r => MEALS.includes(r.meal)), ...entries];
  const { daysLeft, total, remaining, daily } = planProgress(plan.start_date, all, summaryDay);
  $('period').textContent = `${plan.start_date} 至 ${endDate(plan.start_date)}（${planDays(plan.start_date)} 天） · 剩余 ${daysLeft} 天`;
  $('remaining-target').textContent = loaded ? `剩余计划差额 ${remaining.toLocaleString()} 千卡` : '登录后查看剩余差额';
  $('daily-target').textContent = !loaded ? '日均计划差额：登录后计算' : remaining === 0 ? '日均计划差额 0 千卡（记录目标已达成）' : daily === null ? '计划已到期，无法计算剩余日均差额' : `日均计划差额 ${daily.toLocaleString()} 千卡`;
  $('daily-target').title = loaded && daily !== null ? `${remaining.toLocaleString()} 千卡 ÷ ${daysLeft} 天，向上取整` : '';
  const currentDailyTarget = remaining === 0 ? 0 : daily;
  $('week-target').textContent = !loaded ? '—' : currentDailyTarget === null ? '计划已到期' : `${(currentDailyTarget * 7).toLocaleString()} 千卡`;
  $('total-diff').textContent = loaded ? `${total.toLocaleString()} 千卡` : '—';
  $('progress-text').textContent = loaded ? `目标进度 ${(total / targetKcal() * 100).toFixed(1)}%` : '登录后查看';
  $('progress').style.width = `${loaded ? Math.min(100, Math.max(0, total / targetKcal() * 100)) : 0}%`;
}
function refreshPlanDay() {
  const today = todayShanghai();
  if (today !== summaryDay) {
    $('date').max = today;
    renderPlanSummary();
    renderCalendar();
    controls();
  }
}
setInterval(refreshPlanDay, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshPlanDay(); });
function renderWeek(day) {
  const week = weekTotals(totals, day);
  $('week-range').textContent = `${week.firstDay} 至 ${day}`;
  $('week-net').textContent = loaded ? `${week.net.toLocaleString()} 千卡` : '—';
  const duration = week.missing && !week.minutes ? '待补充' : `${week.minutes} 分钟`;
  $('week-time').textContent = loaded ? duration : '—';
  const pending = week.missing ? ` · ${week.missing} 条运动时长待补充` : '';
  $('week-summary').textContent = loaded ? `${week.activeDays} 天 · ${week.count} 次 · 消耗 ${week.calories.toLocaleString()} 千卡${pending}` : '登录后查看';
}

function calendarCell(day) {
  const item = totals.get(day);
  const cell = document.createElement('td');
  const future = day > summaryDay;
  const outside = !day.startsWith(calendarMonth);
  const content = document.createElement(future ? 'div' : 'button');
  content.className = 'calendar-day';
  cell.classList.toggle('outside', outside);
  cell.classList.toggle('future', future);
  const date = document.createElement('strong');
  const number = Number(day.slice(8));
  date.textContent = outside ? `${Number(day.slice(5, 7))}/${number}` : `${number}日`;
  if (day === summaryDay) date.setAttribute('aria-current', 'date');
  content.append(date);
  if (!future) {
    content.type = 'button';
    content.dataset.day = day;
    content.setAttribute('aria-pressed', String(day === selectedDay()));
    content.setAttribute('aria-label', `${day}，暂无记录`);
  }
  if (item && !future) {
    let minutes = item.minutes;
    let time = `运动时长 ${minutes} 分钟`;
    if (item.missing) {
      time = (minutes ? `已记录 ${time}，` : '') + `${item.missing} 条运动时长待补充`;
      minutes = minutes ? `${minutes}+` : '待补';
    }
    content.title = `${day}，已记录 ${item.meals} 餐，热量摄入 ${item.intake} 千卡，运动 ${item.count} 次，运动消耗 ${item.calories} 千卡，${time}，净减少 ${item.net} 千卡`;
    content.setAttribute('aria-label', content.title);
    for (const value of [item.intake, item.calories, minutes, item.net]) {
      const line = document.createElement('span');
      line.textContent = value;
      content.append(line);
    }
    content.lastElementChild.className = item.net < 0 ? 'net over' : 'net';
  } else if (!future) {
    content.append('—');
  }
  cell.append(content);
  return cell;
}

function renderCalendar() {
  $('calendar').hidden = !loaded;
  const body = $('calendar-days');
  body.replaceChildren();
  if (!loaded) return;
  const [year, month] = calendarMonth.split('-');
  $('calendar-month').textContent = `${year} 年 ${Number(month)} 月`;
  const days = monthDates(calendarMonth);
  for (let index = 0; index < days.length; index += 7) {
    const row = body.insertRow();
    const labels = document.createElement('th');
    labels.scope = 'row';
    labels.innerHTML = '<strong>日期</strong><span>热量摄入</span><span>运动消耗</span><span>运动时长</span><span>净减少</span>';
    row.append(labels, ...days.slice(index, index + 7).map(calendarCell));
  }
}

function shiftMonth(offset) {
  const date = new Date(calendarMonth + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  calendarMonth = date.toISOString().slice(0, 7);
  renderCalendar();
  controls();
}

function selectDay(day) {
  if (!validDay(day)) day = todayShanghai();
  if (day !== $('date').dataset.selected) {
    for (const kind of ACTIVITY_TYPES) editors[kind] = blankEditor();
  }
  $('date').dataset.selected = day;
  $('date').value = day;
  calendarMonth = day.slice(0, 7);
  render();
}
async function requireAdmin() { const data = checked(await auth.getSession()); if (!admin(data?.session)) { clearPrivate(); throw new Error('请先用 homer 登录。'); } }
function clearPrivate() {
  for (const key of Object.keys(drafts)) delete drafts[key];
  for (const kind of ACTIVITY_TYPES) editors[kind] = blankEditor();
  allowed = false; loaded = false; meals = []; entries = []; fixedShortcuts = []; plan = defaultPlan();
  $('login').hidden = false; $('logout').hidden = true; render();
}
async function fetchAll(table, columns) {
  const all = [];
  for (let offset = 0; ; offset += 500) {
    const rows = checked(await db.from(table).select(columns).order('id').range(offset, offset + 499));
    all.push(...rows); if (rows.length < 500) return all;
  }
}
async function load() {
  await requireAdmin();
  const plans = checked(await db.from('calorie_plan').select('*').eq('id', 'main'));
  if (!plans?.length) throw new Error('计划尚未初始化，请先执行饮食记录数据库脚本。');
  const nextMeals = await fetchAll('calorie_meals', 'id,day,meal,calories,baseline');
  const nextEntries = await fetchAll('calorie_entries', 'id,day,kind,note,calories,duration_minutes');
  const nextShortcuts = await fetchAll('calorie_shortcuts', 'id,kind,note,calories,duration_minutes');
  if (!allowed) return;
  plan = plans[0]; meals = nextMeals; entries = nextEntries; fixedShortcuts = nextShortcuts; loaded = true; render();
}
async function afterSave(message) {
  try { await load(); status(message); }
  catch { loaded = false; meals = []; entries = []; render(); status('已保存，但刷新失败。请刷新页面重新读取，不要重复提交。', true); }
}
async function run(action) {
  if (busy) return; busy = true; controls();
  try { await action(); }
  catch (error) {
    const code = String(error?.code || '');
    const message = /PGRST205|42P01/.test(code) ? '记录表尚未创建，请检查数据库迁移。' : /42501/.test(code) ? '数据库拒绝访问，请检查表权限。' : error instanceof Error && !code ? error.message : '连接失败，请检查网络或数据库配置。';
    const safeCode = /^[A-Za-z0-9_.-]{1,80}$/.test(code) ? code : '';
    status(message + (safeCode ? `（错误码：${safeCode}）` : ''), true);
    $('retry').hidden = false; if (!allowed) $('login').hidden = false;
  } finally { busy = false; controls(); }
}
$('retry').addEventListener('click', () => void run(async () => {
  status('正在重新连接…'); const data = checked(await auth.getSession());
  if (!admin(data?.session)) { clearPrivate(); status('请重新登录。'); return; }
  allowed = true; $('login').hidden = true; $('logout').hidden = false;
  await load(); status('已从云端读取。');
}));
$('date').dataset.selected = selectedDay();
$('date').addEventListener('change', () => selectDay(selectedDay()));
$('prev-month').addEventListener('click', () => shiftMonth(-1));
$('next-month').addEventListener('click', () => shiftMonth(1));
$('calendar-today').addEventListener('click', () => selectDay(todayShanghai()));
$('calendar-days').addEventListener('click', event => {
  const button = event.target.closest('button[data-day]');
  if (!button || busy) return;
  selectDay(button.dataset.day);
  $('calendar-days').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
});
$('login').addEventListener('submit', event => { event.preventDefault(); void run(async () => {
  status('正在登录…'); const password = $('password').value; $('password').value = '';
  checked(await auth.signInWithPassword({ username: $('username').value.trim(), password }));
  const data = checked(await auth.getSession());
  if (!admin(data?.session)) { checked(await auth.signOut()); throw new Error('此账号没有记录权限。'); }
  allowed = true; $('login').hidden = true; $('logout').hidden = false;
  await load(); status('已从云端读取。');
}); });
$('logout').addEventListener('click', () => void run(async () => { checked(await auth.signOut()); clearPrivate(); status('已退出登录。'); }));
$('settings-form').addEventListener('submit', event => { event.preventDefault(); void run(async () => {
  await requireAdmin(); const next = { id: 'main', start_date: $('start-date').value };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next.start_date) || next.start_date < '2000-01-01' || next.start_date > '2100-01-01') throw new Error('请填写有效的开始日期。');
  for (const meal of MEALS) {
    const value = $(`base-${meal}`).value;
    if (!validCalories(value) || Number(value) < 1) throw new Error('餐次基准必须是 1–10000 的整数。');
    next[meal] = Number(value);
  }
  checked(await db.from('calorie_plan').upsert(next, { onConflict: 'id' }));
  await afterSave('设置已保存，已有餐次的对比基准保持不变。');
}); });
const estimateForm = $('estimate-form'), output = $('estimate-output');
const kindInput = $('estimate-kind'), description = $('estimate-text'), weight = $('estimate-weight');
let estimateId = 0;
function resetEstimate() {
  estimateId++;
  estimateForm.querySelector('fieldset').disabled = false;
  description.value = '';
  output.replaceChildren();
}
kindInput.onchange = () => {
  const exercise = kindInput.value === 'exercise';
  weight.parentElement.hidden = !exercise;
  weight.disabled = !exercise;
  weight.required = exercise;
  description.placeholder = exercise ? '例如：平路快走 30 分钟，约 3 公里' : '例如：一碗米饭、两颗鸡蛋、半份炒青菜';
};
kindInput.onchange();
estimateForm.oninput = () => output.replaceChildren();
function fillEstimate(target, result) {
  if (!loaded || busy) return;
  const meal = MEALS.indexOf(target);
  const set = (input,value) => {
    input.value = value;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    return input;
  };
  let field;
  if (meal>=0) {
    field = set($('meals').children[meal].querySelector('input'),result.total);
  } else {
    if (editors[target].id) return alert('请先保存或取消正在编辑的记录。');
    const form = $('activities').children[ACTIVITY_TYPES.indexOf(target)].querySelector('form');
    set(form.elements.note,result.items.map(x=>x.name+' '+x.amount).join('、').slice(0,200));
    field = set(form.elements.calories,result.total);
    if (target==='exercise') set(form.querySelector('input[type=number]:not([name])'),result.minutes);
  }
  field.focus();
  field.scrollIntoView({block:'center'});
}
estimateForm.onsubmit = async event => {
  event.preventDefault();
  if (!loaded || busy || !description.value.trim()) return;
  const id = ++estimateId, kind = kindInput.value, exercise = kind==='exercise';
  const data = {kind,text:description.value.trim()};
  if (exercise) data.weight = weight.valueAsNumber;
  const fields = estimateForm.querySelector('fieldset');
  fields.disabled = true;
  output.textContent = '正在估算…';
  try {
    const {result} = await app.callFunction({name:'estimateCalories',data});
    if (id!==estimateId) return;
    if (result.error || result.question) {
      output.textContent = result.error || result.question;
      return;
    }
    output.replaceChildren();
    function line(tag,text) {
      const node = document.createElement(tag);
      node.textContent = text;
      output.append(node);
      return node;
    }
    for (const item of result.items) line('div',item.name+' · '+item.amount+' · '+item.kcal+' 千卡');
    line('strong',(exercise?'额外消耗':'摄入合计')+'约 '+result.total+' 千卡'+(exercise?' · '+result.minutes+' 分钟':''));
    line('div','估算范围 '+result.low+'–'+result.high+' 千卡。'+result.reason);
    for (const target of exercise?['exercise']:[...MEALS,'snack']) {
      const button = line('button','填入'+names[target]);
      button.disabled = busy;
      button.onclick = () => fillEstimate(target,result);
    }
  } catch {
    if (id===estimateId) output.textContent = '云函数调用失败，请检查登录状态和网络后重试。';
  } finally {
    if (id===estimateId) fields.disabled = false;
  }
};
auth.onAuthStateChange(event => { if (event === 'SIGNED_OUT') { clearPrivate(); status('已退出登录。'); } });
render();
void run(async () => {
  const data = checked(await auth.getSession());
  if (!admin(data?.session)) { clearPrivate(); status('登录后可以记录与查看个人数据。'); return; }
  allowed = true; $('logout').hidden = false; await load(); status('已从云端读取。');
});
