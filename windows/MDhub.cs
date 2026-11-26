// MDhub для Windows — запуск без окна консоли. Собирается app\windows\build.mjs компилятором .NET Framework, который
// есть в Windows (C# 5, без сторонних библиотек). Вся логика запуска — в app\scripts\ctl.mjs (Node); здесь только то,
// чего Node не умеет без окна консоли: скрытый запуск, поиск и вывод вперёд окна MDhub, системное окно выбора папки.
//
//   MDhub.exe                 — сервер (если не запущен) и окно MDhub; уже открытое окно выводится вперёд
//   MDhub.exe <файл.md|папка> — то же и открыть файл: папка подключается проектом, если её ещё нет
//   MDhub.exe --server        — только сервер (автозапуск при входе в Windows)
//   MDhub.exe --pick-folder [начальная папка] — окно выбора папки; путь — в stdout (UTF-8), отмена — код 1
//   MDhub.exe --assoc-changed — сообщить Проводнику, что сменились сопоставления файлов (после установки)
//   MDhub.exe --spell ru,en-US — проверка орфографии словарями Windows: слова в stdin, неверные — в stdout (Spell.cs)
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyTitle("MDhub")]
[assembly: AssemblyProduct("MDhub")]
[assembly: AssemblyDescription("MDhub — база знаний в md-файлах")]

static class Program {
  const string Title = "MDhub";

  [STAThread]
  static int Main(string[] args) {
    Application.EnableVisualStyles();
    try {
      string first = args.Length > 0 ? args[0] : null;
      if (first == "--pick-folder") return PickFolder(args.Length > 1 ? args[1] : null);
      if (first == "--assoc-changed") { SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero); return 0; }
      if (first == "--spell") return Spell.Run(args.Length > 1 ? args[1] : "ru"); // Spell.cs
      string home = FindHome();
      if (first == "--server") return Node(home, "start --no-open") ? 0 : 1;
      string target = first != null ? Path.GetFullPath(first) : null;
      IntPtr win = FindMdhubWindow();
      string cmd = "window" + (target != null ? " --file " + Quote(target) : "") + (win != IntPtr.Zero ? " --existing" : "");
      if (!Node(home, cmd)) return 1;
      if (win != IntPtr.Zero) Activate(win);
      return 0;
    } catch (Exception e) {
      MessageBox.Show(e.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
      return 2;
    }
  }

  /** Папка экземпляра mdhub (в ней app\scripts\ctl.mjs): exe лежит в <mdhub>\dist\windows. */
  static string FindHome() {
    string dir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
    for (int i = 0; i < 4 && dir != null; i++, dir = Path.GetDirectoryName(dir))
      if (File.Exists(Path.Combine(dir, @"app\scripts\ctl.mjs"))) return dir;
    throw new Exception("Не найдена папка MDhub (app\\scripts\\ctl.mjs) рядом с программой.");
  }

