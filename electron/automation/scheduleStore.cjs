'use strict';
// Reminders and routines, kept on this PC and checked while Companio runs.

const fs = require('node:fs');
const path = require('node:path');
const { writeConfigAtomically } = require('./atomicConfigStore.cjs');

const MAX_REMINDERS = 100;
const MAX_ROUTINES = 20;
const MAX_COMMANDS = 8;
const REPEATS = ['', 'daily', 'weekdays', 'weekly'];
const TRIGGERS = ['', 'startup', 'ac', 'battery'];
// A routine that is this late is reported, not run: nobody is expecting it now.
const LATE_MS = 5 * 60 * 1000;

const bad = error => ({ success: false, error });
const clean = (value, max) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

// The next time after `now`, keeping the same clock time across summer-time changes.
function following(at, repeat, now) {
  const next = new Date(at);
  do {
    next.setDate(next.getDate() + (repeat === 'weekly' ? 7 : 1));
  } while (next.getTime() <= now || (repeat === 'weekdays' && (next.getDay() === 0 || next.getDay() === 6)));
  return next.getTime();
}

// "07:30" → the next time it is half past seven on a day the routine runs.
function nextClock(time, repeat, now) {
  const [hours, minutes] = time.split(':').map(Number);
  const at = new Date(now);
  at.setHours(hours, minutes, 0, 0);
  const weekend = at.getDay() === 0 || at.getDay() === 6;
  return at.getTime() > now && !(repeat === 'weekdays' && weekend) ? at.getTime() : following(at.getTime(), repeat || 'daily', now);
}

