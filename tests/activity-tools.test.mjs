import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dailyTotals,monthDates,weekTotals,activityShortcuts,validDuration} from '../src/activity-tools.mjs';
test('seven days include selected day, missing durations stay separate',()=>{
 const rows=[{kind:'exercise',day:'2026-09-21',calories:100,duration_minutes:20},{kind:'exercise',day:'2026-09-27',calories:80,duration_minutes:null},{kind:'exercise',day:'2026-09-20',calories:999,duration_minutes:99},{kind:'snack',day:'2026-09-27',calories:500}];
 const week=weekTotals(dailyTotals([],rows),'2026-09-27');
 assert.equal(week.firstDay,'2026-09-21');assert.equal(week.count,2);assert.equal(week.calories,180);assert.equal(week.minutes,20);assert.equal(week.missing,1);assert.equal(week.activeDays,2);
 assert.equal(week.net,-320);
});
test('month fills Monday through Sunday across years, leap days and six-week months', () => {
 for (const [month, first, last, length] of [
   ['2026-12','2026-11-30','2027-01-03',35],
   ['2027-02','2027-02-01','2027-02-28',28],
   ['2024-02','2024-01-29','2024-03-03',35],
   ['2026-03','2026-02-23','2026-04-05',42]
 ]) {
   const days = monthDates(month);
   assert.equal(days[0],first);
   assert.equal(days.at(-1),last);
   assert.equal(days.length,length);
   for (let i=1; i<days.length; i++) assert.equal(Date.parse(days[i])-Date.parse(days[i-1]),86400000);
 }
});
test('calendar and week use meal snapshots, snacks and exercise once across a month boundary', () => {
 const day = '2026-11-30';
 const totals = dailyTotals([
   {day,meal:'breakfast',baseline:500,calories:600},
   {day,meal:'snack',baseline:0,calories:200},
   {day:'2026-12-01',meal:'dinner',baseline:750,calories:0}
 ],[
   {day,kind:'snack',calories:200},
   {day,kind:'exercise',calories:150,duration_minutes:20},
   {day,kind:'exercise',calories:60,duration_minutes:null},
   {day:'2026-12-07',kind:'snack',calories:900}
 ]);
 assert.deepEqual(totals.get(day),{intake:800,meals:1,calories:210,minutes:20,missing:1,count:2,net:-90});
 assert.equal(totals.get('2026-12-01').intake,0);
 assert.equal(totals.has('2026-12-02'),false);
 assert.equal(weekTotals(totals,'2026-12-06').net,660);
});
test('shortcuts require three matching activities and calories, use latest known duration',()=>{
 const rows=[{id:'1',day:'2026-09-01',kind:'exercise',note:'晚饭前20分钟步行',calories:130,duration_minutes:20},{id:'2',day:'2026-09-02',kind:'exercise',note:'晚饭前步行',calories:130,duration_minutes:null},{id:'3',day:'2026-09-03',kind:'exercise',note:'晚饭前18分钟步行',calories:130,duration_minutes:18},{id:'4',day:'2026-09-04',kind:'exercise',note:'晚饭前步行',calories:200,duration_minutes:30}];
 assert.deepEqual(activityShortcuts(rows,'exercise'),[{note:'晚饭前步行',calories:130,count:3,duration_minutes:18}]);assert.deepEqual(activityShortcuts(rows.slice(0,2),'exercise'),[]);
});
test('different walking routes with equal calories are not merged into a shortcut',()=>{
 const rows=['步行：路线甲','步行：路线乙','步行：路线丙'].map((note,i)=>({id:String(i),day:'2026-09-01',kind:'exercise',note,calories:80,duration_minutes:12}));
 assert.deepEqual(activityShortcuts(rows,'exercise'),[]);
 const repeated=[...rows,{...rows[0],id:'3'},{...rows[0],id:'4'}];
 assert.deepEqual(activityShortcuts(repeated,'exercise'),[{note:'步行：路线甲',calories:80,count:3,duration_minutes:12}]);
});
test('duration accepts unknown but rejects invalid numeric values',()=>{
 assert.equal(validDuration(''),true);assert.equal(validDuration('25'),true);
 for(const value of ['0','-1','1.5','1441','bad'])assert.equal(validDuration(value),false);
});
