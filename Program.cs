using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Threading;

namespace NexusLaunchpad
{
    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            // Detect dynamic application directory based on executable location
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string appDir = baseDir;
            if (!File.Exists(Path.Combine(appDir, "server.js")))
            {
                if (File.Exists(Path.Combine(baseDir, "NexusLaunchpad", "server.js")))
                {
                    appDir = Path.Combine(baseDir, "NexusLaunchpad");
                }
                else if (File.Exists(Path.Combine(baseDir, "nexusLaunchpad", "server.js")))
                {
                    appDir = Path.Combine(baseDir, "nexusLaunchpad");
                }
                else if (File.Exists(Path.Combine(baseDir, "NexusHub", "server.js")))
                {
                    appDir = Path.Combine(baseDir, "NexusHub");
                }
            }

            // 1. Check if server on port 3333 is already listening
            bool isRunning = IsPortOpen("127.0.0.1", 3333);

            if (!isRunning)
            {
                string trayScript = Path.Combine(appDir, "tray_launcher.ps1");
                if (File.Exists(trayScript))
                {
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = "powershell.exe",
                        Arguments = "-WindowStyle Hidden -ExecutionPolicy Bypass -File \"" + trayScript + "\"",
                        WorkingDirectory = appDir,
                        WindowStyle = ProcessWindowStyle.Hidden,
                        CreateNoWindow = true,
                        UseShellExecute = false
                    };
                    Process.Start(psi);
                }
                else
                {
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = "node",
                        Arguments = "server.js",
                        WorkingDirectory = appDir,
                        WindowStyle = ProcessWindowStyle.Hidden,
                        CreateNoWindow = true,
                        UseShellExecute = false
                    };
                    Process.Start(psi);
                }

                // Wait up to 3 seconds for port 3333 to open
                for (int i = 0; i < 15; i++)
                {
                    Thread.Sleep(200);
                    if (IsPortOpen("127.0.0.1", 3333)) break;
                }
            }

            // 2. Launch standalone app window (no address bar, no tabs)
            string progFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string progFilesX86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string bravePath = Path.Combine(progFiles, @"BraveSoftware\Brave-Browser\Application\brave.exe");
            string chromePath = Path.Combine(progFiles, @"Google\Chrome\Application\chrome.exe");
            string edgePath = Path.Combine(progFilesX86, @"Microsoft\Edge\Application\msedge.exe");

            string edgeArgs = "--app=http://localhost:3333 --window-size=1440,920 --enable-features=msForceNoRoundedCornerAndMargin --disable-features=msEdgeSidebarV2,msHub";
            string cleanAppArgs = "--app=http://localhost:3333 --window-size=1440,920";

            try
            {
                if (File.Exists(bravePath))
                {
                    Process.Start(bravePath, cleanAppArgs);
                }
                else if (File.Exists(chromePath))
                {
                    Process.Start(chromePath, cleanAppArgs);
                }
                else if (File.Exists(edgePath))
                {
                    Process.Start(edgePath, edgeArgs);
                }
                else
                {
                    Process.Start("msedge", edgeArgs);
                }
            }
            catch
            {
                // Fallback to default browser
                Process.Start("http://localhost:3333");
            }
        }

        static bool IsPortOpen(string host, int port)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult result = client.BeginConnect(host, port, null, null);
                    bool success = result.AsyncWaitHandle.WaitOne(400);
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
