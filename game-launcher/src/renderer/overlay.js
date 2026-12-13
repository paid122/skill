'use strict';
const $ = (id) => document.getElementById(id);
const clock = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
function render(s) {
  const label = { starting: 'Starting', shaders: 'Building shaders', running: 'Playing', paused: 'Paused' }[s.phase] || '';
  $('phase').textContent = label;
  $('led').className = s.phase === 'paused' ? 'paused' : s.phase === 'running' ? '' : 'busy';
  $('time').textContent = s.startedAt ? clock(Date.now() - s.startedAt) : '';
  $('sub').textContent = s.phase === 'shaders' ? 'First launch: stutter is normal for now'
    : s.phase === 'paused' ? 'F9 to resume' : 'F9 pause · F12 screenshot · Ctrl+F5 restart';
  $('toast').textContent = s.toast ? s.toast.text : '';
}
window.launcher.onState(render);
window.launcher.state().then(render);
