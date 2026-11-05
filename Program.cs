using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace NexusLaunchpad
{
    static class Program
    {
        private const string AppUserModelId = "Nexus.NexusLaunchpad";
        private const string MutexName = "Global\\NexusLaunchpad_SingleInstance_Mutex";
        private const string WindowMessageName = "NexusLaunchpad_ShowMainWindow_Msg";

        [DllImport("shell32.dll", SetLastError = true)]
        private static extern void SetCurrentProcessExplicitAppUserModelID([MarshalAs(UnmanagedType.LPWStr)] string AppID);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern bool SetDllDirectory(string lpPathName);

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        public static extern uint RegisterWindowMessage(string lpString);

        [DllImport("user32.dll")]
        public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        private static readonly IntPtr HWND_BROADCAST = (IntPtr)0xffff;

        [STAThread]
        static void Main(string[] args)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string logPath = Path.Combine(baseDir, "launchpad.log");
            Action<string> log = msg => {
                try { File.AppendAllText(logPath, DateTime.Now.ToString("HH:mm:ss.fff") + " " + msg + "\r\n"); } catch {}
            };

            log("Main started");

            try
            {
                SetCurrentProcessExplicitAppUserModelID(AppUserModelId);
                log("AppUserModelID set");
            }
            catch (Exception ex) { log("AppUserModelID ex: " + ex.Message); }

            SetDllDirectory(baseDir);

            bool isNewInstance;
            using (Mutex mutex = new Mutex(true, MutexName, out isNewInstance))
            {
                log("Mutex created, isNewInstance=" + isNewInstance);
                if (!isNewInstance)
                {
                    uint msgId = RegisterWindowMessage(WindowMessageName);
                    PostMessage(HWND_BROADCAST, msgId, IntPtr.Zero, IntPtr.Zero);
                    log("Signaled existing instance, exiting.");
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                log("Calling Application.Run");
                try
                {
                    MainWindow window = new MainWindow(baseDir, log);
                    Application.Run(window);
                }
                catch (Exception ex)
                {
                    log("Fatal exception: " + ex.ToString());
                }
                log("Application.Run returned");
            }
        }
    }

    public class MainWindow : Form
    {
        private const int DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1 = 19;
        private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

        [DllImport("dwmapi.dll", PreserveSig = true)]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        private readonly string appDir;
        private readonly Action<string> log;
        private readonly uint showMessageId;
        private WebView2 webView;
        private NotifyIcon notifyIcon;
        private Process serverProcess;
        private bool isExiting = false;
        private bool hasShownTrayBalloon = false;

        public MainWindow(string directory, Action<string> logCallback)
        {
            appDir = directory;
            log = logCallback ?? (s => {});
            log("MainWindow constructor starting");
            showMessageId = Program.RegisterWindowMessage("NexusLaunchpad_ShowMainWindow_Msg");

            try
            {
                InitializeWindow();
                log("InitializeWindow done");
            }
            catch (Exception ex) { log("InitializeWindow ex: " + ex.ToString()); }

            try
            {
                InitializeTray();
                log("InitializeTray done");
            }
            catch (Exception ex) { log("InitializeTray ex: " + ex.ToString()); }

            try
            {
                InitializeServerAndBrowser();
                log("InitializeServerAndBrowser done");
            }
            catch (Exception ex) { log("InitializeServerAndBrowser ex: " + ex.ToString()); }
        }

        private void InitializeWindow()
        {
            Text = "Nexus Launchpad";
            Size = new Size(1440, 920);
            MinimumSize = new Size(800, 600);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(15, 23, 42); // Slate-900 background

            // Load application icon
            string icoPath = Path.Combine(appDir, "NexusLaunchpad.ico");
            if (File.Exists(icoPath))
            {
                try
                {
                    Icon = new Icon(icoPath);
                }
                catch { }
            }

            // Enable Windows 10/11 Dark Titlebar
            ApplyDarkTitleBar();
        }

        private void ApplyDarkTitleBar()
        {
            try
            {
                int useDarkMode = 1;
                if (DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref useDarkMode, sizeof(int)) != 0)
                {
                    DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1, ref useDarkMode, sizeof(int));
                }
            }
            catch { }
        }

        private void InitializeTray()
        {
            log("InitializeTray starting");
            notifyIcon = new NotifyIcon();
            log("notifyIcon instantiated");
            notifyIcon.Icon = this.Icon;
            log("notifyIcon.Icon set");
            notifyIcon.Text = "Nexus Launchpad (Port 3333)";
            log("notifyIcon.Text set");
            notifyIcon.Visible = true;
            log("notifyIcon.Visible set to true");

            ContextMenuStrip menu = new ContextMenuStrip();

            ToolStripMenuItem showItem = new ToolStripMenuItem("🚀 Show Nexus Launchpad", null, (s, e) => ShowAndActivate());
            showItem.Font = new Font(showItem.Font, FontStyle.Bold);
            menu.Items.Add(showItem);

            menu.Items.Add(new ToolStripMenuItem("🌐 Open in Default Browser", null, (s, e) =>
            {
                try
                {
                    Process.Start(new ProcessStartInfo("http://localhost:3333") { UseShellExecute = true });
                }
                catch { }
            }));

            menu.Items.Add(new ToolStripSeparator());

            menu.Items.Add(new ToolStripMenuItem("🔄 Restart Background Server", null, (s, e) => RestartServer()));

            menu.Items.Add(new ToolStripSeparator());

            menu.Items.Add(new ToolStripMenuItem("⏹️ Exit Nexus Launchpad", null, (s, e) =>
            {
                isExiting = true;
                Close();
            }));

            notifyIcon.ContextMenuStrip = menu;
            notifyIcon.DoubleClick += (s, e) => ShowAndActivate();
            log("InitializeTray finished");
        }

        private async void InitializeServerAndBrowser()
        {
            log("InitializeServerAndBrowser starting");
            // 1. Ensure server is running
            EnsureServerRunning();
            log("EnsureServerRunning done");

            // 2. Setup WebView2
            log("Creating WebView2 control");
            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = Color.FromArgb(15, 23, 42);
            Controls.Add(webView);
            log("WebView2 control added to Form");

            try
            {
                string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                string userDataFolder = Path.Combine(localAppData, "NexusLaunchpad", "WebView2Data");
                Directory.CreateDirectory(userDataFolder);
                log("UserDataFolder ready: " + userDataFolder);

                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, userDataFolder);
                log("CoreWebView2Environment created");
                await webView.EnsureCoreWebView2Async(env);
                log("EnsureCoreWebView2Async completed");

                webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
                webView.CoreWebView2.Settings.AreDevToolsEnabled = true;

                webView.CoreWebView2.NewWindowRequested += (s, e) =>
                {
                    e.Handled = true;
                    try
                    {
                        Process.Start(new ProcessStartInfo(e.Uri) { UseShellExecute = true });
                    }
                    catch { }
                };

                log("Waiting for port 3333");
                await Task.Run(() =>
                {
                    for (int i = 0; i < 50; i++)
                    {
                        if (IsPortListening("127.0.0.1", 3333)) break;
                        Thread.Sleep(200);
                    }
                });

                log("Navigating to http://localhost:3333");
                webView.Source = new Uri("http://localhost:3333");
                log("Navigation initiated");
            }
            catch (Exception ex)
            {
                log("WebView2 init ex: " + ex.ToString());
                MessageBox.Show(
                    "Error initializing WebView2 environment:\n" + ex.Message + "\n\nMake sure Microsoft Edge WebView2 runtime is installed.",
                    "Nexus Launchpad Error",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }

        private void EnsureServerRunning()
        {
            if (IsPortListening("127.0.0.1", 3333))
            {
                return;
            }

            string serverScript = Path.Combine(appDir, "server.js");
            if (!File.Exists(serverScript))
            {
                return;
            }

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = "node.exe",
                    Arguments = "server.js",
                    WorkingDirectory = appDir,
                    WindowStyle = ProcessWindowStyle.Hidden,
                    CreateNoWindow = true,
                    UseShellExecute = false
                };
                serverProcess = Process.Start(psi);
            }
            catch
            {
                try
                {
                    // Fallback to "node" without .exe
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = "node",
                        Arguments = "server.js",
                        WorkingDirectory = appDir,
                        WindowStyle = ProcessWindowStyle.Hidden,
                        CreateNoWindow = true,
                        UseShellExecute = false
                    };
                    serverProcess = Process.Start(psi);
                }
                catch { }
            }
        }

        private void RestartServer()
        {
            StopServerProcess();
            Thread.Sleep(800);
            EnsureServerRunning();

            if (notifyIcon != null)
            {
                notifyIcon.ShowBalloonTip(2000, "Nexus Launchpad", "Background server process refreshed.", ToolTipIcon.Info);
            }

            if (webView != null && webView.CoreWebView2 != null)
            {
                webView.Reload();
            }
        }

        private void StopServerProcess()
        {
            if (serverProcess != null && !serverProcess.HasExited)
            {
                try
                {
                    int pid = serverProcess.Id;
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = "taskkill",
                        Arguments = string.Format("/pid {0} /T /F", pid),
                        WindowStyle = ProcessWindowStyle.Hidden,
                        CreateNoWindow = true,
                        UseShellExecute = false
                    };
                    using (Process killer = Process.Start(psi))
                    {
                        killer.WaitForExit(3000);
                    }
                }
                catch { }
                finally
                {
                    serverProcess = null;
                }
            }
        }

        public void ShowAndActivate()
        {
            if (!Visible)
            {
                Show();
            }
            if (WindowState == FormWindowState.Minimized)
            {
                WindowState = FormWindowState.Normal;
            }
            BringToFront();
            Activate();
            SetForegroundWindow(Handle);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == showMessageId)
            {
                ShowAndActivate();
                return;
            }
            base.WndProc(ref m);
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (keyData == Keys.F5 || keyData == (Keys.Control | Keys.R))
            {
                if (webView != null && webView.CoreWebView2 != null)
                {
                    webView.Reload();
                    return true;
                }
            }
            else if (keyData == Keys.F12)
            {
                if (webView != null && webView.CoreWebView2 != null)
                {
                    webView.CoreWebView2.OpenDevToolsWindow();
                    return true;
                }
            }
            else if (keyData == Keys.F11)
            {
                ToggleFullScreen();
                return true;
            }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        private bool isFullScreen = false;
        private FormWindowState previousWindowState;
        private FormBorderStyle previousBorderStyle;

        private void ToggleFullScreen()
        {
            if (!isFullScreen)
            {
                previousWindowState = WindowState;
                previousBorderStyle = FormBorderStyle;
                FormBorderStyle = FormBorderStyle.None;
                WindowState = FormWindowState.Maximized;
                isFullScreen = true;
            }
            else
            {
                FormBorderStyle = previousBorderStyle;
                WindowState = previousWindowState;
                isFullScreen = false;
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            // If user clicked standard 'X', minimize to system tray instead of terminating server
            if (!isExiting && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();

                if (!hasShownTrayBalloon)
                {
                    hasShownTrayBalloon = true;
                    notifyIcon.ShowBalloonTip(
                        3000,
                        "Nexus Launchpad",
                        "Nexus Launchpad is minimized to the system tray. Right-click the tray icon to exit.",
                        ToolTipIcon.Info
                    );
                }
                return;
            }

            base.OnFormClosing(e);
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            if (notifyIcon != null)
            {
                notifyIcon.Visible = false;
                notifyIcon.Dispose();
                notifyIcon = null;
            }

            StopServerProcess();
            base.OnFormClosed(e);
        }

        private static bool IsPortListening(string host, int port)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult result = client.BeginConnect(host, port, null, null);
                    bool success = result.AsyncWaitHandle.WaitOne(300);
                    if (!success) return false;
                    client.EndConnect(result);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }
    }
}
