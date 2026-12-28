# (0.12) Hands for auto-voice.ts: looks at the CapCut window (OCR + colors) and sends mouse / keyboard input.
# One JSON command per stdin line -> one JSON reply per stdout line. ASCII only (Windows PowerShell 5.1).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -AssemblyName System.Drawing, System.Runtime.WindowsRuntime
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.Text; using System.Collections.Generic; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices; using System.Threading;
public static class Hand {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32")] static extern bool GetWindowRect(IntPtr h, out Box r);
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32")] static extern bool GetCursorPos(out Pt p);
  [DllImport("user32")] static extern uint SendInput(uint n, Input[] i, int size);
  [DllImport("user32")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32")] static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32")] static extern bool GetLastInputInfo(ref Last l);
  public struct Box { public int L, T, R, B; }
  public struct Pt { public int X, Y; }
  struct Last { public uint Size, Time; }
  [StructLayout(LayoutKind.Sequential)] struct MouseIn { public int X, Y; public uint Data, Flags, Time; public IntPtr Extra; }
  [StructLayout(LayoutKind.Sequential)] struct KeyIn { public ushort Vk, Scan; public uint Flags, Time; public IntPtr Extra; }
  [StructLayout(LayoutKind.Explicit)] struct Either { [FieldOffset(0)] public MouseIn M; [FieldOffset(0)] public KeyIn K; }
  struct Input { public uint Type; public Either U; }
  public static void Dpi() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { } }
  public static string Windows(HashSet<uint> pids) {
    var o = new List<string>(); IntPtr front = GetForegroundWindow();
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (!pids.Contains(p) || !IsWindowVisible(h)) return true;
      var c = new StringBuilder(200); GetClassName(h, c, 200); Box r; GetWindowRect(h, out r);
      o.Add("{\"id\":" + h.ToInt64() + ",\"cls\":\"" + c + "\",\"x\":" + r.L + ",\"y\":" + r.T + ",\"w\":" + (r.R - r.L) + ",\"h\":" + (r.B - r.T) + ",\"small\":" + (IsIconic(h) ? "true" : "false") + ",\"front\":" + (h == front ? "true" : "false") + ",\"dpi\":" + GetDpiForWindow(h) + "}");
      return true;
    }, IntPtr.Zero);
    return "[" + string.Join(",", o.ToArray()) + "]";
  }
  static void Send(Input i) { SendInput(1, new[] { i }, Marshal.SizeOf(typeof(Input))); }
  static void Key(ushort vk, ushort scan, uint flags) { var i = new Input(); i.Type = 1; i.U.K.Vk = vk; i.U.K.Scan = scan; i.U.K.Flags = flags; Send(i); }
  static void Mouse(uint flags, uint data) { var i = new Input(); i.Type = 0; i.U.M.Flags = flags; i.U.M.Data = data; Send(i); }
  public static void Front(IntPtr h, bool max) {
    if (max || IsIconic(h)) ShowWindow(h, 3);
    for (int k = 0; k < 5 && GetForegroundWindow() != h; k++) { Key(0x12, 0, 0); SetForegroundWindow(h); Key(0x12, 0, 2); Thread.Sleep(150); }
  }
  public static void Close(IntPtr h) { PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); }
  public static void Click(int x, int y) { SetCursorPos(x - 2, y - 1); Thread.Sleep(60); SetCursorPos(x, y); Thread.Sleep(90); Mouse(2, 0); Thread.Sleep(60); Mouse(4, 0); }
  public static void Move(int x, int y) { SetCursorPos(x, y); }
  public static void Wheel(int x, int y, int n) { SetCursorPos(x, y); Thread.Sleep(60); Mouse(0x800, unchecked((uint)(n * 120))); }
  public static void Press(ushort[] vk) { foreach (var v in vk) { Key(v, 0, 0); Thread.Sleep(30); } Array.Reverse(vk); foreach (var v in vk) { Key(v, 0, 2); Thread.Sleep(30); } }
  public static void Type(string s) { foreach (char c in s) { Key(0, c, 4); Key(0, c, 6); Thread.Sleep(15); } }
  public static string State() {
    Pt p; GetCursorPos(out p); var l = new Last(); l.Size = 8; GetLastInputInfo(ref l);
    return "{\"x\":" + p.X + ",\"y\":" + p.Y + ",\"idleMs\":" + unchecked((uint)Environment.TickCount - l.Time) + ",\"desk\":" + (GetForegroundWindow() == IntPtr.Zero ? "false" : "true") + ",\"front\":" + GetForegroundWindow().ToInt64() + "}";
  }
  public static Bitmap Shot(int x, int y, int w, int h, int zoom) {
    var b = new Bitmap(w, h, PixelFormat.Format32bppArgb);
    using (var g = Graphics.FromImage(b)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h));
    if (zoom <= 1) return b;
    var z = new Bitmap(w * zoom, h * zoom, PixelFormat.Format32bppArgb);
    using (var g = Graphics.FromImage(z)) { g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic; g.DrawImage(b, 0, 0, w * zoom, h * zoom); }
    b.Dispose(); return z;
  }
  // blobs of one color, on a 3 px grid
  public static string Blobs(int x, int y, int w, int h, int rgb, int tol) {
    const int S = 3; int gw = w / S, gh = h / S; var on = new bool[gw * gh];
    using (var b = Shot(x, y, w, h, 1)) {
      var d = b.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb); var px = new int[w * h];
      Marshal.Copy(d.Scan0, px, 0, px.Length); b.UnlockBits(d);
      for (int j = 0; j < gh; j++) for (int i = 0; i < gw; i++) { int p = px[j * S * w + i * S];
        on[j * gw + i] = Math.Abs((p >> 16 & 255) - (rgb >> 16 & 255)) <= tol && Math.Abs((p >> 8 & 255) - (rgb >> 8 & 255)) <= tol && Math.Abs((p & 255) - (rgb & 255)) <= tol; }
    }
    var o = new List<string>(); var q = new Stack<int>();
    for (int k = 0; k < on.Length; k++) {
      if (!on[k]) continue; int n = 0, l = gw, t = gh, r = 0, u = 0; q.Push(k); on[k] = false;
      while (q.Count > 0) { int c = q.Pop(), cx = c % gw, cy = c / gw; n++; l = Math.Min(l, cx); r = Math.Max(r, cx); t = Math.Min(t, cy); u = Math.Max(u, cy);
        for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) { int ax = cx + dx, ay = cy + dy; if (ax < 0 || ay < 0 || ax >= gw || ay >= gh) continue; int a = ay * gw + ax; if (on[a]) { on[a] = false; q.Push(a); } } }
      if (n >= 4) o.Add("{\"x\":" + (x + l * S) + ",\"y\":" + (y + t * S) + ",\"w\":" + ((r - l + 1) * S) + ",\"h\":" + ((u - t + 1) * S) + ",\"n\":" + n + "}");
    }
    return "[" + string.Join(",", o.ToArray()) + "]";
  }
}
"@
[Hand]::Dpi()
$ocr = $null
try {
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
  $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
  $lang = $langs | Where-Object { $_.LanguageTag -like 'vi*' } | Select-Object -First 1
  if (-not $lang) { $lang = $langs | Where-Object { $_.LanguageTag -match '^(en|fr|es|pt|de)' } | Select-Object -First 1 }
  if ($lang) { $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang) }
  $asTask = [WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
} catch { $ocr = $null }
function Wait-Op($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); $t.Result }
function Read-Words($c) {
  $zoom = 3
  while ($zoom -gt 1 -and [Math]::Max($c.w, $c.h) * $zoom -gt 2500) { $zoom-- }
  $b = [Hand]::Shot($c.x, $c.y, $c.w, $c.h, $zoom)
  $m = New-Object IO.MemoryStream
  $b.Save($m, [Drawing.Imaging.ImageFormat]::Bmp); $b.Dispose(); $m.Position = 0
  $dec = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync([IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($m))) ([Windows.Graphics.Imaging.BitmapDecoder])
  $soft = Wait-Op ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $res = Wait-Op ($ocr.RecognizeAsync($soft)) ([Windows.Media.Ocr.OcrResult])
  $out = @(foreach ($l in $res.Lines) { foreach ($w in $l.Words) { $r = $w.BoundingRect
    @{ t = $w.Text; x = [int]($c.x + $r.X / $zoom); y = [int]($c.y + $r.Y / $zoom); w = [int]($r.Width / $zoom); h = [int]($r.Height / $zoom) } } })
  $m.Dispose()
  ConvertTo-Json -Compress -InputObject $out
}
$in = New-Object IO.StreamReader([Console]::OpenStandardInput(), (New-Object Text.UTF8Encoding $false))
[Console]::Out.WriteLine('{"ok":true,"data":{"ocr":' + $(if ($ocr) { 'true' } else { 'false' }) + '}}')
while ($null -ne ($line = $in.ReadLine())) {
  if (-not $line.Trim()) { continue }
  try {
    $c = $line | ConvertFrom-Json
    $r = 'null'
    switch ($c.do) {
      'windows' {
        $ids = New-Object 'System.Collections.Generic.HashSet[uint32]'
        Get-Process CapCut -ErrorAction SilentlyContinue | ForEach-Object { [void]$ids.Add([uint32]$_.Id) }
        $r = [Hand]::Windows($ids)
      }
      'state' { $r = [Hand]::State() }
      'front' { [Hand]::Front([IntPtr]$c.id, [bool]$c.max) }
      'close' { [Hand]::Close([IntPtr]$c.id) }
      'click' { [Hand]::Click($c.x, $c.y) }
      'move' { [Hand]::Move($c.x, $c.y) }
      'wheel' { [Hand]::Wheel($c.x, $c.y, $c.n) }
      'press' { [Hand]::Press([uint16[]]$c.keys) }
      'type' { [Hand]::Type($c.text) }
      'words' { $r = Read-Words $c }
      'blobs' { $r = [Hand]::Blobs($c.x, $c.y, $c.w, $c.h, $c.rgb, $c.tol) }
      default { throw "unknown command" }
    }
    [Console]::Out.WriteLine('{"ok":true,"data":' + $r + '}')
  } catch {
    [Console]::Out.WriteLine((ConvertTo-Json -Compress @{ ok = $false; error = "$($_.Exception.Message)" }))
  }
}