  static string FindNode() {
    foreach (string d in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';')) {
      try { string p = Path.Combine(d.Trim().Trim('"'), "node.exe"); if (d.Trim() != "" && File.Exists(p)) return p; } catch (ArgumentException) { }
    }
    foreach (string v in new[] { "ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA" }) {
      string root = Environment.GetEnvironmentVariable(v);
      if (root == null) continue;
      string p = Path.Combine(root, v == "LOCALAPPDATA" ? @"Programs\nodejs\node.exe" : @"nodejs\node.exe");
      if (File.Exists(p)) return p;
    }
    throw new Exception("Не найден Node.js (node.exe). Установите Node.js 20 или новее и запустите MDhub снова.");
  }

  /** node app\scripts\ctl.mjs <args> без окна; ошибка — окно с её текстом. */
  static bool Node(string home, string args) {
    var psi = new ProcessStartInfo(FindNode(), Quote(Path.Combine(home, @"app\scripts\ctl.mjs")) + " " + args) {
      UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = home,
      RedirectStandardOutput = true, RedirectStandardError = true,
      StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
    };
    using (var p = Process.Start(psi)) {
      var err = p.StandardError.ReadToEndAsync();
      string output = p.StandardOutput.ReadToEnd();
      p.WaitForExit();
      if (p.ExitCode == 0) return true;
      string text = (output + "\n" + err.Result).Trim();
      MessageBox.Show(text.Length > 0 ? text : "MDhub не запустился.", Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
      return false;
    }
  }

  /** Аргумент командной строки в кавычках; обратная косая черта перед закрывающей кавычкой удваивается. */
  static string Quote(string s) { return "\"" + (s.EndsWith("\\") ? s + "\\" : s) + "\""; }

  // ---------- окно MDhub: окно Edge в режиме приложения, заголовок «MDhub» или «<проект> — MDhub» ----------
  delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder s, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder s, int max);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, IntPtr pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT r);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("shell32.dll")] static extern void SHChangeNotify(int eventId, int flags, IntPtr a, IntPtr b);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }

  static IntPtr FindMdhubWindow() {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var cls = new StringBuilder(64); GetClassName(h, cls, 64);
      if (cls.ToString() != "Chrome_WidgetWin_1") return true;
      var t = new StringBuilder(512); GetWindowText(h, t, 512);
      string s = t.ToString();
      // у обычного окна браузера в заголовке ещё профиль и «Microsoft Edge» — его не берём
      if (s == Title || s.EndsWith(" — " + Title)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  static void Activate(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9); // SW_RESTORE
    ForceForeground(h);
  }

  /** Вывести окно вперёд: программа, запущенная не из активного окна, сама этого сделать не может — присоединяемся к его вводу. */
  static void ForceForeground(IntPtr h) {
    IntPtr fg = GetForegroundWindow();
    uint fgThread = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, IntPtr.Zero), me = GetCurrentThreadId();
    bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
    SetForegroundWindow(h);
    if (attached) AttachThreadInput(me, fgThread, false);
  }

  // ---------- выбор папки: системное окно (IFileOpenDialog с FOS_PICKFOLDERS) ----------
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialog { }
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint n, IntPtr specs);
    void SetFileTypeIndex(uint i);
    void GetFileTypeIndex(out uint i);
    void Advise(IntPtr events, out uint cookie);
    void Unadvise(uint cookie);
    void SetOptions(uint fos);
    void GetOptions(out uint fos);
    void SetDefaultFolder(IShellItem item);
    void SetFolder(IShellItem item);
    void GetFolder(out IShellItem item);
    void GetCurrentSelection(out IShellItem item);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
    void GetResult(out IShellItem item);
  }
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem item);
    void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    void GetAttributes(uint mask, out uint attrs);
    void Compare(IShellItem other, uint hint, out int order);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItem item);

  static int PickFolder(string start) {
    // окно выбора открывает сервер, а не пользователь: сами вперёд не выйдем. Невидимое окно-хозяин над окном, где
    // нажали «Открыть…» (оно сейчас активно), выводится вперёд, и выбор папки встаёт поверх MDhub по центру
    IntPtr fg = GetForegroundWindow();
    RECT r;
    var owner = new Form { ShowInTaskbar = false, FormBorderStyle = FormBorderStyle.None, StartPosition = FormStartPosition.Manual, Opacity = 0, Size = new System.Drawing.Size(1, 1) };
    if (fg != IntPtr.Zero && GetWindowRect(fg, out r)) owner.Location = new System.Drawing.Point((r.Left + r.Right) / 2, (r.Top + r.Bottom) / 3);
    owner.Show();
    ForceForeground(owner.Handle);
    var dlg = (IFileDialog)new FileOpenDialog();
    dlg.SetOptions(0x20 | 0x40 | 0x800); // FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST
    dlg.SetTitle("MDhub — папка с документами");
    dlg.SetOkButtonLabel("Подключить");
    if (!string.IsNullOrEmpty(start) && Directory.Exists(start)) {
      try { IShellItem item; SHCreateItemFromParsingName(start, IntPtr.Zero, typeof(IShellItem).GUID, out item); dlg.SetFolder(item); } catch (Exception) { }
    }
    int hr = dlg.Show(owner.Handle);
    owner.Close();
    if (hr != 0) return 1; // отмена
    IShellItem res; dlg.GetResult(out res);
    string path; res.GetDisplayName(0x80058000, out path); // SIGDN_FILESYSPATH
    var outp = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    outp.Write(path);
    outp.Flush();
    return 0;
  }
}
