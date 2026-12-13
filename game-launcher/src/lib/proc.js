'use strict';
// Pause / resume another process. Linux: SIGSTOP/SIGCONT. Windows: NtSuspendProcess via PowerShell.
const { execFile } = require('child_process');

function winSuspend(pid, suspend) {
  const fn = suspend ? 'NtSuspendProcess' : 'NtResumeProcess';
  const script = `$s='[DllImport("ntdll.dll")] public static extern int ${fn}(IntPtr h);';` +
    `$t=Add-Type -MemberDefinition $s -Name N -Namespace W -PassThru;` +
    `$p=Get-Process -Id ${Number(pid)};exit $t::${fn}($p.Handle)`;
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true, timeout: 10000 },
      (err) => (err ? reject(err) : resolve()));
  });
}

async function setPaused(pid, paused) {
  if (process.platform === 'win32') return winSuspend(pid, paused);
  process.kill(pid, paused ? 'SIGSTOP' : 'SIGCONT');
}

module.exports = { setPaused };