class ScheduleStore {
  constructor({ userData, now = Date.now }) {
    this.file = path.join(userData, 'companio_schedule.json');
    this.now = now;
  }

  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return {
        reminders: (Array.isArray(saved.reminders) ? saved.reminders : [])
          .filter(item => clean(item?.text, 200) && Number.isFinite(item.at) && REPEATS.includes(item.repeat)).slice(0, MAX_REMINDERS),
        routines: (Array.isArray(saved.routines) ? saved.routines : [])
          .filter(item => clean(item?.name, 40) && Array.isArray(item.commands))
          .map(item => ({
            ...item,
            enabled: item.enabled !== false,
            trigger: TRIGGERS.includes(item.trigger) ? item.trigger : ''
          }))
          .slice(0, MAX_ROUTINES)
      };
    } catch { return { reminders: [], routines: [] }; }
  }

  write(data) {
    try {
      writeConfigAtomically(this.file, data);
      return { success: true, ...data };
    } catch (error) { return bad('Could not save: ' + error.message); }
  }

  list() {
    return { success: true, ...this.load() };
  }

  addReminder(input) {
    const text = clean(input?.text, 200), repeat = input?.repeat || '';
    let at = Number(input?.at);
    if (!text) return bad('What should I remind you about?');
    if (!Number.isFinite(at) || !REPEATS.includes(repeat)) return bad('I did not get the time for that reminder.');
    if (at <= this.now()) {
      if (!repeat) return bad('That time has already passed.');
      at = following(at, repeat, this.now());
    }
    const data = this.load();
    if (data.reminders.length >= MAX_REMINDERS) return bad('You already have ' + MAX_REMINDERS + ' reminders. Cancel some first.');
    const reminder = { id: 'r' + this.now().toString(36) + Math.random().toString(36).slice(2, 6), text, at, repeat };
    data.reminders.push(reminder);
    data.reminders.sort((a, b) => a.at - b.at);
    const written = this.write(data);
    return written.success ? { ...written, reminder } : written;
  }

  // An id from the list, words from the reminder, or "all".
  cancelReminder(query) {
    const wanted = clean(query, 200).toLowerCase();
    if (!wanted) return bad('Which reminder?');
    const data = this.load();
    const byId = data.reminders.filter(item => item.id === wanted);
    const removed = wanted === 'all' ? data.reminders
      : byId.length ? byId : data.reminders.filter(item => item.text.toLowerCase().includes(wanted));
    if (!removed.length) return bad('I found no reminder about “' + wanted + '”.');
    data.reminders = data.reminders.filter(item => !removed.includes(item));
    const written = this.write(data);
    return written.success ? { ...written, removed } : written;
  }

  snoozeReminder(idOrQuery, minutes = 15, fallbackText = '') {
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins < 1 || mins > 1440) return bad('Snooze must be between 1 and 1440 minutes.');
    const wanted = clean(idOrQuery, 200).toLowerCase();
    const fallback = clean(fallbackText, 200);
    const nextAt = this.now() + Math.round(mins) * 60000;
    const data = this.load();
    let target = wanted ? data.reminders.find(item => item.id.toLowerCase() === wanted) : null;
    if (!target && wanted) target = data.reminders.find(item => item.text.toLowerCase().includes(wanted));
    if (target) {
      target.at = nextAt;
      data.reminders.sort((a, b) => a.at - b.at);
      const written = this.write(data);
      return written.success ? { ...written, reminder: target } : written;
    }
    if (!fallback) return bad('I found no reminder to snooze.');
    if (data.reminders.length >= MAX_REMINDERS) return bad('You already have ' + MAX_REMINDERS + ' reminders. Cancel some first.');
    const reminder = { id: 'r' + this.now().toString(36) + Math.random().toString(36).slice(2, 6), text: fallback, at: nextAt, repeat: '' };
    data.reminders.push(reminder);
    data.reminders.sort((a, b) => a.at - b.at);
    const written = this.write(data);
    return written.success ? { ...written, reminder } : written;
  }

  saveRoutine(input, previousName) {
    const name = clean(input?.name, 40).replace(/\s+routine$/i, '');
    const commands = (Array.isArray(input?.commands) ? input.commands : []).map(command => clean(command, 200)).filter(Boolean);
    const trigger = TRIGGERS.includes(input?.trigger) ? input.trigger : '';
    const time = trigger ? '' : (input?.time || '');
    const repeat = time ? input?.repeat || 'daily' : '';
    const enabled = input?.enabled !== false;
    if (!name || /["“”]/.test(name)) return bad('Give the routine a short name.');
    if (!commands.length || commands.length > MAX_COMMANDS) return bad('A routine needs between 1 and ' + MAX_COMMANDS + ' things to do.');
    if (time && (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !['daily', 'weekdays'].includes(repeat))) return bad('I did not get the time for that routine.');
    const data = this.load();
    const prevLower = clean(previousName, 40).replace(/\s+routine$/i, '').toLowerCase();
    const matchKey = prevLower || name.toLowerCase();
    const others = data.routines.filter(item => item.name.toLowerCase() !== matchKey);
    if (prevLower && others.some(item => item.name.toLowerCase() === name.toLowerCase())) {
      return bad('You already have a routine called “' + name + '”.');
    }
    if (others.length >= MAX_ROUTINES) return bad('You already have ' + MAX_ROUTINES + ' routines.');
    const routine = { name, commands, time, repeat, enabled, trigger, nextAt: enabled && time ? nextClock(time, repeat, this.now()) : 0 };
    data.routines = [...others, routine];
    const written = this.write(data);
    return written.success ? { ...written, routine } : written;
  }

  toggleRoutine(name, enabled) {
    const wanted = clean(name, 40).toLowerCase();
    const data = this.load();
    const target = data.routines.find(item => item.name.toLowerCase() === wanted);
    if (!target) return bad('There is no routine called “' + wanted + '”.');
    const nextEnabled = typeof enabled === 'boolean' ? enabled : target.enabled === false;
    target.enabled = nextEnabled;
    target.nextAt = nextEnabled && target.time ? nextClock(target.time, target.repeat || 'daily', this.now()) : 0;
    const written = this.write(data);
    return written.success ? { ...written, routine: target } : written;
  }

  triggeredRoutines(trigger) {
    if (!trigger || !TRIGGERS.includes(trigger)) return [];
    return this.load().routines
      .filter(item => item.enabled !== false && item.trigger === trigger)
      .map(item => item.name);
  }

  removeRoutine(name) {
    const wanted = clean(name, 40).toLowerCase();
    const data = this.load();
    const left = data.routines.filter(item => item.name.toLowerCase() !== wanted);
    if (left.length === data.routines.length) return bad('There is no routine called “' + wanted + '”.');
    data.routines = left;
    return this.write(data);
  }

  // Everything whose time has come. One-off reminders are removed; the rest move on.
  takeDue() {
    const now = this.now(), data = this.load(), reminders = [], routines = [];
    data.reminders = data.reminders.flatMap(item => {
      if (item.at > now) return [item];
      reminders.push({ ...item, late: now - item.at > LATE_MS });
      return item.repeat ? [{ ...item, at: following(item.at, item.repeat, now) }] : [];
    });
    data.routines = data.routines.map(item => {
      if (item.enabled === false || !item.nextAt || item.nextAt > now) return item;
      routines.push({ name: item.name, late: now - item.nextAt > LATE_MS });
      return { ...item, nextAt: following(item.nextAt, item.repeat || 'daily', now) };
    });
    // If nothing can be saved, stay quiet instead of ringing again every few seconds.
    if ((reminders.length || routines.length) && !this.write(data).success) return { reminders: [], routines: [] };
    return { reminders, routines };
  }
}

module.exports = { ScheduleStore, following, nextClock, MAX_COMMANDS, TRIGGERS };
