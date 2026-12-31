// Cellar Relay v5.1 — Self-Contained One-Click Windows Setup & System Tray Server
// Zero external dependencies (requires only built-in .NET Framework 4.x on Windows 10/11).
//
// Modes:
//   Cellar-Relay-Setup.exe                     Opens one-click dark GUI installer
//   Cellar-Relay-Setup.exe --silent-install    Installs to %LOCALAPPDATA%\CellarRelay without UI
//   Cellar-Relay-Setup.exe --tray [--open]     Runs embedded HTTP + idempotency server in system tray
//   Cellar-Relay-Setup.exe --headless --port N Runs embedded HTTP server with no tray (for automated tests)
//   Cellar-Relay-Setup.exe --uninstall         Stops server, removes shortcuts, registry entry, and files

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Cellar Relay Setup")]
[assembly: AssemblyDescription("One-click installer and background system-tray runtime for Cellar Relay")]
[assembly: AssemblyCompany("Cellar Studio")]
[assembly: AssemblyProduct("Cellar Relay")]
[assembly: AssemblyVersion("5.1.0.0")]
[assembly: AssemblyFileVersion("5.1.0.0")]

namespace CellarRelayDesktop
{
    internal static class AppConfig
    {
        public const string AppName = "Cellar Relay";
        public const string AppVersion = "5.1.0";
        public const string BundleResource = "CellarRelayBundle.zip";
        public const string IconResource = "CellarRelayIcon.ico";
        public const string MutexName = "Local\\CellarRelayDesktopServer_v5";
        public const string UninstallRegKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\CellarRelay";
        public const int DefaultPort = 4173;

        public static string InstallDir
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CellarRelay"); }
        }

        public static string InstalledExe
        {
            get { return Path.Combine(InstallDir, "Cellar-Relay.exe"); }
        }

        public static string WebRoot
        {
            get { return Path.Combine(InstallDir, "public"); }
        }

