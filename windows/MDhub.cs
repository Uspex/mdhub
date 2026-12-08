// MDhub for Windows — launching without a console window. Built by app\windows\build.mjs with the .NET Framework
// compiler that ships with Windows (C# 5, no third-party libraries). All launch logic lives in app\scripts\ctl.mjs (Node);
// here is only what Node can't do without a console window: hidden launch, finding the MDhub window and bringing it to
// the front, the system folder and file pickers, the open Explorer windows.
//
//   MDhub.exe                 — the server (if not running) and the MDhub window; an already open window comes to the front
//   MDhub.exe <file|folder>   — the same, and open it: a file of a connected folder — in its project, any other file — in
//                               «Файлы» (Files); a folder is added as a project if it isn't one yet
//   MDhub.exe --server        — the server only (autostart at Windows sign-in)
//   MDhub.exe --pick-folder [start folder] — folder picker; the path goes to stdout (UTF-8), cancel — exit code 1
//   MDhub.exe --pick-file [start folder]   — file picker (several at once); paths line by line, cancel — exit code 1
//   MDhub.exe --explorer      — open Explorer windows: S<tab>selected item, F<tab>folder; K<tab>desktop, Downloads,
//                               Documents (a file dropped into MDhub is looked up there: the browser doesn't give its path)
//   MDhub.exe --assoc-changed — tell Explorer that file associations changed (after install)
//   MDhub.exe --spell ru,en-US — spell check with Windows dictionaries: words on stdin, misspelled ones on stdout (Spell.cs)
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyTitle("MDhub")]
[assembly: AssemblyProduct("MDhub")]
[assembly: AssemblyDescription("MDhub — a knowledge base on Markdown files")]

static class Program {
  const string Title = "MDhub";
  // window texts in the instance language: MDHUB_LANG from the environment (the server passes the editor's language to
  // the folder picker), otherwise from the instance .env, otherwise English
  static string lang;
  static string Lang() {
    if (lang != null) return lang;
    string v = Environment.GetEnvironmentVariable("MDHUB_LANG");
    if (string.IsNullOrEmpty(v)) {
      string home = TryFindHome();
      if (home != null) v = EnvValue(Path.Combine(home, ".env"), "MDHUB_LANG");
    }
    lang = (v ?? "").Trim().ToLowerInvariant() == "ru" ? "ru" : "en";
    return lang;
  }
  static string L(string en, string ru) { return Lang() == "ru" ? ru : en; }

  /** A value from a .env file: KEY=VALUE, # — comment, quotes optional; null if there is no file or key. */
  static string EnvValue(string file, string key) {
    string[] lines;
    try { lines = File.ReadAllLines(file, Encoding.UTF8); } catch (Exception) { return null; }
    string found = null;
    foreach (string raw in lines) {
      string line = raw.Trim();
      if (line.StartsWith("export ")) line = line.Substring(7).TrimStart();
      if (line.Length == 0 || line[0] == '#') continue;
      int eq = line.IndexOf('=');
      if (eq <= 0 || line.Substring(0, eq).Trim() != key) continue;
      string v = line.Substring(eq + 1).Trim();
      if (v.Length > 1 && (v[0] == '"' || v[0] == '\'') && v[v.Length - 1] == v[0]) v = v.Substring(1, v.Length - 2);
      else { int c = v.IndexOf(" #"); if (c >= 0) v = v.Substring(0, c).Trim(); }
      found = v; // the last one wins, as in server\env.mjs
    }
    return found;
  }

