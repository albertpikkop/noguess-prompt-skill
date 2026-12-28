# Run a program the way Codex runs a command: stdin closed, stdout and stderr read through pipes
# until they close. Dot-source this file, then:
#   $r = Invoke-Piped -Exe powershell -Argv @('-NoProfile', '-File', 'x.ps1') -TimeoutSec 300
# $r.Exited      the program ended within the time limit
# $r.PipesClosed its output pipes closed too (no process it started still holds them)
# $r.ExitAt / $r.ClosedAt  seconds after the start; $r.Code; $r.Output (stdout + stderr so far)
# Nothing here waits for the program's children: a service it leaves running is fine, as long
# as that service does not hold the output pipes.
if (-not ('PipedRun' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Text;
using System.Threading;

public class PipedResult {
  public bool Exited; public bool PipesClosed; public int Code;
  public double ExitAt; public double ClosedAt; public string Output;
}

public static class PipedRun {
  static string Quote(string a) {
    if (a.Length > 0 && a.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0) return a;
    // Enough for our arguments: paths and words, with no trailing backslash.
    return "\"" + a.Replace("\"", "\\\"") + "\"";
  }

  public static PipedResult Run(string exe, string[] argv, int timeoutMs) {
    var psi = new ProcessStartInfo(exe);
    var parts = new string[argv.Length];
    for (int i = 0; i < argv.Length; i++) parts[i] = Quote(argv[i]);
    psi.Arguments = string.Join(" ", parts);
    psi.UseShellExecute = false;
    psi.CreateNoWindow = true;
    psi.RedirectStandardInput = true;
    psi.RedirectStandardOutput = true;
    psi.RedirectStandardError = true;
    var sb = new StringBuilder();
    var gate = new object();
    var sw = Stopwatch.StartNew();
    var p = Process.Start(psi);
    p.StandardInput.Close();
    var t1 = new Thread(() => Pump(p.StandardOutput, sb, gate)); t1.IsBackground = true; t1.Start();
    var t2 = new Thread(() => Pump(p.StandardError, sb, gate)); t2.IsBackground = true; t2.Start();
    var res = new PipedResult();
    res.Exited = p.WaitForExit(timeoutMs);
    res.ExitAt = sw.Elapsed.TotalSeconds;
    if (res.Exited) {
      int left = Math.Max(2000, timeoutMs - (int)sw.ElapsedMilliseconds);
      res.PipesClosed = t1.Join(left) && t2.Join(2000);
      res.ClosedAt = sw.Elapsed.TotalSeconds;
      res.Code = p.ExitCode;
    } else {
      res.Code = -1;
      try { p.Kill(); } catch (Exception) { }
    }
    lock (gate) { res.Output = sb.ToString(); }
    return res;
  }

  static void Pump(System.IO.StreamReader r, StringBuilder sb, object gate) {
    var buf = new char[4096];
    int n;
    try {
      while ((n = r.Read(buf, 0, buf.Length)) > 0) { lock (gate) { sb.Append(buf, 0, n); } }
    } catch (Exception) { }
  }
}
'@
}

function Invoke-Piped([string]$Exe, [string[]]$Argv, [int]$TimeoutSec = 300) {
  return [PipedRun]::Run($Exe, $Argv, $TimeoutSec * 1000)
}

# Run an installer through pipes and stop with the output so far when it does not come back:
# either it ran past the time limit, or it ended but a process it started still holds its output.
function Invoke-PipedOrFail([string]$Label, [string]$Exe, [string[]]$Argv, [int]$TimeoutSec = 300) {
  $r = Invoke-Piped $Exe $Argv $TimeoutSec
  Write-Host "----- $Label output -----"
  Write-Host $r.Output
  Write-Host "----- end of $Label output -----"
  if (-not $r.Exited) { Write-Host "FAIL $Label did not finish within $TimeoutSec s (output so far above)"; exit 1 }
  if (-not $r.PipesClosed) {
    Write-Host ("FAIL {0} ended after {1:N1} s, but its output pipe was still open {2:N1} s later: a process it started (the service) holds it, so a caller reading the output, as Codex does, would wait for ever" -f $Label, $r.ExitAt, ($r.ClosedAt - $r.ExitAt))
    exit 1
  }
  Write-Host ("ok   {0} returned through a pipe: ended after {1:N1} s, pipes closed after {2:N1} s, exit {3}" -f $Label, $r.ExitAt, $r.ClosedAt, $r.Code)
  return $r
}