        public static string StartupShortcut
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "Cellar Relay.lnk"); }
        }

        public static string DesktopShortcut
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Cellar Relay.lnk"); }
        }

        public static string StartMenuShortcut
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Cellar Relay.lnk"); }
        }

        public static Icon LoadAppIcon()
        {
            try
            {
                Assembly asm = Assembly.GetExecutingAssembly();
                using (Stream s = asm.GetManifestResourceStream(IconResource))
                {
                    if (s != null) return new Icon(s);
                }
            }
            catch { }
            return SystemIcons.Application;
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool flagSilent = HasArg(args, "--silent-install");
            bool flagTray = HasArg(args, "--tray") || HasArg(args, "--background");
            bool flagHeadless = HasArg(args, "--headless");
            bool flagOpen = HasArg(args, "--open");
            bool flagUninstall = HasArg(args, "--uninstall");
            int port = GetPortArg(args, AppConfig.DefaultPort);

            try
            {
                if (flagUninstall)
                {
                    Installer.Uninstall();
                    if (!flagSilent)
                    {
                        MessageBox.Show("Cellar Relay has been uninstalled cleanly.", AppConfig.AppName, MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                    return 0;
                }

                if (flagSilent)
                {
                    Installer.Install(createDesktop: true, createStartMenu: true, enableAutostart: true);
                    return 0;
                }

                if (flagHeadless)
                {
                    string root = ResolveWebRoot(tempOnly: true);
                    using (EmbeddedServer srv = new EmbeddedServer(root, port))
                    {
                        srv.Start();
                        Console.WriteLine("LISTENING http://127.0.0.1:" + port + "/relay-app.html");
                        Console.Out.Flush();
                        ManualResetEvent quit = new ManualResetEvent(false);
                        Console.CancelKeyPress += delegate(object s, ConsoleCancelEventArgs e) { e.Cancel = true; quit.Set(); };
                        Thread stdinWatcher = new Thread(delegate()
                        {
                            try
                            {
                                string line;
                                while ((line = Console.ReadLine()) != null)
                                {
                                    if (line.Trim().Equals("quit", StringComparison.OrdinalIgnoreCase)) break;
                                }
                            }
                            catch { }
                            quit.Set();
                        });
                        stdinWatcher.IsBackground = true;
                        stdinWatcher.Start();
                        quit.WaitOne();
                    }
                    return 0;
                }

                if (flagTray)
                {
                    bool createdNew;
                    using (Mutex mutex = new Mutex(true, AppConfig.MutexName, out createdNew))
                    {
                        if (!createdNew)
                        {
                            if (flagOpen) BrowserHelper.OpenApp(port);
                            return 0;
                        }
                        string root = ResolveWebRoot();
                        Application.Run(new TrayAppContext(root, port, flagOpen));
                    }
                    return 0;
                }

                // If running directly from the installed path without flags, launch tray + open app
                string currentExe = Application.ExecutablePath;
                if (string.Equals(Path.GetFullPath(currentExe), Path.GetFullPath(AppConfig.InstalledExe), StringComparison.OrdinalIgnoreCase)
                    && Directory.Exists(AppConfig.WebRoot))
                {
                    bool createdNew;
                    using (Mutex mutex = new Mutex(true, AppConfig.MutexName, out createdNew))
                    {
                        if (!createdNew)
                        {
                            BrowserHelper.OpenApp(port);
                            return 0;
                        }
                        Application.Run(new TrayAppContext(AppConfig.WebRoot, port, true));
                    }
                    return 0;
                }

                Application.Run(new SetupForm());
                return 0;
            }
            catch (Exception ex)
            {
                if (!flagSilent && !flagHeadless)
                {
                    MessageBox.Show("Cellar Relay encountered an error:\n\n" + ex.Message, AppConfig.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                else
                {
                    Console.Error.WriteLine(ex.ToString());
                }
                return 1;
            }
        }

        private static string ResolveWebRoot(bool tempOnly = false)
        {
            string localPublic = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath) ?? ".", "public");
            if (Directory.Exists(localPublic)) return localPublic;
            if (tempOnly)
            {
                string tmpRoot = Path.Combine(Path.GetTempPath(), "CellarRelayHeadless");
                Installer.ExtractEmbeddedBundle(tmpRoot);
                return Path.Combine(tmpRoot, "public");
            }
            if (!Directory.Exists(AppConfig.WebRoot))
            {
                Installer.ExtractEmbeddedBundle(AppConfig.InstallDir);
            }
            return AppConfig.WebRoot;
        }

        private static bool HasArg(string[] args, string flag)
        {
            foreach (string a in args)
            {
                if (string.Equals(a, flag, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static int GetPortArg(string[] args, int fallback)
        {
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (string.Equals(args[i], "--port", StringComparison.OrdinalIgnoreCase))
                {
                    int parsed;
                    if (int.TryParse(args[i + 1], out parsed) && parsed >= 1024 && parsed <= 65535) return parsed;
                }
            }
            return fallback;
        }
    }

    internal static class BrowserHelper
    {
        public static void OpenApp(int port)
        {
            string url = "http://127.0.0.1:" + port + "/relay-app.html";
            try
            {
                // Prefer standalone app window via Edge or Chrome when available
                string edge = FindBrowserExe("msedge.exe");
                if (edge != null)
                {
                    Process.Start(new ProcessStartInfo(edge, "--app=" + url) { UseShellExecute = false });
                    return;
                }
                string chrome = FindBrowserExe("chrome.exe");
                if (chrome != null)
                {
                    Process.Start(new ProcessStartInfo(chrome, "--app=" + url) { UseShellExecute = false });
                    return;
                }
            }
            catch { }
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
        }

        private static string FindBrowserExe(string name)
        {
            string[] candidates = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application", name),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application", name),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application", name),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application", name),
            };
            foreach (string c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            return null;
        }
    }

    internal static class Installer
    {
        public static void ExtractEmbeddedBundle(string targetDir)
        {
            Directory.CreateDirectory(targetDir);
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream(AppConfig.BundleResource))
            {
                if (stream == null) throw new InvalidOperationException("Embedded offline bundle not found.");
                using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    string fullTarget = Path.GetFullPath(targetDir);
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        if (string.IsNullOrEmpty(entry.Name)) continue;
                        string destPath = Path.GetFullPath(Path.Combine(fullTarget, entry.FullName.Replace('/', Path.DirectorySeparatorChar)));
                        if (!destPath.StartsWith(fullTarget, StringComparison.OrdinalIgnoreCase)) continue;
                        string parent = Path.GetDirectoryName(destPath);
                        if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                        entry.ExtractToFile(destPath, true);
                    }
                }
            }
        }

        public static void Install(bool createDesktop, bool createStartMenu, bool enableAutostart)
        {
            StopExistingInstalledProcesses();
            Directory.CreateDirectory(AppConfig.InstallDir);
            ExtractEmbeddedBundle(AppConfig.InstallDir);

            string currentExe = Path.GetFullPath(Application.ExecutablePath);
            string targetExe = Path.GetFullPath(AppConfig.InstalledExe);
            if (!string.Equals(currentExe, targetExe, StringComparison.OrdinalIgnoreCase))
            {
                File.Copy(currentExe, targetExe, true);
            }

            // Save standalone ICO file for clean Windows shortcuts
            string icoPath = Path.Combine(AppConfig.InstallDir, "relay-icon.ico");
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream s = asm.GetManifestResourceStream(AppConfig.IconResource))
            {
                if (s != null)
                {
                    using (FileStream fs = File.Create(icoPath)) s.CopyTo(fs);
                }
            }

            if (createDesktop) CreateShortcut(AppConfig.DesktopShortcut, targetExe, "--tray --open", AppConfig.InstallDir, icoPath, "Open Cellar Relay (Offline & Background)");
            if (createStartMenu) CreateShortcut(AppConfig.StartMenuShortcut, targetExe, "--tray --open", AppConfig.InstallDir, icoPath, "Open Cellar Relay (Offline & Background)");
            if (enableAutostart) CreateShortcut(AppConfig.StartupShortcut, targetExe, "--tray", AppConfig.InstallDir, icoPath, "Run Cellar Relay in background on login");
            else if (File.Exists(AppConfig.StartupShortcut)) File.Delete(AppConfig.StartupShortcut);

            RegisterUninstaller(targetExe, icoPath);
        }

        public static void Uninstall()
        {
            StopExistingInstalledProcesses();
            DeleteIfExists(AppConfig.StartupShortcut);
            DeleteIfExists(AppConfig.DesktopShortcut);
            DeleteIfExists(AppConfig.StartMenuShortcut);
            try { Registry.CurrentUser.DeleteSubKeyTree(AppConfig.UninstallRegKey, false); } catch { }

            string currentExe = Path.GetFullPath(Application.ExecutablePath);
            string installDir = Path.GetFullPath(AppConfig.InstallDir);
            if (currentExe.StartsWith(installDir, StringComparison.OrdinalIgnoreCase))
            {
                // Self-delete after process exits via cmd ping delay
                Process.Start(new ProcessStartInfo("cmd.exe", "/c ping 127.0.0.1 -n 3 > nul & rmdir /s /q \"" + installDir + "\"")
                {
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    WindowStyle = ProcessWindowStyle.Hidden,
                });
            }
            else if (Directory.Exists(installDir))
            {
                try { Directory.Delete(installDir, true); } catch { }
            }
        }

        public static void LaunchInstalledTray(bool openBrowser)
        {
            string args = openBrowser ? "--tray --open" : "--tray";
            Process.Start(new ProcessStartInfo(AppConfig.InstalledExe, args)
            {
                WorkingDirectory = AppConfig.InstallDir,
                UseShellExecute = false,
                CreateNoWindow = true,
            });
        }

        private static void StopExistingInstalledProcesses()
        {
            int myPid = Process.GetCurrentProcess().Id;
            foreach (Process p in Process.GetProcessesByName("Cellar-Relay"))
            {
                if (p.Id == myPid) continue;
                try { p.Kill(); p.WaitForExit(2000); } catch { }
            }
        }

        private static void DeleteIfExists(string path)
        {
            try { if (File.Exists(path)) File.Delete(path); } catch { }
        }

        private static void CreateShortcut(string shortcutPath, string targetPath, string arguments, string workDir, string iconPath, string description)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            object shell = Activator.CreateInstance(shellType);
            object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
            Type scType = shortcut.GetType();
            scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
            scType.InvokeMember("Arguments", BindingFlags.SetProperty, null, shortcut, new object[] { arguments });
            scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workDir });
            scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { description });
            if (File.Exists(iconPath))
            {
                scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconPath + ",0" });
            }
            scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
        }

        private static void RegisterUninstaller(string exePath, string iconPath)
        {
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(AppConfig.UninstallRegKey))
            {
                if (key == null) return;
                key.SetValue("DisplayName", AppConfig.AppName);
                key.SetValue("DisplayVersion", AppConfig.AppVersion);
                key.SetValue("Publisher", "Cellar Studio");
                key.SetValue("DisplayIcon", File.Exists(iconPath) ? iconPath : exePath);
                key.SetValue("InstallLocation", AppConfig.InstallDir);
                key.SetValue("UninstallString", "\"" + exePath + "\" --uninstall");
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }
    }

    internal sealed class EmbeddedServer : IDisposable
    {
        private readonly string _webRoot;
        private readonly int _port;
        private readonly TcpListener _listener;
        private readonly Thread _acceptThread;
        private readonly DateTime _startedUtc = DateTime.UtcNow;
        private readonly object _storeLock = new object();
        private readonly Dictionary<string, StoredEntry> _records = new Dictionary<string, StoredEntry>(StringComparer.Ordinal);
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private readonly string _storeFile;
        private string _persistence = "local-file-json";
        private volatile bool _running;

        private sealed class StoredEntry
        {
            public string PayloadHash;
            public Dictionary<string, object> Receipt;
        }

        private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" },
            { ".js", "text/javascript; charset=utf-8" },
            { ".mjs", "text/javascript; charset=utf-8" },
            { ".css", "text/css; charset=utf-8" },
            { ".svg", "image/svg+xml" },
            { ".png", "image/png" },
            { ".webp", "image/webp" },
            { ".ico", "image/x-icon" },
            { ".json", "application/json; charset=utf-8" },
            { ".webmanifest", "application/manifest+json; charset=utf-8" },
            { ".ts", "text/plain; charset=utf-8" },
            { ".md", "text/plain; charset=utf-8" },
            { ".txt", "text/plain; charset=utf-8" },
            { ".sh", "text/plain; charset=utf-8" },
            { ".zip", "application/zip" },
        };

        public EmbeddedServer(string webRoot, int port)
        {
            _webRoot = Path.GetFullPath(webRoot);
            _port = port;
            _storeFile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CellarRelay", "relay-store.json");
            LoadStore();
            _listener = new TcpListener(IPAddress.Loopback, port);
            _acceptThread = new Thread(AcceptLoop) { IsBackground = true };
        }

        private void LoadStore()
        {
            try
            {
                string dir = Path.GetDirectoryName(_storeFile);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                if (!File.Exists(_storeFile)) return;
                string raw = File.ReadAllText(_storeFile, Encoding.UTF8);
                var data = _json.Deserialize<Dictionary<string, object>>(raw);
                if (data == null || !data.ContainsKey("entries")) return;
                var list = data["entries"] as System.Collections.ArrayList;
                if (list == null) return;
                lock (_storeLock)
                {
                    foreach (object item in list)
                    {
                        var row = item as IDictionary<string, object>;
                        if (row == null || !row.ContainsKey("key") || !row.ContainsKey("hash") || !row.ContainsKey("receipt")) continue;
                        string key = Convert.ToString(row["key"]);
                        string hash = Convert.ToString(row["hash"]);
                        var rcp = row["receipt"] as IDictionary<string, object>;
                        if (string.IsNullOrEmpty(key) || string.IsNullOrEmpty(hash) || rcp == null) continue;
                        var copy = new Dictionary<string, object>(StringComparer.Ordinal);
                        foreach (var kv in rcp) copy[kv.Key] = kv.Value;
                        _records[key] = new StoredEntry { PayloadHash = hash, Receipt = copy };
                    }
                }
            }
            catch
            {
                _persistence = "ephemeral-memory";
            }
        }

        private void PersistStoreLocked()
        {
            try
            {
                string dir = Path.GetDirectoryName(_storeFile);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                var entries = new List<object>(_records.Count);
                foreach (var kv in _records)
                {
                    entries.Add(new Dictionary<string, object>
                    {
                        { "key", kv.Key },
                        { "hash", kv.Value.PayloadHash },
                        { "receipt", kv.Value.Receipt },
                    });
                }
                string payload = _json.Serialize(new Dictionary<string, object>
                {
                    { "version", 1 },
                    { "updatedAt", DateTime.UtcNow.ToString("o") },
                    { "entries", entries },
                });
                string tmp = _storeFile + ".tmp";
                File.WriteAllText(tmp, payload, Encoding.UTF8);
                File.Copy(tmp, _storeFile, true);
                File.Delete(tmp);
                _persistence = "local-file-json";
            }
            catch
            {
                _persistence = "ephemeral-memory";
            }
        }

        public void Start()
        {
            _running = true;
            _listener.Start();
            _acceptThread.Start();
        }

        private void AcceptLoop()
        {
            while (_running)
            {
                try
                {
                    TcpClient client = _listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(delegate { HandleClient(client); });
                }
                catch
                {
                    if (!_running) break;
                }
            }
        }

        private void HandleClient(TcpClient client)
        {
            using (client)
            {
                client.ReceiveTimeout = 5000;
                client.SendTimeout = 5000;
                NetworkStream stream = null;
                try
                {
                    stream = client.GetStream();
                    // Read HTTP header bytes until \r\n\r\n (bounded to 16 KiB)
                    MemoryStream headerBuf = new MemoryStream();
                    byte[] one = new byte[1];
                    int headerEnd = -1;
                    while (headerBuf.Length < 16384)
                    {
                        int read = stream.Read(one, 0, 1);
                        if (read <= 0) break;
                        headerBuf.WriteByte(one[0]);
                        byte[] arr = headerBuf.GetBuffer();
                        int len = (int)headerBuf.Length;
                        if (len >= 4 && arr[len - 4] == 13 && arr[len - 3] == 10 && arr[len - 2] == 13 && arr[len - 1] == 10)
                        {
                            headerEnd = len;
                            break;
                        }
                    }
                    if (headerEnd <= 0) return;

                    string headerText = Encoding.ASCII.GetString(headerBuf.GetBuffer(), 0, headerEnd - 4);
                    string[] lines = headerText.Split(new string[] { "\r\n" }, StringSplitOptions.None);
                    if (lines.Length == 0) return;
                    string[] reqParts = lines[0].Split(' ');
                    if (reqParts.Length < 2) return;
                    string method = reqParts[0].ToUpperInvariant();
                    string rawTarget = reqParts[1];

                    Dictionary<string, string> headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    for (int i = 1; i < lines.Length; i++)
                    {
                        int colon = lines[i].IndexOf(':');
                        if (colon > 0)
                        {
                            headers[lines[i].Substring(0, colon).Trim()] = lines[i].Substring(colon + 1).Trim();
                        }
                    }

                    int contentLength = 0;
                    string clRaw;
                    if (headers.TryGetValue("Content-Length", out clRaw))
                    {
                        int.TryParse(clRaw, out contentLength);
                    }
                    if (contentLength > 65536)
                    {
                        WriteJson(stream, 413, "Payload Too Large", new Dictionary<string, object> { { "error", "Payload too large." } });
                        return;
                    }

                    string rawBody = "";
                    if (contentLength > 0)
                    {
                        byte[] bodyBytes = new byte[contentLength];
                        int total = 0;
                        while (total < contentLength)
                        {
                            int n = stream.Read(bodyBytes, total, contentLength - total);
                            if (n <= 0) break;
                            total += n;
                        }
                        rawBody = Encoding.UTF8.GetString(bodyBytes, 0, total);
                    }

                    string path = rawTarget;
                    string query = "";
                    int qIdx = rawTarget.IndexOf('?');
                    if (qIdx >= 0)
                    {
                        path = rawTarget.Substring(0, qIdx);
                        query = rawTarget.Substring(qIdx + 1);
                    }
                    path = Uri.UnescapeDataString(path);

                    if (path == "/api/relay/health")
                    {
                        WriteJson(stream, 200, "OK", new Dictionary<string, object>
                        {
                            { "ok", true },
                            { "service", "cellar-relay" },
                            { "version", AppConfig.AppVersion },
                            { "mode", "windows-tray-exe" },
                            { "persistence", _persistence },
                            { "durable", _persistence != "ephemeral-memory" },
                            { "storeReady", true },
                            { "uptimeSec", (int)(DateTime.UtcNow - _startedUtc).TotalSeconds },
                        });
                        return;
                    }

                    if (path == "/api/relay/submit" && method == "POST")
                    {
                        string keyRaw;
                        string key = headers.TryGetValue("Idempotency-Key", out keyRaw) ? keyRaw.Trim() : "";
                        if (!Regex.IsMatch(key, "^[A-Za-z0-9_.:-]{8,128}$"))
                        {
                            WriteJson(stream, 400, "Bad Request", new Dictionary<string, object> { { "error", "Valid Idempotency-Key header required." } });
                            return;
                        }
                        Dictionary<string, object> parsed = null;
                        try { parsed = _json.Deserialize<Dictionary<string, object>>(rawBody); } catch { }
                        if (parsed == null)
                        {
                            WriteJson(stream, 400, "Bad Request", new Dictionary<string, object> { { "error", "Invalid JSON body." } });
                            return;
                        }
                        object payloadObj = parsed.ContainsKey("payload") ? parsed["payload"] : parsed;
                        string hash = ComputeSha256(Canonicalize(payloadObj));

                        lock (_storeLock)
                        {
                            StoredEntry existing;
                            if (_records.TryGetValue(key, out existing))
                            {
                                if (existing.PayloadHash != hash)
                                {
                                    WriteJson(stream, 409, "Conflict", new Dictionary<string, object>
                                    {
                                        { "error", "Idempotency conflict: different payload for same key." },
                                        { "code", "IDEMPOTENCY_CONFLICT" },
                                    });
                                    return;
                                }
                                Dictionary<string, object> replay = new Dictionary<string, object>(existing.Receipt);
                                replay["idempotentReplay"] = true;
                                WriteJson(stream, 200, "OK", replay);
                                return;
                            }
                            if (_records.Count >= 10000) _records.Clear();
                            byte[] rand = new byte[6];
                            using (RandomNumberGenerator rng = RandomNumberGenerator.Create()) rng.GetBytes(rand);
                            Dictionary<string, object> receipt = new Dictionary<string, object>
                            {
                                { "ok", true },
                                { "receiptId", "rcp_" + BitConverter.ToString(rand).Replace("-", "").ToLowerInvariant() },
                                { "idempotencyKey", key },
                                { "operationId", parsed.ContainsKey("operationId") ? parsed["operationId"] : null },
                                { "acceptedAt", DateTime.UtcNow.ToString("o") },
                                { "persistence", _persistence },
                                { "idempotentReplay", false },
                            };
                            _records[key] = new StoredEntry { PayloadHash = hash, Receipt = receipt };
                            PersistStoreLocked();
                            WriteJson(stream, 201, "Created", receipt);
                        }
                        return;
                    }

                    if (path == "/api/relay/status" && method == "GET")
                    {
                        string key = GetQueryParam(query, "key");
                        if (!Regex.IsMatch(key, "^[A-Za-z0-9_.:-]{8,128}$"))
                        {
                            WriteJson(stream, 400, "Bad Request", new Dictionary<string, object> { { "error", "Valid key query param required." } });
                            return;
                        }
                        lock (_storeLock)
                        {
                            StoredEntry existing;
                            if (_records.TryGetValue(key, out existing))
                            {
                                WriteJson(stream, 200, "OK", new Dictionary<string, object> { { "found", true }, { "receipt", existing.Receipt } });
                            }
                            else
                            {
                                WriteJson(stream, 200, "OK", new Dictionary<string, object> { { "found", false } });
                            }
                        }
                        return;
                    }

                    if (path == "/api/relay/stats" && (method == "GET" || method == "HEAD"))
                    {
                        int count;
                        lock (_storeLock) { count = _records.Count; }
                        WriteJson(stream, 200, "OK", new Dictionary<string, object>
                        {
                            { "ok", true },
                            { "service", "cellar-relay" },
                            { "version", AppConfig.AppVersion },
                            { "mode", "windows-tray-exe" },
                            { "persistence", _persistence },
                            { "durable", _persistence != "ephemeral-memory" },
                            { "storeReady", true },
                            { "recordCount", count },
                            { "uptimeSec", (int)(DateTime.UtcNow - _startedUtc).TotalSeconds },
                            { "supabaseConfigured", false },
                            { "corsAllowlistConfigured", false },
                            { "aiProvidersConfigured", new Dictionary<string, object> {
                                { "anthropic", false }, { "openai", false }, { "groq", false },
                                { "gemini", false }, { "openrouter", false }, { "vercelAiGateway", false },
                            } },
                            { "endpoints", new object[] {
                                "/api/relay/health", "/api/relay/stats", "/api/relay/submit",
                                "/api/relay/batch", "/api/relay/status", "/api/relay/verify", "/api/relay/ai",
                            } },
                        });
                        return;
                    }

                    if (path == "/api/relay/batch" && method == "POST")
                    {
                        Dictionary<string, object> parsed = null;
                        try { parsed = _json.Deserialize<Dictionary<string, object>>(rawBody); } catch { }
                        System.Collections.ArrayList items = parsed != null && parsed.ContainsKey("items") ? parsed["items"] as System.Collections.ArrayList : null;
                        if (items == null || items.Count == 0 || items.Count > 25)
                        {
                            WriteJson(stream, 400, "Bad Request", new Dictionary<string, object> { { "error", "Provide an 'items' array with 1..25 entries." } });
                            return;
                        }
                        List<object> results = new List<object>();
                        int created = 0, replayed = 0, conflicted = 0, failed = 0;
                        for (int i = 0; i < items.Count; i++)
                        {
                            IDictionary<string, object> entry = items[i] as IDictionary<string, object>;
                            string key = entry != null && entry.ContainsKey("idempotencyKey") ? Convert.ToString(entry["idempotencyKey"]).Trim() : "";
                            if (entry == null || !Regex.IsMatch(key, "^[A-Za-z0-9_.:-]{8,128}$") || !entry.ContainsKey("payload"))
                            {
                                failed++;
                                results.Add(new Dictionary<string, object> { { "index", i }, { "ok", false }, { "status", 400 }, { "error", "Invalid item." } });
                                continue;
                            }
                            string hash = ComputeSha256(Canonicalize(entry["payload"]));
                            lock (_storeLock)
                            {
                                StoredEntry existing;
                                if (_records.TryGetValue(key, out existing))
                                {
                                    if (existing.PayloadHash != hash)
                                    {
                                        conflicted++;
                                        results.Add(new Dictionary<string, object> { { "index", i }, { "ok", false }, { "status", 409 }, { "idempotencyKey", key }, { "code", "IDEMPOTENCY_CONFLICT" } });
                                    }
                                    else
                                    {
                                        replayed++;
                                        results.Add(new Dictionary<string, object> { { "index", i }, { "ok", true }, { "status", 200 }, { "idempotentReplay", true }, { "idempotencyKey", key }, { "receiptId", existing.Receipt["receiptId"] } });
                                    }
                                }
                                else
                                {
                                    byte[] rand = new byte[6];
                                    using (RandomNumberGenerator rng = RandomNumberGenerator.Create()) rng.GetBytes(rand);
                                    string rcpId = "rcp_" + BitConverter.ToString(rand).Replace("-", "").ToLowerInvariant();
                                    Dictionary<string, object> receipt = new Dictionary<string, object>
                                    {
                                        { "ok", true }, { "receiptId", rcpId }, { "idempotencyKey", key },
                                        { "acceptedAt", DateTime.UtcNow.ToString("o") }, { "persistence", _persistence }, { "idempotentReplay", false },
                                    };
                                    _records[key] = new StoredEntry { PayloadHash = hash, Receipt = receipt };
                                    created++;
                                    results.Add(new Dictionary<string, object> { { "index", i }, { "ok", true }, { "status", 201 }, { "idempotentReplay", false }, { "idempotencyKey", key }, { "receiptId", rcpId } });
                                }
                            }
                        }
                        if (created > 0) { lock (_storeLock) { PersistStoreLocked(); } }
                        int httpStatus = (conflicted > 0 || failed > 0) ? 207 : 200;
                        WriteJson(stream, httpStatus, httpStatus == 207 ? "Multi-Status" : "OK", new Dictionary<string, object>
                        {
                            { "ok", conflicted == 0 && failed == 0 },
                            { "persistence", _persistence },
                            { "summary", new Dictionary<string, object> { { "total", items.Count }, { "created", created }, { "replayed", replayed }, { "conflicted", conflicted }, { "failed", failed } } },
                            { "results", results },
                        });
                        return;
                    }

                    if (path == "/api/relay/verify" && method == "POST")
                    {
                        Dictionary<string, object> parsed = null;
                        try { parsed = _json.Deserialize<Dictionary<string, object>>(rawBody); } catch { }
                        System.Collections.ArrayList keys = parsed != null && parsed.ContainsKey("keys") ? parsed["keys"] as System.Collections.ArrayList : null;
                        if (keys == null || keys.Count == 0 || keys.Count > 50)
                        {
                            WriteJson(stream, 400, "Bad Request", new Dictionary<string, object> { { "error", "Provide a 'keys' array with 1..50 entries." } });
                            return;
                        }
                        HashSet<string> seen = new HashSet<string>(StringComparer.Ordinal);
                        List<object> results = new List<object>();
                        int found = 0, missing = 0, invalid = 0;
                        lock (_storeLock)
                        {
                            foreach (object rawKey in keys)
                            {
                                string k = Convert.ToString(rawKey ?? "").Trim();
                                if (!seen.Add(k)) continue;
                                if (!Regex.IsMatch(k, "^[A-Za-z0-9_.:-]{8,128}$"))
                                {
                                    invalid++;
                                    results.Add(new Dictionary<string, object> { { "idempotencyKey", k }, { "valid", false }, { "found", false } });
                                    continue;
                                }
                                StoredEntry existing;
                                if (_records.TryGetValue(k, out existing))
                                {
                                    found++;
                                    results.Add(new Dictionary<string, object> { { "idempotencyKey", k }, { "valid", true }, { "found", true }, { "receipt", existing.Receipt } });
                                }
                                else
                                {
                                    missing++;
                                    results.Add(new Dictionary<string, object> { { "idempotencyKey", k }, { "valid", true }, { "found", false } });
                                }
                            }
                        }
                        WriteJson(stream, 200, "OK", new Dictionary<string, object>
                        {
                            { "ok", true }, { "persistence", _persistence },
                            { "checked", seen.Count }, { "found", found }, { "missing", missing }, { "invalid", invalid },
                            { "results", results },
                        });
                        return;
                    }

                    if (path == "/api/relay/ai" && method == "POST")
                    {
                        WriteJson(stream, 200, "OK", new Dictionary<string, object>
                        {
                            { "ok", true },
                            { "mode", "local-fallback" },
                            { "provider", "relay-local-engine" },
                            { "reply", "Windows desktop background mode runs strictly offline with local Relay Intelligence (no cloud API keys bundled)." },
                        });
                        return;
                    }

                    string rel = (path == "/" || string.IsNullOrEmpty(path)) ? "relay-app.html" : path.TrimStart('/');
                    string safe = Path.GetFullPath(Path.Combine(_webRoot, rel.Replace('/', Path.DirectorySeparatorChar)));
                    if (!safe.StartsWith(_webRoot, StringComparison.OrdinalIgnoreCase) || !File.Exists(safe))
                    {
                        WriteResponse(stream, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not found"));
                        return;
                    }

                    string ext = Path.GetExtension(safe);
                    string mime;
                    string contentType = MimeTypes.TryGetValue(ext, out mime) ? mime : "application/octet-stream";
                    WriteResponse(stream, 200, "OK", contentType, File.ReadAllBytes(safe));
                }
                catch
                {
                    if (stream != null)
                    {
                        try { WriteResponse(stream, 500, "Internal Server Error", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Server error")); } catch { }
                    }
                }
            }
        }

        private static string GetQueryParam(string query, string name)
        {
            if (string.IsNullOrEmpty(query)) return "";
            foreach (string part in query.Split('&'))
            {
                int eq = part.IndexOf('=');
                if (eq > 0 && string.Equals(Uri.UnescapeDataString(part.Substring(0, eq)), name, StringComparison.Ordinal))
                {
                    return Uri.UnescapeDataString(part.Substring(eq + 1).Replace('+', ' ')).Trim();
                }
            }
            return "";
        }

        private void WriteJson(NetworkStream stream, int status, string reason, object body)
        {
            WriteResponse(stream, status, reason, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(_json.Serialize(body)));
        }

        private static void WriteResponse(NetworkStream stream, int status, string reason, string contentType, byte[] body)
        {
            string head = "HTTP/1.1 " + status + " " + reason + "\r\n"
                + "Content-Type: " + contentType + "\r\n"
                + "Content-Length: " + body.Length + "\r\n"
                + "X-Content-Type-Options: nosniff\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
            byte[] headBytes = Encoding.ASCII.GetBytes(head);
            stream.Write(headBytes, 0, headBytes.Length);
            stream.Write(body, 0, body.Length);
            stream.Flush();
        }

        private string Canonicalize(object value)
        {
            if (value == null) return "null";
            IDictionary<string, object> dict = value as IDictionary<string, object>;
            if (dict != null)
            {
                List<string> keys = new List<string>(dict.Keys);
                keys.Sort(StringComparer.Ordinal);
                StringBuilder sb = new StringBuilder("{");
                bool first = true;
                foreach (string k in keys)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    sb.Append(_json.Serialize(k)).Append(':').Append(Canonicalize(dict[k]));
                }
                return sb.Append('}').ToString();
            }
            System.Collections.IEnumerable seq = value as System.Collections.IEnumerable;
            if (seq != null && !(value is string))
            {
                StringBuilder sb = new StringBuilder("[");
                bool first = true;
                foreach (object item in seq)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    sb.Append(Canonicalize(item));
                }
                return sb.Append(']').ToString();
            }
            return _json.Serialize(value);
        }

        private static string ComputeSha256(string input)
        {
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(input));
                return BitConverter.ToString(hash).Replace("-", "").ToLowerInvariant();
            }
        }

        public void Dispose()
        {
            _running = false;
            try { _listener.Stop(); } catch { }
        }
    }

    internal sealed class TrayAppContext : ApplicationContext
    {
        private readonly EmbeddedServer _server;
        private readonly NotifyIcon _tray;
        private readonly int _port;

        public TrayAppContext(string webRoot, int port, bool openOnStart)
        {
            _port = port;
            _server = new EmbeddedServer(webRoot, port);
            _server.Start();

            ContextMenuStrip menu = new ContextMenuStrip();
            ToolStripMenuItem openItem = new ToolStripMenuItem("Open Cellar Relay App") { Font = new Font(menu.Font, FontStyle.Bold) };
            openItem.Click += delegate { BrowserHelper.OpenApp(_port); };
            ToolStripMenuItem browserItem = new ToolStripMenuItem("Open in Default Browser");
            browserItem.Click += delegate { try { Process.Start(new ProcessStartInfo("http://127.0.0.1:" + _port + "/relay-app.html") { UseShellExecute = true }); } catch { } };
            ToolStripMenuItem folderItem = new ToolStripMenuItem("Open Install Folder");
            folderItem.Click += delegate { try { Process.Start("explorer.exe", AppConfig.InstallDir); } catch { } };
            ToolStripMenuItem statusItem = new ToolStripMenuItem("Running on 127.0.0.1:" + _port) { Enabled = false };
            ToolStripMenuItem uninstallItem = new ToolStripMenuItem("Uninstall Cellar Relay…");
            uninstallItem.Click += delegate
            {
                if (MessageBox.Show("Remove Cellar Relay, shortcuts, and background startup?", AppConfig.AppName, MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes)
                {
                    ShutdownServer();
                    Installer.Uninstall();
                    ExitThread();
                }
            };
            ToolStripMenuItem exitItem = new ToolStripMenuItem("Stop Background Server && Exit");
            exitItem.Click += delegate { ShutdownServer(); ExitThread(); };

            menu.Items.AddRange(new ToolStripItem[] { openItem, browserItem, new ToolStripSeparator(), statusItem, folderItem, uninstallItem, new ToolStripSeparator(), exitItem });

            _tray = new NotifyIcon
            {
                Icon = AppConfig.LoadAppIcon(),
                Text = "Cellar Relay (Running on 127.0.0.1:" + _port + ")",
                ContextMenuStrip = menu,
                Visible = true,
            };
            _tray.DoubleClick += delegate { BrowserHelper.OpenApp(_port); };

            if (openOnStart) BrowserHelper.OpenApp(_port);
            else _tray.ShowBalloonTip(2500, "Cellar Relay is running in background", "Double-click the tray icon anytime to open your offline workspace.", ToolTipIcon.Info);
        }

        private void ShutdownServer()
        {
            _tray.Visible = false;
            _tray.Dispose();
            _server.Dispose();
        }
    }

    internal sealed class SetupForm : Form
    {
        private readonly CheckBox _chkDesktop;
        private readonly CheckBox _chkStartMenu;
        private readonly CheckBox _chkAutostart;
        private readonly CheckBox _chkLaunch;
        private readonly Label _status;
        private readonly Button _installBtn;

        public SetupForm()
        {
            Text = "Cellar Relay v5.1 — One-Click Setup";
            Icon = AppConfig.LoadAppIcon();
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(460, 326);
            BackColor = Color.FromArgb(9, 13, 22);
            ForeColor = Color.FromArgb(241, 245, 249);
            Font = new Font("Segoe UI", 9.5f);

            PictureBox logo = new PictureBox
            {
                Image = AppConfig.LoadAppIcon().ToBitmap(),
                SizeMode = PictureBoxSizeMode.Zoom,
                Location = new Point(26, 22),
                Size = new Size(48, 48),
            };
            Label title = new Label
            {
                Text = "Cellar Relay v5.1",
                Font = new Font("Segoe UI", 16f, FontStyle.Bold),
                ForeColor = Color.FromArgb(241, 245, 249),
                AutoSize = true,
                Location = new Point(88, 22),
            };
            Label subtitle = new Label
            {
                Text = "Offline-first drafts, QR transfer capsules & background sync.\nNo Node.js, npm, or administrator rights required.",
                ForeColor = Color.FromArgb(148, 163, 184),
                Size = new Size(340, 38),
                Location = new Point(90, 52),
            };

            Panel box = new Panel
            {
                Location = new Point(26, 102),
                Size = new Size(408, 126),
                BackColor = Color.FromArgb(18, 27, 46),
                BorderStyle = BorderStyle.FixedSingle,
            };
            _chkDesktop = MakeCheck("Create Desktop shortcut", 16, 14, true);
            _chkStartMenu = MakeCheck("Create Start Menu shortcut", 16, 40, true);
            _chkAutostart = MakeCheck("Run silently in background when Windows starts", 16, 66, true);
            _chkLaunch = MakeCheck("Launch Cellar Relay right after setup", 16, 92, true);
            box.Controls.AddRange(new Control[] { _chkDesktop, _chkStartMenu, _chkAutostart, _chkLaunch });

            _status = new Label
            {
                Text = "Installs to: " + AppConfig.InstallDir,
                ForeColor = Color.FromArgb(100, 116, 139),
                Font = new Font("Segoe UI", 8.5f),
                Location = new Point(26, 238),
                Size = new Size(408, 20),
            };

            _installBtn = new Button
            {
                Text = "Install & Launch",
                Location = new Point(26, 268),
                Size = new Size(290, 38),
                BackColor = Color.FromArgb(16, 185, 129),
                ForeColor = Color.FromArgb(9, 13, 22),
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 10f, FontStyle.Bold),
                Cursor = Cursors.Hand,
            };
            _installBtn.FlatAppearance.BorderSize = 0;
            _installBtn.Click += OnInstallClick;

            Button closeBtn = new Button
            {
                Text = "Cancel",
                Location = new Point(328, 268),
                Size = new Size(106, 38),
                BackColor = Color.FromArgb(30, 41, 59),
                ForeColor = Color.FromArgb(241, 245, 249),
                FlatStyle = FlatStyle.Flat,
                Cursor = Cursors.Hand,
            };
            closeBtn.FlatAppearance.BorderSize = 0;
            closeBtn.Click += delegate { Close(); };

            Controls.AddRange(new Control[] { logo, title, subtitle, box, _status, _installBtn, closeBtn });
        }

        private static CheckBox MakeCheck(string text, int x, int y, bool isChecked)
        {
            return new CheckBox
            {
                Text = text,
                Location = new Point(x, y),
                AutoSize = true,
                Checked = isChecked,
                ForeColor = Color.FromArgb(226, 232, 240),
                BackColor = Color.Transparent,
            };
        }

        private void OnInstallClick(object sender, EventArgs e)
        {
            _installBtn.Enabled = false;
            _installBtn.Text = "Installing…";
            _status.Text = "Extracting offline workspace & creating shortcuts…";
            Application.DoEvents();
            try
            {
                Installer.Install(_chkDesktop.Checked, _chkStartMenu.Checked, _chkAutostart.Checked);
                if (_chkLaunch.Checked || _chkAutostart.Checked)
                {
                    Installer.LaunchInstalledTray(_chkLaunch.Checked);
                }
                Close();
            }
            catch (Exception ex)
            {
                _installBtn.Enabled = true;
                _installBtn.Text = "Install & Launch";
                _status.Text = "Install failed.";
                MessageBox.Show("Installation failed:\n\n" + ex.Message, AppConfig.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }
}