  [STAThread]
  static int Main(string[] args) {
    Application.EnableVisualStyles();
    try {
      string first = args.Length > 0 ? args[0] : null;
      if (first == "--pick-folder") return PickFolder(args.Length > 1 ? args[1] : null);
      if (first == "--pick-file") return PickFiles(args.Length > 1 ? args[1] : null);
      if (first == "--explorer") return Explorer();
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

  /** The mdhub instance folder (containing app\scripts\ctl.mjs): the exe lives in <mdhub>\dist\windows. */
  static string FindHome() {
    string dir = TryFindHome();
    // the instance .env with the language is not found either — English
    if (dir == null) throw new Exception("The MDhub folder (app\\scripts\\ctl.mjs) was not found next to the program.");
    return dir;
  }
  static string TryFindHome() {
    string dir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
    for (int i = 0; i < 4 && dir != null; i++, dir = Path.GetDirectoryName(dir))
      if (File.Exists(Path.Combine(dir, @"app\scripts\ctl.mjs"))) return dir;
    return null;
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
    throw new Exception(L("Node.js (node.exe) was not found. Install Node.js 20 or newer and start MDhub again.", "Не найден Node.js (node.exe). Установите Node.js 20 или новее и запустите MDhub снова."));
  }

  /** node app\scripts\ctl.mjs <args> without a window; on error, a message box with its text. */
  static bool Node(string home, string args) {
    var psi = new ProcessStartInfo(FindNode(), Quote(Path.Combine(home, @"app\scripts\ctl.mjs")) + " " + args) {
      UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = home,
      RedirectStandardOutput = true, RedirectStandardError = true,
      StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
    };
    psi.EnvironmentVariables["MDHUB_LANG"] = Lang(); // ctl.mjs messages in the same language as these windows
    using (var p = Process.Start(psi)) {
      var err = p.StandardError.ReadToEndAsync();
      string output = p.StandardOutput.ReadToEnd();
      p.WaitForExit();
      if (p.ExitCode == 0) return true;
      string text = (output + "\n" + err.Result).Trim();
      MessageBox.Show(text.Length > 0 ? text : L("MDhub did not start.", "MDhub не запустился."), Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
      return false;
    }
  }

  /** A quoted command-line argument; a backslash before the closing quote is doubled. */
  static string Quote(string s) { return "\"" + (s.EndsWith("\\") ? s + "\\" : s) + "\""; }

  // ---------- MDhub window: an Edge window in app mode, titled "MDhub" or "<project> — MDhub" ----------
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
      // a regular browser window also has the profile and "Microsoft Edge" in its title — skip it
      if (s == Title || s.EndsWith(" — " + Title)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  static void Activate(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9); // SW_RESTORE
    ForceForeground(h);
  }

  /** Bring a window to the front: a program not launched from the active window can't do it on its own, so we attach to its input. */
  static void ForceForeground(IntPtr h) {
    IntPtr fg = GetForegroundWindow();
    uint fgThread = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, IntPtr.Zero), me = GetCurrentThreadId();
    bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
    SetForegroundWindow(h);
    if (attached) AttachThreadInput(me, fgThread, false);
  }

  // ---------- folder picker: the system dialog (IFileOpenDialog with FOS_PICKFOLDERS) ----------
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

  /**
   * The picker is opened by the server, not the user, so it won't come to the front by itself. An invisible owner window
   * over the window where "Open…" was clicked (it is active now) is brought forward, so the picker appears centered over MDhub.
   */
  static Form PickerOwner() {
    IntPtr fg = GetForegroundWindow();
    RECT r;
    var owner = new Form { ShowInTaskbar = false, FormBorderStyle = FormBorderStyle.None, StartPosition = FormStartPosition.Manual, Opacity = 0, Size = new System.Drawing.Size(1, 1) };
    if (fg != IntPtr.Zero && GetWindowRect(fg, out r)) owner.Location = new System.Drawing.Point((r.Left + r.Right) / 2, (r.Top + r.Bottom) / 3);
    owner.Show();
    ForceForeground(owner.Handle);
    return owner;
  }
  static IShellItem ItemOf(string path) {
    IShellItem item; SHCreateItemFromParsingName(path, IntPtr.Zero, typeof(IShellItem).GUID, out item); return item;
  }

  static int PickFolder(string start) {
    var owner = PickerOwner();
    var dlg = (IFileDialog)new FileOpenDialog();
    dlg.SetOptions(0x20 | 0x40 | 0x800); // FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST
    dlg.SetTitle(L("MDhub — documents folder", "MDhub — папка с документами"));
    dlg.SetOkButtonLabel(L("Connect", "Подключить"));
    if (!string.IsNullOrEmpty(start) && Directory.Exists(start)) {
      try { dlg.SetFolder(ItemOf(start)); } catch (Exception) { }
    }
    int hr = dlg.Show(owner.Handle);
    owner.Close();
    if (hr != 0) return 1; // cancelled
    IShellItem res; dlg.GetResult(out res);
    string path; res.GetDisplayName(0x80058000, out path); // SIGDN_FILESYSPATH
    var outp = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    outp.Write(path);
    outp.Flush();
    return 0;
  }

  // ---------- file picker: IFileOpenDialog with several files at once ----------
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct FilterSpec { [MarshalAs(UnmanagedType.LPWStr)] public string Name; [MarshalAs(UnmanagedType.LPWStr)] public string Spec; }
  [ComImport, Guid("d57c7288-d4ad-4768-be02-9d969532d960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint n, [MarshalAs(UnmanagedType.LPArray)] FilterSpec[] specs);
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
    void AddPlace(IShellItem item, int where);
    void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string ext);
    void Close(int hr);
    void SetClientGuid(ref Guid guid);
    void ClearClientData();
    void SetFilter(IntPtr filter);
    void GetResults(out IShellItemArray items);
    void GetSelectedItems(out IShellItemArray items);
  }
  [ComImport, Guid("b63ea76d-1f85-456f-a19c-48159efa858b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemArray {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetPropertyStore(int flags, ref Guid riid, out IntPtr ppv);
    void GetPropertyDescriptionList(IntPtr keyType, ref Guid riid, out IntPtr ppv);
    void GetAttributes(int attribFlags, uint mask, out uint attrs);
    void GetCount(out uint count);
    void GetItemAt(uint index, out IShellItem item);
    void EnumItems(out IntPtr items);
  }

  static int PickFiles(string start) {
    var owner = PickerOwner();
    var dlg = (IFileOpenDialog)new FileOpenDialog();
    dlg.SetOptions(0x40 | 0x200 | 0x800 | 0x1000); // FOS_FORCEFILESYSTEM | FOS_ALLOWMULTISELECT | FOS_PATHMUSTEXIST | FOS_FILEMUSTEXIST
    dlg.SetTitle(L("MDhub — open file", "MDhub — открыть файл"));
    const string docs = "*.md;*.json;*.canvas", images = "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.svg";
    var types = new[] {
      new FilterSpec { Name = L("MDhub files", "Файлы MDhub"), Spec = docs + ";" + images },
      new FilterSpec { Name = L("Documents", "Документы"), Spec = docs },
      new FilterSpec { Name = L("Images", "Картинки"), Spec = images },
    };
    dlg.SetFileTypes((uint)types.Length, types);
    if (!string.IsNullOrEmpty(start) && Directory.Exists(start)) {
      try { dlg.SetFolder(ItemOf(start)); } catch (Exception) { }
    }
    int hr = dlg.Show(owner.Handle);
    owner.Close();
    if (hr != 0) return 1; // cancelled
    IShellItemArray res; dlg.GetResults(out res);
    uint n; res.GetCount(out n);
    var outp = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    for (uint i = 0; i < n; i++) {
      IShellItem item; res.GetItemAt(i, out item);
      string path; item.GetDisplayName(0x80058000, out path); // SIGDN_FILESYSPATH
      outp.Write(path + "\n");
    }
    outp.Flush();
    return 0;
  }

  // ---------- open Explorer windows (Shell.Application): where a file dropped into MDhub came from ----------
  [DllImport("shell32.dll")] static extern int SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint flags, IntPtr token, out IntPtr path);
  static string KnownFolder(string guid) {
    IntPtr p;
    if (SHGetKnownFolderPath(new Guid(guid), 0, IntPtr.Zero, out p) != 0) return null;
    try { return Marshal.PtrToStringUni(p); } finally { Marshal.FreeCoTaskMem(p); }
  }
  static int Explorer() {
    var outp = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    try {
      dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
      foreach (dynamic w in shell.Windows()) {
        try {
          dynamic doc = w.Document;
          foreach (dynamic it in doc.SelectedItems()) outp.Write("S\t" + (string)it.Path + "\n");
          outp.Write("F\t" + (string)doc.Folder.Self.Path + "\n");
        } catch (Exception) { } // not a folder window
      }
    } catch (Exception) { }
    var known = new[] {
      Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
      Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),
      KnownFolder("374DE290-123F-4565-9164-39C4925E467B"), // Downloads
      Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
    };
    foreach (string k in known) if (!string.IsNullOrEmpty(k)) outp.Write("K\t" + k + "\n");
    outp.Flush();
    return 0;
  }
}
